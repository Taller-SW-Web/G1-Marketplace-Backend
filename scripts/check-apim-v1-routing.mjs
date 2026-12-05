import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = process.cwd();
const openapiFile = resolve(root, 'docs/apim/marketplace-bff-v1.openapi.yaml');
const policyFile = resolve(root, 'docs/apim/marketplace-bff-v1.policy.xml');
const openapiText = readFileSync(openapiFile, 'utf8');
const policy = readFileSync(policyFile, 'utf8');
const yaml = createRequire(import.meta.url)('js-yaml');
const openapi = yaml.load(openapiText);
const methods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);

assert.equal(openapi['x-apim-api-id'], 'marketplace-api');
assert.equal(openapi['x-apim-api-url-suffix'], 'v1');
assert.equal(openapi.servers?.[0]?.url, 'https://g1-marketplace-backend.onrender.com');
assert.ok(policy.includes('Offline API-scope candidate'));
assert.ok(!policyFile.includes(`${resolve(root, 'azure-apim')}`), 'La policy candidata no puede estar bajo azure-apim/**');
assert.match(policy, /copy-unmatched-params="true"/u, 'Los query params deben preservarse en los rewrites');
assert.match(policy, /"\/api" \+ context\.Request\.Url\.Path/u, 'Debe existir rewrite para las rutas /api/v1');
assert.match(policy, /"\/api\/cart" \+ context\.Request\.Url\.Path\.Substring\("\/v1\/cart"\.Length\)/u,
  'Los aliases heredados /cart deben mapear a /api/cart, no a /api/v1/cart');
assert.match(policy, /context\.Request\.Url\.Path\.Substring\(3\)/u,
  'Las rutas operativas deben quitar el prefijo público /v1');

const bearerSchemes = new Set(Object.entries(openapi.components?.securitySchemes ?? {})
  .filter(([, scheme]) => scheme.type === 'http' && scheme.scheme === 'bearer')
  .map(([name]) => name));
const expectedBearerOperations = [];
const allOperations = [];

function expectedBackendPath(path) {
  if (path === '/') return '/';
  if (['/health', '/ready', '/live', '/docs', '/docs/specs', '/metrics'].includes(path) ||
      path.startsWith('/docs/specs/')) return path;
  if (path === '/cart' || path.startsWith('/cart/')) return `/api${path}`;
  return `/api/v1${path}`;
}

function policyBackendPath(path) {
  const requestPath = path === '/' ? '/v1/' : `/v1${path}`;
  if (requestPath === '/v1' || requestPath === '/v1/') return '/';
  if (['/v1/health', '/v1/ready', '/v1/live', '/v1/docs', '/v1/metrics'].includes(requestPath) ||
      requestPath.startsWith('/v1/docs/')) return requestPath.slice(3);
  if (requestPath === '/v1/cart' || requestPath.startsWith('/v1/cart/')) {
    return `/api/cart${requestPath.slice('/v1/cart'.length)}`;
  }
  return `/api${requestPath}`;
}

for (const [path, pathItem] of Object.entries(openapi.paths ?? {})) {
  assert.ok(path.startsWith('/') && path !== '/v1' && !path.startsWith('/v1/'),
    `Path must be relative to API suffix v1: ${path}`);
  for (const [method, operation] of Object.entries(pathItem)) {
    if (!methods.has(method.toLowerCase())) continue;
    const key = `${method.toUpperCase()} ${path}`;
    allOperations.push(key);
    const backendPath = operation['x-backend-path'] ?? expectedBackendPath(path);
    assert.equal(policyBackendPath(path), backendPath, `Routing candidate mismatch for ${key}`);

    const security = operation.security ?? [];
    if (security.length > 0 && security.every((requirement) =>
      Object.keys(requirement).some((scheme) => bearerSchemes.has(scheme)))) {
      expectedBearerOperations.push(key);
    }
  }
}

assert.equal(allOperations.length, 68);
assert.equal(new Set(allOperations).size, 68);
assert.equal(Object.keys(openapi.paths).length, 63);

const policyBearerOperations = [...policy.matchAll(
  /context\.Operation\.Method == "([A-Z]+)" &amp;&amp; context\.Operation\.UrlTemplate == "([^"]+)"/gu,
)].map(([, method, path]) => `${method} ${path}`).sort();
assert.deepEqual(policyBearerOperations, expectedBearerOperations.sort(),
  'validate-jwt must match only operations whose every security alternative requires Bearer');
assert.match(policy, /<openid-config url="https:\/\/g7-auth-service\.onrender\.com\/api\/v1\/auth\/\.well-known\/openid-configuration" \/>/u);
assert.match(policy, /<issuer>https:\/\/g7-auth-service\.onrender\.com\/api\/v1\/auth<\/issuer>/u);

const metricsOperation = openapi.paths['/metrics']?.get;
assert.equal(metricsOperation?.['x-internal'], true);
assert.ok(metricsOperation?.security?.some((requirement) => Object.hasOwn(requirement, 'metricsToken')));
assert.deepEqual(Object.keys(metricsOperation?.responses?.['401']?.content?.['application/json']?.schema?.properties ?? {}).sort(),
  ['code', 'message'], 'Metrics 401 must match the BFF error body');
assert.match(policy, /"X-Metrics-Token"[\s\S]*?"\{\{metrics-api-key\}\}"[\s\S]*?<set-status code="401"/u,
  'La ruta de métricas debe validar el named value y responder 401 antes de llegar al backend');
assert.match(policy, /Configure secret named value metrics-api-key to the same value as backend METRICS_API_KEY/u);
assert.match(policy, /<set-body>\{"code":"METRICS_UNAUTHORIZED","message":/u,
  'APIM metrics 401 body must match the BFF contract');

console.log(`APIM routing candidate checks passed: ${allOperations.length} operations, ${Object.keys(openapi.paths).length} paths.`);
console.log(`Bearer validation matches ${expectedBearerOperations.length} Bearer-only operations; public, cookie, optional-auth, webhook, and metrics routes are excluded.`);
console.log('No APIM call, import, or deployment was performed.');
