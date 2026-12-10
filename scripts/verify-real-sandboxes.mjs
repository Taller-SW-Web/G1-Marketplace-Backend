// Runner manual y sanitizado para TASK-H5-TEST-009 (BE #298):
// Verifica conectividad e integración REAL contra los sandboxes de G6, G7, G5 y G2.
// Nunca imprime tokens, cabeceras de autorización, cuerpos de respuesta ni PII.
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 60_000;
const SYNTHETIC_ORDER_CODE = 'PED-2099-00000';
const G7_APIM_JWKS_PATH = '/seguridad/v1/auth/.well-known/jwks.json';

function validateOrigin(rawUrl) {
  if (!rawUrl?.trim()) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { error: 'INVALID_URL' };
  }
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if ((!isLocal && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
    return { error: 'UNSAFE_ORIGIN' };
  }
  return { url: parsed };
}

function buildModuleSpecs(env = process.env) {
  return [
    {
      module: 'G6',
      name: 'Productos y Ofertas',
      baseUrl: env.G6_SANDBOX_URL,
      token: env.G6_SANDBOX_TOKEN,
      apiKey: env.G6_SANDBOX_API_KEY,
      checks: [
        { id: 'G6-POS', label: 'Lectura pública catálogo G6', path: '/api/v1/productos?canal=MARKETPLACE&pagina=1&tamanio=1', expectedStatuses: [200] },
        { id: 'G6-NEG', label: 'Parámetro de paginación inválido', path: '/api/v1/productos?canal=MARKETPLACE&pagina=-1&tamanio=1', expectedStatuses: [400, 422] },
      ],
    },
    {
      module: 'G7',
      name: 'Seguridad / Auth',
      baseUrl: env.G7_SANDBOX_URL,
      token: env.G7_SANDBOX_TOKEN,
      apiKey: env.G7_SANDBOX_API_KEY,
      checks: [
        { id: 'G7-POS', label: 'JWKS / OIDC público', path: '/api/v1/auth/.well-known/jwks.json', expectedStatuses: [200] },
        { id: 'G7-NEG', label: 'Ruta protegida sin JWT', path: '/api/v1/auth/me', omitToken: true, expectedStatuses: [401] },
      ],
    },
    {
      module: 'G5',
      name: 'Ventas / Órdenes',
      baseUrl: env.G5_SANDBOX_URL,
      token: env.G5_SANDBOX_TOKEN,
      apiKey: env.G5_SANDBOX_API_KEY,
      checks: [
        { id: 'G5-POS', label: 'Health / disponibilidad sandbox', path: '/health', expectedStatuses: [200, 204] },
        { id: 'G5-NEG', label: 'Pedido protegido sin JWT', path: `/api/v1/pedidos/${SYNTHETIC_ORDER_CODE}`, omitToken: true, expectedStatuses: [401, 403] },
      ],
    },
    {
      module: 'G2',
      name: 'Despacho / Seguimiento',
      baseUrl: env.G2_SANDBOX_URL,
      token: env.G2_SANDBOX_TOKEN,
      apiKey: env.G2_SANDBOX_API_KEY,
      checks: [
        { id: 'G2-POS', label: 'Health / disponibilidad sandbox', path: '/actuator/health', expectedStatuses: [200, 204] },
        { id: 'G2-NEG', label: 'Seguimiento RT-04 sin JWT', path: `/api/v1/seguimientos/pedidos/${SYNTHETIC_ORDER_CODE}`, omitToken: true, expectedStatuses: [401] },
      ],
    },
  ];
}

function buildG7JwksSpec(env) {
  return {
    module: 'G7',
    name: 'Seguridad / JWKS por APIM',
    baseUrl: env.G7_SANDBOX_JWKS_URL,
    urlVariable: 'G7_SANDBOX_JWKS_URL',
    apiKey: env.G7_SANDBOX_API_KEY,
    apiKeyHeader: 'Ocp-Apim-Subscription-Key',
    checks: [{
      id: 'G7-APIM-JWKS',
      label: 'JWKS público de G7 por APIM',
      path: G7_APIM_JWKS_PATH,
      expectedStatuses: [200],
      omitToken: true,
      validateJwks: true,
    }],
  };
}

async function runCheck(baseUrl, check, { token, apiKey, apiKeyHeader = 'api-key', correlationId, timeoutMs, fetchImpl }) {
  const target = new URL(check.path, baseUrl);
  const headers = {
    Accept: 'application/json',
    'X-Correlation-Id': correlationId,
    'X-Request-Id': correlationId,
  };
  if (token?.trim() && !check.omitToken) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  if (apiKey?.trim()) {
    headers[apiKeyHeader] = apiKey.trim();
  }

  const startedAt = Date.now();
  let response;
  try {
    response = await fetchImpl(target, {
      method: 'GET',
      headers,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      id: check.id,
      label: check.label,
      path: check.path,
      source: 'NO_DISPONIBLE',
      status: isTimeout ? 'TIMEOUT' : 'TRANSPORT_ERROR',
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      correlationEchoed: false,
      passed: false,
    };
  }

  const latencyMs = Date.now() - startedAt;
  const echoedCorrelation =
    response.headers?.get?.('x-correlation-id') === correlationId ||
    response.headers?.get?.('x-request-id') === correlationId;

  let passed = check.expectedStatuses.includes(response.status);
  let reason;
  if (passed && check.validateJwks) {
    const jwks = await response.json().catch(() => null);
    passed = Array.isArray(jwks?.keys) && jwks.keys.length > 0 &&
      jwks.keys.every((key) => typeof key?.kty === 'string' && key.kty.trim().length > 0);
    if (!passed) reason = 'INVALID_JWKS';
  } else {
    await response.body?.cancel?.().catch(() => {});
  }
  return {
    id: check.id,
    label: check.label,
    path: check.path,
    source: 'REAL',
    status: passed ? 'PASS' : 'FAIL',
    httpStatus: response.status,
    latencyMs,
    correlationEchoed: Boolean(echoedCorrelation),
    passed,
    ...(reason ? { reason } : {}),
  };
}

export async function runRealSandboxSuite({
  env = process.env,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  correlationId = `h5-298-${randomUUID()}`,
  scope = env.REAL_SANDBOX_SCOPE?.trim() || 'all',
} = {}) {
  if (!['all', 'g7-jwks'].includes(scope)) throw new Error('Alcance de integración no reconocido.');
  const specs = scope === 'g7-jwks' ? [buildG7JwksSpec(env)] : buildModuleSpecs(env);
  const timestampUtc = new Date().toISOString();
  const modules = [];

  for (const spec of specs) {
    const originCheck = validateOrigin(spec.baseUrl);
    let configError = originCheck?.error;
    if (!originCheck) configError = `Variable ${spec.urlVariable ?? `${spec.module}_SANDBOX_URL`} no configurada`;
    if (!configError && scope === 'g7-jwks') {
      const { pathname, search, hash, protocol } = originCheck.url;
      if (pathname !== G7_APIM_JWKS_PATH || search || hash || !['https:', 'http:'].includes(protocol)) {
        configError = 'INVALID_G7_JWKS_URL';
      } else if (!spec.apiKey?.trim()) {
        configError = 'Variable G7_SANDBOX_API_KEY no configurada';
      }
    }
    if (configError) {
      modules.push({
        module: spec.module,
        name: spec.name,
        source: 'NO_DISPONIBLE',
        reason: configError,
        checks: [],
      });
      continue;
    }

    const checks = [];
    for (const check of spec.checks) {
      checks.push(
        await runCheck(originCheck.url, check, {
          token: spec.token,
          apiKey: spec.apiKey,
          apiKeyHeader: spec.apiKeyHeader,
          correlationId,
          timeoutMs,
          fetchImpl,
        }),
      );
    }

    const allReal = checks.every((c) => c.source === 'REAL');
    const anyHttpFail = checks.some((c) => c.status === 'FAIL');
    const allPassed = checks.every((c) => c.passed);
    modules.push({
      module: spec.module,
      name: spec.name,
      source: anyHttpFail || allReal ? 'REAL' : 'NO_DISPONIBLE',
      status: anyHttpFail ? 'FAIL' : allPassed ? 'PASS' : 'NO_DISPONIBLE',
      checks,
    });
  }

  return {
    task: 'TASK-H5-TEST-009',
    issue: 'BE #298',
    scope,
    timestampUtc,
    correlationId,
    piiIncluded: false,
    modules,
  };
}

export function formatMarkdownReport(report) {
  const lines = [
    `# Reporte de Integración REAL contra Sandboxes (${report.issue} / ${report.task})`,
    '',
    `- **Fecha UTC:** \`${report.timestampUtc}\``,
    `- **Alcance:** \`${report.scope}\``,
    `- **Correlation ID:** \`${report.correlationId}\``,
    `- **PII / Secretos incluidos:** \`false\` (salida sanitizada)`,
    '',
    '| Módulo | Nombre | Etiqueta | Estado | Detalle de checks |',
    '| --- | --- | --- | --- | --- |',
  ];

  for (const mod of report.modules) {
    if (mod.checks.length === 0) {
      lines.push(`| ${mod.module} | ${mod.name} | \`${mod.source}\` | \`NO_DISPONIBLE\` | ${mod.reason} |`);
      continue;
    }
    const detail = mod.checks
      .map((c) => `${c.id}: ${c.status} (HTTP ${c.httpStatus ?? 'N/A'}, ${c.latencyMs}ms, corr=${c.correlationEchoed})${c.reason ? ` · ${c.reason}` : ''}`)
      .join('<br>');
    lines.push(`| ${mod.module} | ${mod.name} | \`${mod.source}\` | \`${mod.status}\` | ${detail} |`);
  }

  lines.push('');
  return lines.join('\n');
}

async function main() {
  const configuredTimeout = process.env.REAL_SANDBOX_TIMEOUT_MS?.trim();
  const timeoutMs = configuredTimeout ? Number(configuredTimeout) : DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    console.error(`REAL_SANDBOX_TIMEOUT_MS debe ser un entero entre 1 y ${MAX_TIMEOUT_MS}.`);
    process.exitCode = 1;
    return;
  }
  const report = await runRealSandboxSuite({ timeoutMs });
  const markdown = formatMarkdownReport(report);
  console.log(markdown);

  const jsonPath = process.env.REAL_SANDBOX_REPORT_JSON;
  const mdPath = process.env.REAL_SANDBOX_REPORT_MD;
  if (jsonPath?.trim()) {
    await mkdir(dirname(jsonPath), { recursive: true });
    await writeFile(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  if (mdPath?.trim()) {
    await mkdir(dirname(mdPath), { recursive: true });
    await writeFile(mdPath, markdown, 'utf8');
  }

  const hasHttpResponse = report.modules.some(({ checks }) =>
    checks.some(({ httpStatus }) => httpStatus !== null));
  if (!hasHttpResponse) {
    console.error('Ningún caso obtuvo una respuesta HTTP de sandbox. Consulta el reporte NO_DISPONIBLE.');
  }
  if (!hasHttpResponse || report.modules.some(({ status }) => status === 'FAIL')) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('REAL sandbox verification failed unexpectedly; credentials omitted.');
    process.exitCode = 1;
  });
}
