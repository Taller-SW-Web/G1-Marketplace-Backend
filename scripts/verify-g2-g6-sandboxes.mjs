import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const tokenUrl = 'https://g7-auth-service.onrender.com/api/v1/auth/token';
const quote = { destino: { distrito: 'Breña' }, lineas: [{ sku: 'ADI-ENT22-AZU-M', cantidad: 1 }] };
const cases = [
  {
    module: 'G2', audience: 'api-despacho', scope: 'cotizaciones:calcular', method: 'POST',
    url: 'https://taller-api-gateway.onrender.com/api/v1/cotizaciones', body: quote,
    summarize(data) {
      if (data?.coberturaDisponible !== true || data.tipoCotizacion !== 'EXACTA' || data.moneda !== 'PEN' ||
          !Number.isFinite(data.costoEnvio) || data.costoEnvio < 0 ||
          !Number.isInteger(data.plazoEstimadoDiasHabiles) || data.plazoEstimadoDiasHabiles < 0 ||
          typeof data.cotizadoEn !== 'string' || !Number.isFinite(Date.parse(data.cotizadoEn))) return null;
      return {
        coberturaDisponible: true, tipoCotizacion: 'EXACTA', moneda: 'PEN',
        costoEnvio: data.costoEnvio, plazoEstimadoDiasHabiles: data.plazoEstimadoDiasHabiles,
        cotizadoEnUtc: new Date(data.cotizadoEn).toISOString(),
      };
    },
  },
  {
    module: 'G6', audience: 'api-productos', scope: 'promociones:leer', method: 'GET',
    url: 'https://api-gateway.calmgrass-aec0b33c.chilecentral.azurecontainerapps.io/api/v1/promociones?canal=MARKETPLACE&vigentes=true',
    summarize(data) {
      if (!Array.isArray(data?.items) || !data.items.every(item => item &&
          ['promotion_id', 'name', 'status', 'valid_from', 'valid_until', 'channels'].every(key => Object.hasOwn(item, key)) &&
          Array.isArray(item.channels))) return null;
      return { itemCount: data.items.length };
    },
  },
];

export async function verifySandboxes({ env, fetchImpl, mask }) {
  const report = { issue: 298, sha: env.GITHUB_SHA ?? null, token: {}, cases: [] };
  if (env.G7_TOKEN_URL !== tokenUrl || env.G7_CLIENT_ID !== 'modulo-marketplace' || !env.G7_CLIENT_SECRET) {
    report.token.error = 'G7_CONFIGURATION_MISSING_OR_INVALID';
    return report;
  }

  let accessToken, claims, scopes;
  try {
    const response = await fetchImpl(tokenUrl, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.G7_CLIENT_ID, client_secret: env.G7_CLIENT_SECRET }),
    });
    report.token.httpStatus = response.status;
    if (response.status !== 200) {
      report.token.error = 'G7_TOKEN_HTTP_ERROR';
      return report;
    }
    const data = await response.json();
    accessToken = data?.accessToken;
    if (typeof accessToken !== 'string' || accessToken.length > 16384 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(accessToken)) {
      report.token.error = 'G7_TOKEN_INVALID';
      return report;
    }
    mask(accessToken);
    claims = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'));
    scopes = data.scopes;
    if (data.tokenType !== 'Bearer' || claims?.tipo !== 'servicio' || !Array.isArray(scopes) ||
        !Number.isSafeInteger(claims.exp) || claims.exp <= Date.now() / 1000) {
      report.token.error = 'G7_TOKEN_INVALID';
      return report;
    }
  } catch {
    report.token.error = 'G7_TOKEN_REQUEST_OR_RESPONSE_ERROR';
    return report;
  }

  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const claimScopes = [claims.scope, claims.scopes].flatMap(value =>
    typeof value === 'string' ? value.split(/\s+/) : Array.isArray(value) ? value : []);

  for (const testCase of cases) {
    const result = {
      module: testCase.module, method: testCase.method, url: testCase.url,
      request: testCase.body, expectedHttpStatus: 200,
      scopeGranted: scopes.includes(testCase.scope) && claimScopes.includes(testCase.scope),
      audienceGranted: audiences.includes(testCase.audience), status: 'BLOCKED',
    };
    report.cases.push(result);
    if (!result.scopeGranted || !result.audienceGranted) continue;

    result.timestampUtc = new Date().toISOString();
    result.correlationId = randomUUID();
    const started = performance.now();
    try {
      const headers = { Accept: 'application/json', Authorization: `Bearer ${accessToken}`, 'X-Correlation-Id': result.correlationId };
      if (testCase.body) headers['Content-Type'] = 'application/json';
      const response = await fetchImpl(testCase.url, {
        method: testCase.method, redirect: 'error', signal: AbortSignal.timeout(20_000),
        headers, body: testCase.body ? JSON.stringify(testCase.body) : undefined,
      });
      result.httpStatus = response.status;
      result.correlationEchoed = ['x-correlation-id', 'x-request-id'].some(name => response.headers.get(name) === result.correlationId);
      result.source = 'REAL';
      result.status = 'FAIL';
      if (response.status === 200) {
        result.response = testCase.summarize(await response.json());
        if (result.response) result.status = 'PASS';
      } else {
        await response.body?.cancel().catch(() => {});
      }
    } catch {
      result.status = 'FAIL';
      result.error = result.httpStatus ? 'INVALID_RESPONSE' : 'TRANSPORT_ERROR';
    } finally {
      result.latencyMs = Math.round(performance.now() - started);
    }
  }
  return report;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const report = await verifySandboxes({
    env: process.env, fetchImpl: fetch,
    mask: token => { if (process.env.GITHUB_ACTIONS === 'true') console.log(`::add-mask::${token}`); },
  });
  await mkdir('artifacts', { recursive: true });
  const sanitized = JSON.stringify(report, null, 2);
  await writeFile('artifacts/g2-g6-sandbox-report.json', `${sanitized}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `# QA G2 y G6 (BE #298)\n\n\`\`\`json\n${sanitized}\n\`\`\`\n`);
  }
  if (report.token.error || report.cases.some(result => result.status !== 'PASS')) process.exitCode = 1;
}
