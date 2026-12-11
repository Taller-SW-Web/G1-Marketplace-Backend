import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  BLOCKED_ROUTES,
  CART_ROUTE_ALIASES,
  CONTRACTED_CART_ROUTES,
  SOURCE_CONTRACTS,
  buildOpenApiArtifact,
  expectedOperationKeys,
  findComponentReferences,
  outputComponentInventory,
  outputFilePath,
  outputOperationBlock,
  outputPathOperations,
} from './apim-v1-openapi.mjs';

const result = buildOpenApiArtifact();
const artifactPath = outputFilePath();
const artifact = readFileSync(artifactPath, 'utf8').replace(/\r\n/g, '\n');
const expectedArtifact = result.output.replace(/\r\n/g, '\n');
assert.equal(
  artifact,
  expectedArtifact,
  `El OpenAPI consolidado esta desactualizado. Ejecuta: npm run build:apim:v1 (${artifactPath})`,
);

const expectedOperations = expectedOperationKeys(result);
const parsedRoutes = outputPathOperations(artifact);
const operationIds = [...artifact.matchAll(/^\s*(?:"operationId"|operationId)\s*:\s*(?:"([^"]+)"|'([^']+)'|([^\s,]+))/gmu)]
  .map((match) => match[1] ?? match[2] ?? match[3]);
assert.equal(result.contractedOperations.length, 50, 'Deben existir exactamente 50 operaciones de negocio bajo /api/v1');
assert.equal(result.allOperations.length, 76, 'El inventario completo debe contener exactamente 76 operaciones');
assert.equal(parsedRoutes.operations.length, 76, 'El OpenAPI debe contener exactamente 76 operaciones');
assert.equal(operationIds.length, 76, 'Cada operación debe tener operationId');
assert.equal(new Set(operationIds).size, operationIds.length, 'Los operationId deben ser únicos');
assert.equal(result.allOperations.filter(({ kind }) => kind === 'alias').length, 18,
  'Deben incluirse los 18 aliases de carrito');
assert.equal(result.allOperations.filter(({ kind }) => kind === 'operational').length, 7,
  'Deben añadirse las siete rutas operativas no descritas en los contratos fuente');
assert.deepEqual(parsedRoutes.operations, expectedOperations, 'Las rutas/metodos consolidados deben coincidir con las fuentes');
assert.equal(new Set(parsedRoutes.paths).size, parsedRoutes.paths.length, 'No debe haber paths duplicados');
assert.equal(parsedRoutes.paths.length, 69, 'El OpenAPI completo debe contener 69 paths públicos');
assert.ok(parsedRoutes.paths.every((path) => path.startsWith('/')),
  'Todos los paths importados deben ser absolutos respecto al sufijo');
assert.ok(parsedRoutes.paths.every((path) => path !== '/v1' && !path.startsWith('/v1/')),
  'El sufijo APIM /v1 no debe duplicarse en los operation paths');
assert.ok(parsedRoutes.paths.includes('/health'), 'El readiness debe importarse como /health respecto al sufijo /v1');

for (const operation of result.contractedOperations) {
  assert.ok(operation.sourcePath.startsWith('/api/v1/'), `${operation.sourcePath} no tiene prefijo fuente esperado`);
  assert.equal(operation.publicPath, operation.sourcePath.slice('/api/v1'.length), `Se altero una ruta distinta al prefijo: ${operation.sourcePath}`);
}
assert.deepEqual(
  result.sourcePathsOutsideV1,
  ['GET /health'],
  'La unica operacion de los contratos fuente fuera de /api/v1 debe ser GET /health',
);

assert.match(artifact, /^openapi: 3\.0\.3$/m, 'El contrato importable debe usar OpenAPI 3.0.3');
assert.match(artifact, /^  title: .*complete APIM route contract/m, 'El titulo debe identificar el contrato completo');
assert.match(artifact, /^x-artifact-scope: "complete-backend-route-inventory"$/m);
assert.match(artifact, /^  - url: "https:\/\/g1-marketplace-backend\.onrender\.com"$/m,
  'El server debe usar el origen backend confirmado');
assert.match(artifact, /^x-apim-api-id: "marketplace-api"$/m);
assert.match(artifact, /^x-apim-api-url-suffix: "v1"$/m);
assert.doesNotMatch(artifact, /^security:/m, 'No se debe filtrar la seguridad global de un contrato a otros dominios');
assert.match(artifact, /^  business: 50$/m);
assert.match(artifact, /^  deprecated-cart-aliases: 18$/m);
assert.match(artifact, /^  operational: 8$/m);

for (const source of SOURCE_CONTRACTS) {
  assert.ok(artifact.includes(`docs/contratos/${source.file}`), `No se declaro la fuente ${source.file}`);
}

for (const blocked of BLOCKED_ROUTES) {
  const publicOperation = blocked.operation.replace(' /api/v1/', ' /v1/');
  const source = readFileSync(blocked.source, 'utf8');
  assert.ok(source.includes(blocked.marker), `Revisa la ruta bloqueada ${blocked.operation} en ${blocked.source}`);
  assert.ok(!expectedOperations.includes(publicOperation),
    `La ruta sin contrato no debe aparecer en las fuentes: ${blocked.operation}`);
  assert.ok(artifact.includes(`"${blocked.operation}"`), `No se documento el bloqueo de ${blocked.operation}`);
  assert.ok(!parsedRoutes.operations.includes(publicOperation),
    `La ruta sin contrato no debe aparecer en el OpenAPI: ${blocked.operation}`);
}
for (const route of CONTRACTED_CART_ROUTES) {
  assert.ok(expectedOperations.includes(route.publicOperation),
    `La ruta de carrito contratada debe aparecer en las fuentes: ${route.sourceOperation}`);
  assert.ok(parsedRoutes.operations.includes(route.publicOperation),
    `La ruta de carrito contratada debe aparecer en el OpenAPI: ${route.publicOperation}`);
  const h3Bearer = result.renames.get('h3').get('securitySchemes/bearerAuth') ?? 'bearerAuth';
  const [method, path] = route.publicOperation.split(' ');
  const pathItem = parsedRoutes.pathEntries.find(({ key }) => key === path);
  assert.ok(outputOperationBlock(pathItem, method.toLowerCase())?.some((line) => line.includes(h3Bearer)),
    `La autenticación Bearer del carrito debe conservarse en ${route.publicOperation}`);
}
const cartController = readFileSync(new URL('../src/cart/cart.controller.ts', import.meta.url), 'utf8');
assert.match(cartController, /@Controller\(\['api\/v1\/carts', 'api\/cart'\]\)/,
  'El controlador debe seguir declarando ambos prefijos de carrito');
for (const marker of [
  "@Get(['current', ''])",
  "@Post(['current/items', 'items'])",
  "@Patch(['current/items/:sku', 'items/:sku'])",
  "@Delete(['current/items/:sku', 'items/:sku'])",
  "@Post(['current/merge-anonymous', 'merge-anonymous'])",
  "@Post(['current/items/:sku/move-to-wishlist', 'items/:sku/move-to-wishlist'])",
]) {
  assert.ok(cartController.includes(marker), `La ruta alias debe existir en CartController: ${marker}`);
}
for (const alias of CART_ROUTE_ALIASES) {
  const method = alias.sourceOperation.split(' ', 1)[0];
  const expected = `${method} ${alias.publicPath}`;
  assert.ok(expectedOperations.includes(expected), `Falta el alias ${expected}`);
  assert.ok(parsedRoutes.operations.includes(expected), `El alias no aparece en el artefacto: ${expected}`);
  const pathItem = parsedRoutes.pathEntries.find(({ key }) => key === alias.publicPath);
  const block = outputOperationBlock(pathItem, method.toLowerCase());
  assert.ok(block?.some((line) => /^ {6}(?:"deprecated"|deprecated)\s*:\s*true$/.test(line)),
    `El alias debe marcarse deprecated: ${expected}`);
  assert.ok(block?.some((line) => line.includes(`"x-backend-path": ${JSON.stringify(alias.sourcePath)}`)),
    `Falta el backend path informativo para ${expected}`);
  const h3Bearer = result.renames.get('h3').get('securitySchemes/bearerAuth') ?? 'bearerAuth';
  assert.ok(block?.some((line) => line.includes(h3Bearer)),
    `El alias debe conservar la seguridad definida para el carrito: ${expected}`);
}
assert.match(artifact, /^x-source-security-errors:$/m, 'Debe conservarse el catalogo de errores de seguridad de origen');

for (const route of [
  ['GET', '/'],
  ['GET', '/health'],
  ['GET', '/ready'],
  ['GET', '/live'],
  ['GET', '/docs'],
  ['GET', '/docs/specs'],
  ['GET', '/docs/specs/{file}'],
  ['GET', '/metrics'],
]) {
  assert.ok(parsedRoutes.operations.includes(`${route[0]} ${route[1]}`),
    `Falta la ruta operativa ${route.join(' ')}`);
}
const healthController = readFileSync(new URL('../src/health/health.controller.ts', import.meta.url), 'utf8');
const docsController = readFileSync(new URL('../src/docs/docs.controller.ts', import.meta.url), 'utf8');
const metricsController = readFileSync(new URL('../src/observability/metrics.controller.ts', import.meta.url), 'utf8');
const ordersController = readFileSync(new URL('../src/orders/orders.controller.ts', import.meta.url), 'utf8');
assert.ok(
  healthController.includes("@Get(['', 'health'])") &&
  healthController.includes("@Get('ready')") &&
  healthController.includes("@Get('live')"),
  'Las rutas de health deben coincidir con HealthController',
);
assert.ok(docsController.includes("@Controller('docs')") && docsController.includes("@Get('specs/:file')"),
  'Las rutas docs deben coincidir con DocsController');
assert.ok(metricsController.includes("@Get('metrics')"), 'GET /metrics debe existir en MetricsController');
assert.ok(ordersController.includes("@Post(':orderId/reorder')"), 'POST reorder debe existir en OrdersController');
const metricsPath = parsedRoutes.pathEntries.find(({ key }) => key === '/metrics');
const metricsOperation = outputOperationBlock(metricsPath, 'get');
assert.ok(metricsOperation?.some((line) => /^ {6}(?:"x-internal"|x-internal)\s*:\s*true$/.test(line)),
  '/metrics debe clasificarse como interno');
assert.ok(metricsOperation?.some((line) => line.includes('metricsToken')),
  '/metrics debe conservar su esquema de autenticación por token');
assert.match(artifact, /"name": "x-metrics-token"/,
  'El esquema apiKey de /metrics debe documentar el header X-Metrics-Token');

const inventory = outputComponentInventory(artifact);
assert.ok(inventory.size > 0, 'El documento debe incluir components');
for (const renames of result.renames.values()) {
  for (const [key, name] of renames) {
    if (!key.startsWith('securitySchemes/')) continue;
    assert.ok(inventory.get('securitySchemes')?.has(name), `Falta el security scheme consolidado: ${name}`);
  }
}
for (const reference of findComponentReferences(artifact)) {
  assert.ok(reference.startsWith('#/components/'), `Referencia externa/no local no permitida: ${reference}`);
  const parts = reference.slice(2).split('/');
  assert.equal(parts.length, 3, `Referencia fuera de components no soportada: ${reference}`);
  const section = parts[1].replaceAll('~1', '/').replaceAll('~0', '~');
  const name = parts[2].replaceAll('~1', '/').replaceAll('~0', '~');
  assert.ok(inventory.get(section)?.has(name), `Referencia sin destino: ${reference}`);
}

for (const { file, id } of SOURCE_CONTRACTS) {
  if (id !== 'checkout') continue;
  const checkoutBearer = result.renames.get(id).get('securitySchemes/bearerAuth') ?? 'bearerAuth';
  const checkoutOperations = result.contractedOperations.filter((operation) => operation.file === file);
  assert.equal(checkoutOperations.length, 18, 'Checkout debe mantener sus dieciocho operaciones documentadas, incluidas líneas del pedido, recompra, CSAT y devoluciones');
  for (const operation of checkoutOperations) {
    if (operation.sourcePath === '/api/v1/webhooks/ventas/envios') {
      const pathItem = parsedRoutes.pathEntries.find(({ key }) => key === operation.publicPath);
      const block = outputOperationBlock(pathItem, operation.method.toLowerCase());
      assert.ok(block?.some((line) => /^ {8}- salesWebhookToken:\s*\[\]$/.test(line)),
        'Webhook de Ventas debe conservar su autenticación por token de webhook');
      continue;
    }
    const pathItem = parsedRoutes.pathEntries.find(({ key }) => key === operation.publicPath);
    const block = outputOperationBlock(pathItem, operation.method.toLowerCase());
    assert.ok(block?.some((line) => /^ {6}security\s*:/.test(line)),
      `No se traslado seguridad bearerAuth a ${operation.method} ${operation.publicPath}`);
    assert.ok(block?.some((line) => line.includes(`- ${checkoutBearer}: []`)),
      `No se preservo el requisito Bearer de ${operation.method} ${operation.publicPath}`);
  }
}

for (const entry of parsedRoutes.pathEntries) {
  const methods = entry.lines.flatMap((line) => {
    const match = line.match(/^ {4}(?:"([^"]+)"|'([^']+)'|([^:\s][^:]*)):\s*/);
    const method = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').toLowerCase();
    return ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'].includes(method) ? [method] : [];
  });
  for (const method of methods) {
    const operation = outputOperationBlock(entry, method);
    assert.ok(operation?.some((line) => /^ {6}(?:"responses"|responses)\s*:/.test(line)),
      `Falta responses en ${method.toUpperCase()} ${entry.key}`);
  }
}

// Parse and inspect the whole YAML document when the existing project dependency is available.
// The deterministic, dependency-free checks above still run if node_modules is absent.
let yaml;
try {
  yaml = createRequire(import.meta.url)('js-yaml');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}

if (yaml) {
  const document = yaml.load(artifact);
  assert.equal(document.openapi, '3.0.3');
  assert.equal(document['x-artifact-scope'], 'complete-backend-route-inventory');
  assert.equal(Object.keys(document.paths).length, parsedRoutes.paths.length);
  const securitySchemes = new Set(Object.keys(document.components?.securitySchemes ?? {}));
  const parsedOperationIds = [];
  function assertOpenApi30(value, path = '$') {
    if (Array.isArray(value)) {
      value.forEach((child, index) => assertOpenApi30(child, `${path}/${index}`));
      return;
    }
    if (!value || typeof value !== 'object') return;
    assert.ok(!Array.isArray(value.type), `OpenAPI 3.1 type array remains at ${path}`);
    assert.notEqual(value.type, 'null', `OpenAPI 3.1 null type remains at ${path}`);
    assert.ok(!Object.hasOwn(value, 'const'), `OpenAPI 3.1 const remains at ${path}`);
    for (const [key, child] of Object.entries(value)) assertOpenApi30(child, `${path}/${key}`);
  }
  assertOpenApi30(document);
  for (const [path, pathItem] of Object.entries(document.paths)) {
    assert.ok(path.startsWith('/') && path !== '/v1' && !path.startsWith('/v1/'));
    const operations = Object.entries(pathItem).filter(([method]) =>
      ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'].includes(method));
    assert.ok(operations.length > 0, `Path Item sin operaciones: ${path}`);
    for (const [method, operation] of operations) {
      assert.ok(operation.responses && Object.keys(operation.responses).length > 0,
        `OpenAPI operation sin responses: ${method.toUpperCase()} ${path}`);
      parsedOperationIds.push(operation.operationId);
      for (const requirement of operation.security ?? []) {
        for (const scheme of Object.keys(requirement)) {
          assert.ok(securitySchemes.has(scheme),
            `Security scheme sin definir en ${method.toUpperCase()} ${path}: ${scheme}`);
        }
      }
      for (const parameter of operation.parameters ?? []) {
        if (parameter.in === 'path') assert.equal(parameter.required, true,
          `Path parameter opcional en ${method.toUpperCase()} ${path}: ${parameter.name}`);
      }
    }
  }
  assert.equal(new Set(parsedOperationIds).size, parsedOperationIds.length, 'Los operationId deben ser únicos');
  console.log('YAML/OpenAPI object structure: parsed with js-yaml.');
} else {
  console.log('YAML parser unavailable (node_modules absent); deterministic structure scan passed.');
}

console.log(`Source contracts: ${SOURCE_CONTRACTS.length}`);
console.log(`Business operations: ${result.contractedOperations.length}`);
console.log(`Deprecated cart aliases: ${CART_ROUTE_ALIASES.length}`);
console.log(`Complete backend operations: ${parsedRoutes.operations.length}`);
console.log(`OpenAPI paths: ${parsedRoutes.paths.length}`);
console.log(`Resolved local component references: ${findComponentReferences(artifact).length}`);
console.log('Operational routes included; exceptional backend paths are in x-backend-path and the routing candidate.');
if (BLOCKED_ROUTES.length === 0) {
  console.log('No implemented-but-uncontracted BFF routes are blocked.');
} else {
  console.log('Explicitly blocked BFF routes:');
  for (const { operation } of BLOCKED_ROUTES) console.log(`  BLOCKED ${operation}`);
}
console.log('Contracted canonical cart routes:');
for (const { publicOperation } of CONTRACTED_CART_ROUTES) console.log(`  INCLUDED ${publicOperation}`);
console.log('Confirmed backend origin recorded; no Azure call, import, or deployment was performed.');
