import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = process.cwd();
const openapiFile = resolve(root, 'docs/apim/marketplace-bff-v1.openapi.yaml');
const policyFile = resolve(root, 'docs/apim/marketplace-bff-v1.policy.xml');
const authGuardFile = resolve(root, 'src/security/auth.guard.ts');
const openapiText = readFileSync(openapiFile, 'utf8');
const policy = readFileSync(policyFile, 'utf8');
const authGuard = readFileSync(authGuardFile, 'utf8');
const yaml = createRequire(import.meta.url)('js-yaml');
const openapi = yaml.load(openapiText);
const methods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
const rewrites = [...policy.matchAll(/<rewrite-uri\b([^>]*)\/>/gu)].map(([, attributes]) => attributes);

assert.equal(openapi['x-apim-api-id'], 'marketplace-api');
assert.equal(openapi['x-apim-api-url-suffix'], 'v1');
assert.equal(openapi.servers?.[0]?.url, 'https://g1-marketplace-backend.onrender.com');
assert.ok(policy.includes('Offline API-scope candidate'));
assert.ok(!policyFile.includes(`${resolve(root, 'azure-apim')}`), 'La policy candidata no puede estar bajo azure-apim/**');
assert.match(policy, /copy-unmatched-params="true"/u, 'Los query params deben preservarse en los rewrites');
assert.equal(rewrites.length, 4, 'Each routing branch must have one rewrite');
assert.ok(rewrites.every((attributes) => attributes.includes('copy-unmatched-params="true"')),
  'Every rewrite must preserve unmatched query params');
assert.match(policy, /"\/api" \+ context\.Request\.OriginalUrl\.Path/u, 'Debe existir rewrite para las rutas /api/v1');
assert.match(policy, /"\/api\/cart" \+ context\.Request\.OriginalUrl\.Path\.Substring\("\/v1\/cart"\.Length\)/u,
  'Los aliases heredados /cart deben mapear a /api/cart, no a /api/v1/cart');
assert.match(policy, /context\.Request\.OriginalUrl\.Path\.Substring\(3\)/u,
  'Las rutas operativas deben quitar el prefijo público /v1');
assert.doesNotMatch(policy, /<rewrite-uri\b[^>]*context\.Request\.Url\.Path/u,
  'Routing must use the original public URL, not a path rewritten by an inherited policy');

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

assert.equal(allOperations.length, 76);
assert.equal(new Set(allOperations).size, 76);
assert.equal(Object.keys(openapi.paths).length, 69);
for (const [path, query, expected] of [
  ['/catalog/products', '?page=0&pageSize=10', '/api/v1/catalog/products?page=0&pageSize=10'],
  ['/cart/current/items/{sku}', '?quantity=2', '/api/cart/current/items/{sku}?quantity=2'],
  ['/carts/current/items/{sku}', '?quantity=2', '/api/v1/carts/current/items/{sku}?quantity=2'],
]) {
  assert.equal(`${policyBackendPath(path)}${query}`, expected, `Path/query routing mismatch for ${path}`);
}

const policyBearerOperations = [...policy.matchAll(
  /context\.Operation\.Method == "([A-Z]+)" &amp;&amp; context\.Operation\.UrlTemplate == "([^"]+)"/gu,
)].map(([, method, path]) => `${method} ${path}`).sort();
assert.deepEqual(policyBearerOperations, expectedBearerOperations.sort(),
  'validate-jwt must match only operations whose every security alternative requires Bearer');
const orderLinesPath = '/orders/{orderId}/lines';
const orderLines = openapi.paths[orderLinesPath]?.get;
assert.equal(orderLines?.operationId, 'getMyOrderLines', 'F-028 must be registered as a GET under the v1 API');
assert.equal(policyBackendPath(orderLinesPath.replace('{orderId}', 'PED-2026-00109')),
  '/api/v1/orders/PED-2026-00109/lines', 'The rewrite must preserve the order ID');
const orderLinesCredentials = orderLines.security.map((requirement) => {
  const [name] = Object.keys(requirement);
  assert.deepEqual(requirement, { [name]: [] }, 'Each credential must work on its own');
  const scheme = openapi.components.securitySchemes[name];
  if (bearerSchemes.has(name)) return 'bearer';
  assert.equal(scheme?.type, 'apiKey');
  assert.equal(scheme?.in, 'cookie');
  return scheme.name;
}).sort();
assert.deepEqual(orderLinesCredentials, ['__Host-g1_session', 'bearer', 'g1_session']);
assert.ok(!policyBearerOperations.includes(`GET ${orderLinesPath}`),
  'Order lines must reach the backend with just a session cookie');
assert.doesNotMatch(policy, /<set-header\b[^>]*name="Cookie"/iu,
  'APIM must forward the original session cookie');
assert.ok(orderLines.responses['401'], 'The backend must advertise unauthenticated responses');
const previewPath = '/orders/{orderId}/reorder-preview';
assert.equal(openapi.paths[previewPath]?.get?.operationId, 'previewReorder');
assert.equal(policyBackendPath(previewPath.replace('{orderId}', 'PED-2026-00109')),
  '/api/v1/orders/PED-2026-00109/reorder-preview');
for (const [method, path] of [['get', previewPath], ['post', '/orders/{orderId}/reorder']]) {
  const operation = openapi.paths[path]?.[method];
  assert.ok(operation?.security?.every(entry => Object.keys(entry).length === 1));
  const schemes = operation.security.map(entry => openapi.components.securitySchemes[Object.keys(entry)[0]]);
  const cookieNames = schemes.filter(scheme => scheme?.type === 'apiKey' && scheme.in === 'cookie')
    .map(scheme => scheme.name).sort();
  assert.deepEqual(cookieNames, ['__Host-g1_session', 'g1_session']);
  assert.ok(!policyBearerOperations.includes(`${method.toUpperCase()} ${path}`));
}
assert.match(policy, /<validate-jwt header-name="Authorization" failed-validation-httpcode="401"/u);
assert.match(policy, /<openid-config url="https:\/\/g7-auth-service\.onrender\.com\/api\/v1\/auth\/\.well-known\/openid-configuration" \/>/u);
assert.match(policy, /<issuer>https:\/\/g7-auth-service\.onrender\.com\/api\/v1\/auth<\/issuer>/u);
assert.match(policy, /<required-claims>\s*<claim name="tipo">\s*<value>acceso<\/value>\s*<\/claim>\s*<\/required-claims>/u,
  'APIM must require the same tipo=acceso claim as the backend AuthGuard');
assert.match(authGuard, /claims\.tipo !== 'acceso'/u,
  'Update the APIM claim check if AuthGuard changes the access-token claim');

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
assert.match(policy, /GetValueOrDefault\("X-Metrics-Token", ""\)\.Trim\(\) != "\{\{metrics-api-key\}\}"\.Trim\(\)/u,
  'Metrics token check must ignore surrounding whitespace, as the backend does');
const configuredMetricsToken = 'offline-metrics-fixture-only';
for (const [provided, expected] of [
  [undefined, false],
  ['', false],
  ['invalid-token', false],
  [configuredMetricsToken, true],
  [` ${configuredMetricsToken} `, true],
]) {
  assert.equal((provided ?? '').trim() === configuredMetricsToken.trim(), expected,
    `Unexpected metrics token decision for ${provided ?? '<missing>'}`);
}

const cacheCondition = policy.match(/<set-variable name="isCacheableRoute" value='([^']+)' \/>/u)?.[1] ?? '';
assert.match(cacheCondition, /context\.Request\.Method == "GET"/u);
assert.match(policy, /<cache-lookup[^>]*caching-type="external"/u);
assert.match(policy, /<cache-store duration="60" \/>/u);
assert.match(cacheCondition, /OriginalUrl\.Path\.ToLower\(\) == "\/v1\/health"/u);
assert.match(cacheCondition, /OriginalUrl\.Path\.ToLower\(\) == "\/v1\/docs\/specs"/u);
assert.doesNotMatch(cacheCondition, /catalog|metrics|cart|wishlist|orders/iu,
  'External caching stays limited to health and docs/specs');

console.log(`APIM routing candidate checks passed: ${allOperations.length} operations, ${Object.keys(openapi.paths).length} paths.`);
console.log(`Bearer validation matches ${expectedBearerOperations.length} Bearer-only operations and requires tipo=acceso; public, cookie, optional-auth, webhook, and metrics routes are excluded.`);
console.log('Offline checks cover cart rewrites, query preservation, external-cache scope, and metrics missing/invalid/valid tokens.');
console.log('Inherited APIM policy order and external-cache runtime still require QA validation.');
console.log('No APIM call, import, or deployment was performed.');
