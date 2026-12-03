import { appendFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const terminalFailures = new Set([
  'build_failed', 'update_failed', 'pre_deploy_failed', 'canceled', 'deactivated',
]);

export async function deployCommit(
  { RENDER_API_KEY: key, RENDER_SERVICE_ID: service, GITHUB_SHA: sha },
  { request = fetch, wait = setTimeout, attempts = 60 } = {},
) {
  if (!key) throw new Error('Falta RENDER_API_KEY para desplegar y verificar el SHA.');
  if (!/^srv-[a-z0-9]+$/.test(service) || !/^[a-f0-9]{40}$/.test(sha)) {
    throw new Error('ID de servicio Render o SHA de GitHub inválido.');
  }

  const url = `https://api.render.com/v1/services/${service}/deploys`;
  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };

  async function renderJson(endpoint, options, stage) {
    const response = await request(endpoint, { redirect: 'error', signal: AbortSignal.timeout(10000), ...options });
    if (!response.ok) throw new Error(`Render devolvió HTTP ${response.status} al ${stage}.`);
    try {
      return await response.json();
    } catch {
      throw new Error(`Render devolvió una respuesta que no es JSON al ${stage}.`);
    }
  }

  const deploy = await renderJson(url, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ commitId: sha }),
  }, 'solicitar el despliegue');
  const id = deploy?.id;
  if (!/^dep-[a-z0-9]+$/.test(id)) {
    throw new Error('Render no devolvió un ID de despliegue verificable.');
  }

  console.log(`Render aceptó el despliegue ${id} para ${sha}.`);
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await wait(15000);
    const current = await renderJson(`${url}/${id}`, { headers }, 'consultar el despliegue');
    const status = current?.status;
    if (status === 'live') {
      if (current.commit?.id !== sha) {
        throw new Error(`El SHA Live del despliegue ${id} difiere del SHA solicitado.`);
      }
      return id;
    }
    if (terminalFailures.has(status)) {
      throw new Error(`El despliegue ${id} terminó en estado ${status}.`);
    }
  }
  throw new Error(`Tiempo agotado esperando que el despliegue ${id} quede Live.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const id = await deployCommit(process.env);
    const result = `Despliegue ${id} Live con el SHA ${process.env.GITHUB_SHA}.`;
    console.log(result);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${result}\n`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
