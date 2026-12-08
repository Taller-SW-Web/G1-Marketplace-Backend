import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const SOURCE_CONTRACTS = [
  { file: 'auth-h4.openapi.yaml', id: 'auth', prefix: 'Auth', format: 'yaml' },
  { file: 'checkout-h4.openapi.yaml', id: 'checkout', prefix: 'Checkout', format: 'yaml' },
  { file: 'openapi-catalogo-h4.json', id: 'catalog', prefix: 'Catalog', format: 'json' },
  { file: 'openapi-h3.json', id: 'h3', prefix: 'H3', format: 'json' },
  { file: 'product-detail-h4.openapi.yaml', id: 'productDetail', prefix: 'ProductDetail', format: 'yaml' },
];

export const CONTRACTED_CART_ROUTES = [
  {
    sourceOperation: 'DELETE /api/v1/carts/current/items/{sku}',
    publicOperation: 'DELETE /carts/current/items/{sku}',
  },
  {
    sourceOperation: 'POST /api/v1/carts/current/merge-anonymous',
    publicOperation: 'POST /carts/current/merge-anonymous',
  },
  {
    sourceOperation: 'POST /api/v1/carts/current/items/{sku}/move-to-wishlist',
    publicOperation: 'POST /carts/current/items/{sku}/move-to-wishlist',
  },
];

export const CART_ROUTE_ALIASES = [
  { sourceOperation: 'GET /api/v1/carts/current', sourcePath: '/api/v1/carts', publicPath: '/carts' },
  { sourceOperation: 'GET /api/v1/carts/current', sourcePath: '/api/cart/current', publicPath: '/cart/current' },
  { sourceOperation: 'GET /api/v1/carts/current', sourcePath: '/api/cart', publicPath: '/cart' },
  { sourceOperation: 'POST /api/v1/carts/current/items', sourcePath: '/api/v1/carts/items', publicPath: '/carts/items' },
  { sourceOperation: 'POST /api/v1/carts/current/items', sourcePath: '/api/cart/current/items', publicPath: '/cart/current/items' },
  { sourceOperation: 'POST /api/v1/carts/current/items', sourcePath: '/api/cart/items', publicPath: '/cart/items' },
  { sourceOperation: 'PATCH /api/v1/carts/current/items/{sku}', sourcePath: '/api/v1/carts/items/{sku}', publicPath: '/carts/items/{sku}' },
  { sourceOperation: 'PATCH /api/v1/carts/current/items/{sku}', sourcePath: '/api/cart/current/items/{sku}', publicPath: '/cart/current/items/{sku}' },
  { sourceOperation: 'PATCH /api/v1/carts/current/items/{sku}', sourcePath: '/api/cart/items/{sku}', publicPath: '/cart/items/{sku}' },
  { sourceOperation: 'DELETE /api/v1/carts/current/items/{sku}', sourcePath: '/api/v1/carts/items/{sku}', publicPath: '/carts/items/{sku}' },
  { sourceOperation: 'DELETE /api/v1/carts/current/items/{sku}', sourcePath: '/api/cart/current/items/{sku}', publicPath: '/cart/current/items/{sku}' },
  { sourceOperation: 'DELETE /api/v1/carts/current/items/{sku}', sourcePath: '/api/cart/items/{sku}', publicPath: '/cart/items/{sku}' },
  { sourceOperation: 'POST /api/v1/carts/current/merge-anonymous', sourcePath: '/api/v1/carts/merge-anonymous', publicPath: '/carts/merge-anonymous' },
  { sourceOperation: 'POST /api/v1/carts/current/merge-anonymous', sourcePath: '/api/cart/current/merge-anonymous', publicPath: '/cart/current/merge-anonymous' },
  { sourceOperation: 'POST /api/v1/carts/current/merge-anonymous', sourcePath: '/api/cart/merge-anonymous', publicPath: '/cart/merge-anonymous' },
  { sourceOperation: 'POST /api/v1/carts/current/items/{sku}/move-to-wishlist', sourcePath: '/api/v1/carts/items/{sku}/move-to-wishlist', publicPath: '/carts/items/{sku}/move-to-wishlist' },
  { sourceOperation: 'POST /api/v1/carts/current/items/{sku}/move-to-wishlist', sourcePath: '/api/cart/current/items/{sku}/move-to-wishlist', publicPath: '/cart/current/items/{sku}/move-to-wishlist' },
  { sourceOperation: 'POST /api/v1/carts/current/items/{sku}/move-to-wishlist', sourcePath: '/api/cart/items/{sku}/move-to-wishlist', publicPath: '/cart/items/{sku}/move-to-wishlist' },
];

export const BLOCKED_ROUTES = [];

const BLOCKED_OPERATION_KEYS = new Set(BLOCKED_ROUTES.map(({ operation }) => operation));

export const OPENAPI_METHODS = new Set([
  'get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace',
]);

const ROOT = process.cwd();
const CONTRACTS_DIR = join(ROOT, 'docs', 'contratos');
const OUTPUT_FILE = join(ROOT, 'docs', 'apim', 'marketplace-bff-v1.openapi.yaml');

function parseYamlKey(line, indentation) {
  const spaces = ' '.repeat(indentation);
  if (!line.startsWith(spaces) || line[indentation] === ' ') return undefined;

  const rest = line.slice(indentation);
  let colon = -1;
  let quote;
  for (let index = 0; index < rest.length; index += 1) {
    const char = rest[index];
    if (quote === '"' && char === '\\') {
      index += 1;
      continue;
    }
    if (quote === "'" && char === "'" && rest[index + 1] === "'") {
      index += 1;
      continue;
    }
    if (quote && char === quote) {
      quote = undefined;
      continue;
    }
    if (!quote && (char === '"' || char === "'")) {
      quote = char;
      continue;
    }
    if (!quote && char === ':') {
      colon = index;
      break;
    }
  }
  if (colon < 0) return undefined;

  const rawKey = rest.slice(0, colon).trim();
  if (!rawKey) return undefined;
  let key = rawKey;
  if (rawKey.startsWith('"')) {
    try {
      key = JSON.parse(rawKey);
    } catch {
      return undefined;
    }
  } else if (rawKey.startsWith("'")) {
    key = rawKey.slice(1, -1).replaceAll("''", "'");
  }
  return { key, colon, rawKey };
}

function getTopLevelSection(lines, sectionName) {
  const start = lines.findIndex((line) => new RegExp(`^${sectionName}:\\s*(?:#.*)?$`).test(line));
  if (start < 0) return undefined;

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.length > 0 && !line.startsWith(' ') && !line.startsWith('#') && !line.startsWith('---')) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end);
}

function getMapEntries(sectionLines, indentation) {
  if (!sectionLines) return [];
  const entries = [];
  for (let index = 1; index < sectionLines.length; index += 1) {
    const parsed = parseYamlKey(sectionLines[index], indentation);
    if (!parsed) continue;
    let end = index + 1;
    while (end < sectionLines.length && !parseYamlKey(sectionLines[end], indentation)) end += 1;
    entries.push({
      key: parsed.key,
      keyLineIndex: index,
      lines: sectionLines.slice(index, end),
    });
    index = end - 1;
  }
  return entries;
}

function yamlSourceDocument(file) {
  const text = readFileSync(join(CONTRACTS_DIR, file), 'utf8');
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const openapi = lines.find((line) => line.startsWith('openapi:'))?.slice('openapi:'.length).trim();
  if (!openapi) throw new Error(`${file}: falta openapi:`);

  const pathEntries = getMapEntries(getTopLevelSection(lines, 'paths'), 2);
  const componentRoot = getTopLevelSection(lines, 'components');
  const componentSections = getMapEntries(componentRoot, 2).map((section) => ({
    name: section.key,
    entries: getMapEntries(section.lines, 4),
  }));
  if (pathEntries.length === 0) throw new Error(`${file}: no se pudieron leer paths`);
  return {
    text,
    lines,
    openapi,
    pathEntries,
    componentSections,
    securityLines: getTopLevelSection(lines, 'security'),
  };
}

function readSources() {
  return SOURCE_CONTRACTS.map((source) => {
    if (source.format === 'yaml') {
      return { ...source, document: yamlSourceDocument(source.file) };
    }
    const document = JSON.parse(readFileSync(join(CONTRACTS_DIR, source.file), 'utf8'));
    if (typeof document.openapi !== 'string' || !document.paths) {
      throw new Error(`${source.file} no es un documento OpenAPI con paths`);
    }
    return { ...source, document };
  });
}

function sourceComponentInventory(source) {
  if (source.format === 'json') {
    return Object.entries(source.document.components ?? {}).map(([section, entries]) => ({
      section,
      names: Object.keys(entries),
    }));
  }
  return source.document.componentSections.map(({ name, entries }) => ({
    section: name,
    names: entries.map(({ key }) => key),
  }));
}

function componentRenameMaps(sources) {
  const occurrences = new Map();
  for (const source of sources) {
    for (const { section, names } of sourceComponentInventory(source)) {
      for (const name of names) {
        const key = `${section}/${name}`;
        const values = occurrences.get(key) ?? [];
        values.push(source);
        occurrences.set(key, values);
      }
    }
  }

  const renames = new Map(sources.map((source) => [source.id, new Map()]));
  for (const [key, sourcesWithName] of occurrences) {
    if (sourcesWithName.length < 2) continue;
    const separator = key.indexOf('/');
    const section = key.slice(0, separator);
    const name = key.slice(separator + 1);
    for (const source of sourcesWithName) {
      renames.get(source.id).set(`${section}/${name}`, `${source.prefix}${name}`);
    }
  }

  const emittedNames = new Map();
  for (const source of sources) {
    for (const { section, names } of sourceComponentInventory(source)) {
      for (const originalName of names) {
        const key = `${section}/${renames.get(source.id).get(`${section}/${originalName}`) ?? originalName}`;
        const owner = emittedNames.get(key);
        if (owner) throw new Error(`Colision de componente sin resolver: ${key} (${owner} y ${source.file})`);
        emittedNames.set(key, source.file);
      }
    }
  }
  return renames;
}

function rewriteReferenceString(reference, sourceRenames) {
  if (typeof reference !== 'string' || !reference.startsWith('#/components/')) return reference;
  const parts = reference.slice(2).split('/');
  if (parts.length !== 3) return reference;
  const key = `${parts[1]}/${parts[2].replaceAll('~1', '/').replaceAll('~0', '~')}`;
  const renamed = sourceRenames.get(key);
  if (!renamed) return reference;
  return `#/components/${parts[1]}/${renamed.replaceAll('~', '~0').replaceAll('/', '~1')}`;
}

function rewriteJsonReferences(value, sourceRenames) {
  if (Array.isArray(value)) return value.map((entry) => rewriteJsonReferences(entry, sourceRenames));
  if (!value || typeof value !== 'object') return value;
  const rewritten = Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key,
    key === '$ref' && typeof entry === 'string'
      ? rewriteReferenceString(entry, sourceRenames)
      : key === 'security' && Array.isArray(entry)
        ? entry.map((requirement) => Object.fromEntries(Object.entries(requirement).map(([name, scopes]) => [
          sourceRenames.get(`securitySchemes/${name}`) ?? name,
          rewriteJsonReferences(scopes, sourceRenames),
        ])))
        : rewriteJsonReferences(entry, sourceRenames),
  ]));
  if (Array.isArray(rewritten.type)) {
    const types = rewritten.type.filter((type) => type !== 'null');
    if (rewritten.type.length - types.length !== 1 || types.length !== 1) {
      throw new Error(`No se puede representar el tipo OpenAPI 3.1 en 3.0.3: ${JSON.stringify(rewritten.type)}`);
    }
    rewritten.type = types[0];
    rewritten.nullable = true;
  }
  if (Object.hasOwn(rewritten, 'const')) {
    if (Array.isArray(rewritten.enum) && !rewritten.enum.some((value) => JSON.stringify(value) === JSON.stringify(rewritten.const))) {
      throw new Error(`El valor const no coincide con enum en OpenAPI 3.0.3: ${JSON.stringify(rewritten.const)}`);
    }
    rewritten.enum = [rewritten.const];
    delete rewritten.const;
  }
  for (const keyword of ['anyOf', 'oneOf']) {
    const alternatives = rewritten[keyword];
    if (!Array.isArray(alternatives) || !alternatives.some((alternative) => alternative?.type === 'null')) continue;
    const nonNull = alternatives.filter((alternative) => alternative?.type !== 'null');
    if (nonNull.length !== 1 || typeof nonNull[0].type !== 'string') {
      throw new Error(`No se puede representar ${keyword} con null en OpenAPI 3.0.3`);
    }
    delete rewritten[keyword];
    return { ...nonNull[0], ...rewritten, nullable: true };
  }
  return rewritten;
}

function rewriteYamlReferences(text, sourceRenames) {
  let result = text;
  for (const [key, newName] of sourceRenames) {
    const separator = key.indexOf('/');
    const section = key.slice(0, separator);
    const name = key.slice(separator + 1);
    const oldRef = `#/components/${section}/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`;
    const newRef = `#/components/${section}/${newName.replaceAll('~', '~0').replaceAll('/', '~1')}`;
    const escaped = oldRef.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    result = result.replace(new RegExp(`${escaped}(?=$|[\\s\\"',})\\]])`, 'g'), newRef);
    if (section === 'securitySchemes') {
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      result = result.replace(new RegExp(`^(\\s*-\\s*)${escapedName}(?=\\s*:)`, 'gm'), `$1${newName}`);
    }
  }
  return result;
}

function globalSecurityForYaml(source) {
  const section = source.document.securityLines;
  if (!section) return undefined;
  const header = section[0].slice('security:'.length).trim();
  if (header === '[]') return undefined;
  if (header) return ['      security: ' + header];

  const children = section.slice(1).filter((line) => line.trim().length > 0);
  if (children.length === 0) return undefined;
  return ['      security:', ...children.map((line) => `      ${line}`)];
}

function addInheritedYamlSecurity(pathBlock, securityLines) {
  if (!securityLines) return pathBlock;
  const methods = [];
  for (let index = 1; index < pathBlock.length; index += 1) {
    const parsed = parseYamlKey(pathBlock[index], 4);
    if (parsed && OPENAPI_METHODS.has(String(parsed.key).toLowerCase())) methods.push(index);
  }

  let result = [...pathBlock];
  for (let position = methods.length - 1; position >= 0; position -= 1) {
    const start = methods[position];
    const end = methods[position + 1] ?? result.length;
    const hasSecurity = result.slice(start + 1, end).some((line) => parseYamlKey(line, 6)?.key === 'security');
    if (!hasSecurity) result.splice(start + 1, 0, ...securityLines);
  }
  return result;
}

function quote(value) {
  return JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
}

function yamlMap(value, indentation) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Se esperaba un objeto OpenAPI para serializar a YAML');
  }
  const lines = [];
  for (const [key, child] of Object.entries(value)) {
    const prefix = `${' '.repeat(indentation)}${quote(key)}:`;
    if (child === null || typeof child !== 'object' || Array.isArray(child) || Object.keys(child).length === 0) {
      lines.push(`${prefix} ${JSON.stringify(child)}`);
    } else {
      lines.push(prefix, yamlMap(child, indentation + 2));
    }
  }
  return lines.join('\n');
}

function yamlMapEntry(key, value, indentation) {
  const prefix = `${' '.repeat(indentation)}${quote(key)}:`;
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0) {
    return `${prefix} ${JSON.stringify(value)}`;
  }
  return `${prefix}\n${yamlMap(value, indentation + 2)}`;
}

function publicPathFor(path) {
  const rootRoutes = new Map([
    ['/', '/'],
    ['/health', '/health'],
    ['/ready', '/ready'],
    ['/live', '/live'],
    ['/docs', '/docs'],
    ['/docs/specs', '/docs/specs'],
    ['/docs/specs/{file}', '/docs/specs/{file}'],
    ['/metrics', '/metrics'],
  ]);
  if (rootRoutes.has(path)) return rootRoutes.get(path);
  if (path === '/api/v1') return '/';
  if (path.startsWith('/api/v1/')) return path.slice('/api/v1'.length);
  if (path === '/api/cart' || path.startsWith('/api/cart/')) return path.slice('/api'.length);
  return undefined;
}

function defaultBackendPathFor(publicPath) {
  if (publicPath === '/' || ['/health', '/ready', '/live', '/docs', '/metrics'].includes(publicPath) ||
      publicPath === '/docs/specs' || publicPath.startsWith('/docs/specs/')) return publicPath;
  if (publicPath === '/cart' || publicPath.startsWith('/cart/')) return `/api${publicPath}`;
  return `/api/v1${publicPath}`;
}

function methodsInYamlBlock(block) {
  return block.flatMap((line) => {
    const parsed = parseYamlKey(line, 4);
    const method = String(parsed?.key ?? '').toLowerCase();
    return OPENAPI_METHODS.has(method) ? [method] : [];
  });
}

function methodsInJsonPathItem(pathItem) {
  return Object.keys(pathItem).filter((key) => OPENAPI_METHODS.has(key.toLowerCase())).map((key) => key.toLowerCase());
}

function allowedMethods(sourcePath, methods) {
  return methods.filter((method) => !BLOCKED_OPERATION_KEYS.has(`${method.toUpperCase()} ${sourcePath}`));
}

function filterBlockedYamlMethods(block, sourcePath) {
  const filtered = [block[0]];
  let includeCurrentSection = true;
  for (const line of block.slice(1)) {
    const parsed = parseYamlKey(line, 4);
    const key = parsed?.key.toLowerCase();
    if (key && OPENAPI_METHODS.has(key)) {
      includeCurrentSection = !BLOCKED_OPERATION_KEYS.has(`${key.toUpperCase()} ${sourcePath}`);
    } else if (parsed) {
      // Path-level fields (for example parameters) are not operations and remain in the artifact.
      includeCurrentSection = true;
    }
    if (includeCurrentSection) filtered.push(line);
  }
  return filtered;
}

function filterBlockedJsonMethods(pathItem, methods) {
  const allowed = new Set(methods);
  return Object.fromEntries(Object.entries(pathItem).filter(([key]) =>
    !OPENAPI_METHODS.has(key.toLowerCase()) || allowed.has(key.toLowerCase())));
}

function mapPathKeyLine(line, publicPath) {
  const colon = line.indexOf(':');
  if (colon < 0) throw new Error(`Clave de ruta YAML inesperada: ${line}`);
  return `  ${quote(publicPath)}:${line.slice(colon + 1)}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function errorResponse(description) {
  return {
    description,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['error'],
          properties: { error: { type: 'string' } },
        },
      },
    },
  };
}

function metricsErrorResponse(description) {
  return {
    description,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['code', 'message'],
          properties: { code: { type: 'string' }, message: { type: 'string' } },
        },
      },
    },
  };
}

function readinessOperation(operation, operationId, route, summary) {
  const result = clone(operation);
  result.operationId = operationId;
  result.summary = summary;
  result.description = 'Comprueba la disponibilidad de la API y su dependencia PostgreSQL.';
  result['x-backend-path'] = route;
  return result;
}

function operationalOperations(sources, renames) {
  const h3 = sources.find(({ id }) => id === 'h3');
  const sourceReadiness = h3?.document.paths['/health']?.get;
  if (!sourceReadiness) throw new Error('Falta GET /health en el contrato fuente H3');
  const readiness = rewriteJsonReferences(sourceReadiness, renames.get('h3'));
  const readinessResponse = readinessOperation(readiness, 'readinessRoot', '/', 'Comprobar disponibilidad en la ruta raíz');
  const readyResponse = readinessOperation(readiness, 'readinessReady', '/ready', 'Comprobar readiness del servicio');
  const simpleError = errorResponse('Error al servir la documentación o métricas.');
  const internalError = metricsErrorResponse('Token operativo ausente o inválido, o métricas no configuradas.');

  return [
    {
      sourcePath: '/',
      operation: readinessResponse,
      file: 'src/health/health.controller.ts',
    },
    {
      sourcePath: '/ready',
      operation: readyResponse,
      file: 'src/health/health.controller.ts',
    },
    {
      sourcePath: '/live',
      file: 'src/health/health.controller.ts',
      operation: {
        operationId: 'liveness',
        tags: ['System'],
        summary: 'Comprobar que el proceso está activo',
        'x-backend-path': '/live',
        responses: {
          '200': {
            description: 'Proceso activo',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status', 'service', 'timestamp'],
                  properties: {
                    status: { type: 'string', enum: ['UP'] },
                    service: { type: 'string' },
                    timestamp: { type: 'string', format: 'date-time' },
                  },
                },
              },
            },
          },
        },
      },
    },
    {
      sourcePath: '/docs',
      file: 'src/docs/docs.controller.ts',
      operation: {
        operationId: 'apiDocumentationPage',
        tags: ['Operational'],
        summary: 'Abrir la documentación interactiva de la API',
        'x-backend-path': '/docs',
        responses: {
          '200': {
            description: 'Página HTML de Swagger UI',
            content: { 'text/html': { schema: { type: 'string' } } },
          },
        },
      },
    },
    {
      sourcePath: '/docs/specs',
      file: 'src/docs/docs.controller.ts',
      operation: {
        operationId: 'listApiSpecifications',
        tags: ['Operational'],
        summary: 'Listar contratos OpenAPI disponibles',
        'x-backend-path': '/docs/specs',
        responses: {
          '200': {
            description: 'Contratos disponibles en el entorno',
            content: {
              'application/json': {
                schema: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['name', 'url'],
                    properties: { name: { type: 'string' }, url: { type: 'string' } },
                  },
                },
              },
            },
          },
        },
      },
    },
    {
      sourcePath: '/docs/specs/{file}',
      file: 'src/docs/docs.controller.ts',
      operation: {
        operationId: 'getApiSpecification',
        tags: ['Operational'],
        summary: 'Obtener un contrato OpenAPI disponible',
        'x-backend-path': '/docs/specs/{file}',
        parameters: [
          {
            name: 'file',
            in: 'path',
            required: true,
            schema: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*\\.(?:ya?ml|json)$' },
          },
        ],
        responses: {
          '200': {
            description: 'Contenido del contrato solicitado',
            content: {
              'application/json': { schema: { type: 'string' } },
              'application/yaml': { schema: { type: 'string' } },
            },
          },
          '404': simpleError,
        },
      },
    },
    {
      sourcePath: '/metrics',
      file: 'src/observability/metrics.controller.ts',
      operation: {
        operationId: 'getInternalMetrics',
        tags: ['Operational'],
        summary: 'Obtener métricas operativas internas',
        description: 'Endpoint interno. Requiere el token configurado por el operador; no publicar ni registrar su valor.',
        'x-backend-path': '/metrics',
        'x-internal': true,
        parameters: [
          {
            name: 'format',
            in: 'query',
            required: false,
            schema: { type: 'string' },
            description: 'Use prometheus para solicitar texto Prometheus; otros valores devuelven JSON.',
          },
        ],
        security: [{ metricsToken: [] }],
        responses: {
          '200': {
            description: 'Snapshot de métricas en JSON o formato Prometheus',
            content: {
              'application/json': { schema: { type: 'object', additionalProperties: true } },
              'text/plain': { schema: { type: 'string' } },
            },
          },
          '401': internalError,
          '503': internalError,
        },
      },
    },
  ];
}

export function buildOpenApiArtifact() {
  const sources = readSources();
  const renames = componentRenameMaps(sources);
  const operationSources = [];
  const sourcePathsOutsideV1 = [];
  const pathBlocks = [];
  const componentSections = new Map();
  const sourceSecurityErrors = [];
  const emittedOperations = new Set();

  function appendPath(source, sourcePath, methods, block, metadata = {}) {
    if (source.id && !sourcePath.startsWith('/api/v1/')) {
      for (const method of methods) sourcePathsOutsideV1.push(`${method.toUpperCase()} ${sourcePath}`);
    }
    const publicPath = metadata.publicPath ?? publicPathFor(sourcePath);
    if (!publicPath) throw new Error(`Ruta fuente sin mapeo público: ${sourcePath}`);
    if (methods.length === 0) throw new Error(`${source.file} ${sourcePath} no contiene operaciones`);
    for (const method of methods) {
      const key = `${method.toUpperCase()} ${sourcePath}`;
      if (emittedOperations.has(key)) throw new Error(`Operacion duplicada en fuentes: ${key}`);
      emittedOperations.add(key);
      operationSources.push({
        method: method.toUpperCase(),
        sourcePath,
        publicPath,
        file: source.file,
        kind: metadata.kind ?? 'contract',
        ...(metadata.sourceOperations?.[method] ? { sourceOperation: metadata.sourceOperations[method] } : {}),
      });
    }
    pathBlocks.push(block);
  }

  for (const source of sources) {
    const sourceRenames = renames.get(source.id);
    if (source.format === 'yaml') {
      const securityErrors = getTopLevelSection(source.document.lines, 'x-security-errors');
      if (securityErrors) {
        sourceSecurityErrors.push(`  ${quote(`docs/contratos/${source.file}`)}:\n${securityErrors.slice(1).map((line) => `  ${line}`).join('\n')}`);
      }
      const inheritedSecurity = globalSecurityForYaml(source);
      for (const entry of source.document.pathEntries) {
        const allMethods = methodsInYamlBlock(entry.lines);
        const methods = allowedMethods(entry.key, allMethods);
        if (methods.length === 0) continue;
        let block = filterBlockedYamlMethods(entry.lines, entry.key);
        const sourcePath = entry.key;
        const publicPath = publicPathFor(sourcePath);
        if (!publicPath) {
          throw new Error(`Ruta fuente sin mapeo público: ${sourcePath}`);
        }
        block[0] = mapPathKeyLine(block[0], publicPath);
        block = addInheritedYamlSecurity(block, inheritedSecurity);
        block = rewriteYamlReferences(block.join('\n'), sourceRenames).split('\n');
        appendPath(source, sourcePath, methods, block);
      }

      for (const section of source.document.componentSections) {
        const existing = componentSections.get(section.name) ?? [];
        for (const entry of section.entries) {
          const newName = sourceRenames.get(`${section.name}/${entry.key}`) ?? entry.key;
          let block = [...entry.lines];
          const keyLine = block[0];
          const parsed = parseYamlKey(keyLine, 4);
          block[0] = `${' '.repeat(4)}${newName}:${keyLine.slice(4 + parsed.colon + 1)}`;
          block = rewriteYamlReferences(block.join('\n'), sourceRenames).split('\n');
          existing.push(block.join('\n'));
        }
        componentSections.set(section.name, existing);
      }
      continue;
    }

    if (source.document['x-security-errors'] !== undefined) {
      sourceSecurityErrors.push(yamlMapEntry(`docs/contratos/${source.file}`, source.document['x-security-errors'], 2));
    }

    for (const [sourcePath, originalPathItem] of Object.entries(source.document.paths)) {
      const methods = allowedMethods(sourcePath, methodsInJsonPathItem(originalPathItem));
      if (methods.length === 0) continue;
      const publicPath = publicPathFor(sourcePath);
      if (!publicPath) {
        throw new Error(`Ruta fuente sin mapeo público: ${sourcePath}`);
      }
      const pathItem = rewriteJsonReferences(clone(filterBlockedJsonMethods(originalPathItem, methods)), sourceRenames);
      if (source.document.security !== undefined && source.document.security.length > 0) {
        for (const method of methods) {
          if (pathItem[method].security === undefined) pathItem[method].security = source.document.security;
        }
      }
      if (sourcePath !== defaultBackendPathFor(publicPath)) {
        for (const method of methods) pathItem[method]['x-backend-path'] = sourcePath;
      }
      const block = yamlMapEntry(publicPath, pathItem, 2).split('\n');
      appendPath(source, sourcePath, methods, block);
    }

    for (const [sectionName, entries] of Object.entries(source.document.components ?? {})) {
      const existing = componentSections.get(sectionName) ?? [];
      for (const [originalName, originalValue] of Object.entries(entries)) {
        const newName = sourceRenames.get(`${sectionName}/${originalName}`) ?? originalName;
        const value = rewriteJsonReferences(originalValue, sourceRenames);
        existing.push(yamlMapEntry(newName, value, 4));
      }
      componentSections.set(sectionName, existing);
    }
  }

  const h3 = sources.find(({ id }) => id === 'h3');
  const aliasPaths = new Map();
  for (const alias of CART_ROUTE_ALIASES) {
    const separator = alias.sourceOperation.indexOf(' ');
    const method = alias.sourceOperation.slice(0, separator).toLowerCase();
    const canonicalPath = alias.sourceOperation.slice(separator + 1);
    const originalOperation = h3?.document.paths[canonicalPath]?.[method];
    if (!originalOperation) throw new Error(`Falta la operacion fuente del alias: ${alias.sourceOperation}`);
    const operation = rewriteJsonReferences(clone(originalOperation), renames.get('h3'));
    const aliasName = alias.publicPath
      .replace(/^\/v1\/?/, '')
      .replace(/[{}]/g, '')
      .split('/')
      .filter(Boolean)
      .map((part) => `${part[0].toUpperCase()}${part.slice(1)}`)
      .join('') || 'Root';
    operation.operationId = `${operation.operationId ?? method}Deprecated${aliasName}`;
    operation.deprecated = true;
    operation['x-backend-path'] = alias.sourcePath;
    operation.description = [
      operation.description,
      `Alias heredado obsoleto; ruta real del backend: ${alias.sourcePath}.`,
    ].filter(Boolean).join('\n\n');
    const entry = aliasPaths.get(alias.publicPath) ?? {
      sourcePath: alias.sourcePath,
      pathItem: {},
      sourceOperations: {},
    };
    if (entry.sourcePath !== alias.sourcePath || entry.pathItem[method]) {
      throw new Error(`Alias duplicado o inconsistente: ${method.toUpperCase()} ${alias.publicPath}`);
    }
    entry.pathItem[method] = operation;
    entry.sourceOperations[method] = alias.sourceOperation;
    aliasPaths.set(alias.publicPath, entry);
  }
  for (const [publicPath, alias] of aliasPaths) {
    const methods = Object.keys(alias.pathItem);
    const block = yamlMapEntry(publicPath, alias.pathItem, 2).split('\n');
    appendPath(
      { file: 'src/cart/cart.controller.ts' },
      alias.sourcePath,
      methods,
      block,
      { kind: 'alias', publicPath, sourceOperations: alias.sourceOperations },
    );
  }

  for (const route of operationalOperations(sources, renames)) {
    const publicPath = publicPathFor(route.sourcePath);
    if (!publicPath) throw new Error(`Ruta operativa sin mapeo público: ${route.sourcePath}`);
    const block = yamlMapEntry(publicPath, { get: route.operation }, 2).split('\n');
    appendPath(
      { file: route.file },
      route.sourcePath,
      ['get'],
      block,
      { kind: 'operational', publicPath },
    );
  }

  const securitySchemes = componentSections.get('securitySchemes') ?? [];
  if (securitySchemes.some((entry) => parseYamlKey(entry.split('\n')[0], 4)?.key === 'metricsToken')) {
    throw new Error('El esquema securitySchemes/metricsToken ya está definido por una fuente');
  }
  securitySchemes.push(yamlMapEntry('metricsToken', {
    type: 'apiKey',
    in: 'header',
    name: 'x-metrics-token',
    description: 'Token operativo configurado en METRICS_API_KEY; el valor es secreto y no se documenta.',
  }, 4));
  componentSections.set('securitySchemes', securitySchemes);

  const contractedOperations = operationSources.filter(({ kind, sourcePath }) =>
    kind === 'contract' && sourcePath.startsWith('/api/v1/'));
  const aliasOperations = operationSources.filter(({ kind }) => kind === 'alias');
  const generatedOperationalOperations = operationSources.filter(({ kind }) => kind === 'operational');
  if (contractedOperations.length !== 45) {
    throw new Error(`Se esperaban 45 operaciones de negocio bajo /api/v1 y se encontraron ${contractedOperations.length}`);
  }
  if (aliasOperations.length !== 18) {
    throw new Error(`Se esperaban 18 operaciones alias del carrito y se encontraron ${aliasOperations.length}`);
  }
  if (operationSources.length !== 71 || generatedOperationalOperations.length !== 7) {
    throw new Error(`Se esperaban 71 operaciones totales (45 negocio, 18 aliases, 8 operativas); se encontraron ${operationSources.length}`);
  }
  const contractedOperationKeys = new Set(contractedOperations.map(({ method, sourcePath }) => `${method} ${sourcePath}`));
  for (const { sourceOperation } of CONTRACTED_CART_ROUTES) {
    if (!contractedOperationKeys.has(sourceOperation)) {
      throw new Error(`Falta una ruta de carrito contratada en las fuentes: ${sourceOperation}`);
    }
  }
  if (sourcePathsOutsideV1.length !== 1 || sourcePathsOutsideV1[0] !== 'GET /health') {
    throw new Error(`Cambió la superficie fuera de /api/v1: ${JSON.stringify(sourcePathsOutsideV1)}`);
  }

  const outputPaths = new Set();
  const pathsText = pathBlocks.map((block) => {
    const firstLine = block[0];
    const parsed = parseYamlKey(firstLine, 2);
    if (!parsed || !parsed.key.startsWith('/') || parsed.key === '/v1' || parsed.key.startsWith('/v1/')) {
      throw new Error(`Path inválido o duplicado con el sufijo APIM: ${firstLine}`);
    }
    if (outputPaths.has(parsed.key)) throw new Error(`Ruta duplicada al consolidar: ${parsed.key}`);
    outputPaths.add(parsed.key);
    return block.join('\n');
  }).join('\n');

  const componentText = [...componentSections.entries()].map(([section, entries]) => {
    if (entries.length === 0) return undefined;
    return `  ${section}:\n${entries.map((entry) => {
      if (/^\s{4}/.test(entry)) return entry;
      throw new Error(`Componente con sangría inesperada en ${section}`);
    }).join('\n')}`;
  }).filter(Boolean).join('\n');

  const blockedText = BLOCKED_ROUTES.length > 0
    ? BLOCKED_ROUTES.map(({ operation }) => `  - ${quote(operation)}`).join('\n')
    : '  []';
  const sourceText = SOURCE_CONTRACTS.map(({ file }) => `  - ${quote(`docs/contratos/${file}`)}`).join('\n');
  const inventorySources = [
    ...SOURCE_CONTRACTS.map(({ file }) => `docs/contratos/${file}`),
    'src/cart/cart.controller.ts',
    'src/docs/docs.controller.ts',
    'src/health/health.controller.ts',
    'src/orders/orders.controller.ts',
    'src/orders/reorder.service.ts',
    'src/observability/metrics.controller.ts',
  ].map((source) => `  - ${quote(source)}`).join('\n');
  const allOperations = operationSources;
  const operationalOperationCount = allOperations.length - contractedOperations.length - aliasOperations.length;
  const output = [
    'openapi: 3.0.3',
    'info:',
    '  title: "Marketplace BFF - complete APIM route contract"',
    '  version: "2.0.0"',
    '  description: >-',
    '    Complete inventory of 71 backend method/path combinations: 45 business operations,',
    '    18 deprecated cart aliases, and 8 operational routes. Paths are relative to the',
    '    configured APIM API URL suffix v1; x-backend-path documents exceptional routing.',
    '    Import into the existing API only with the companion routing policy candidate.',
    'servers:',
    '  - url: "https://g1-marketplace-backend.onrender.com"',
    '    description: "Confirmed backend origin; the APIM policy rewrites operation paths."',
    'x-apim-api-id: "marketplace-api"',
    'x-apim-api-url-suffix: "v1"',
    'x-artifact-scope: "complete-backend-route-inventory"',
    'x-operation-inventory:',
    `  business: ${contractedOperations.length}`,
    `  deprecated-cart-aliases: ${aliasOperations.length}`,
    `  operational: ${operationalOperationCount}`,
    'x-source-contracts:',
    sourceText,
    'x-route-inventory-sources:',
    inventorySources,
    'x-excluded-source-routes:',
    '  []',
    'x-blocked-uncontracted-bff-routes:',
    blockedText,
    ...(sourceSecurityErrors.length > 0
      ? ['x-source-security-errors:', sourceSecurityErrors.join('\n')]
      : []),
    'paths:',
    pathsText,
    'components:',
    componentText,
    '',
  ].join('\n');

  return {
    output,
    operationSources,
    contractedOperations,
    allOperations,
    sourcePathsOutsideV1,
    componentSections,
    renames,
    outputFile: OUTPUT_FILE,
  };
}

export function expectedOperationKeys(result) {
  return result.allOperations.map(({ method, publicPath }) => `${method} ${publicPath}`).sort();
}

export function outputPathOperations(text) {
  const lines = text.split(/\r?\n/);
  const paths = getTopLevelSection(lines, 'paths');
  if (!paths) throw new Error('El OpenAPI consolidado no tiene una sección paths');
  const operations = [];
  const pathEntries = getMapEntries(paths, 2);
  for (const entry of pathEntries) {
    const methods = methodsInYamlBlock(entry.lines);
    if (methods.length === 0) throw new Error(`Path Item sin operaciones: ${entry.key}`);
    for (const method of methods) operations.push(`${method.toUpperCase()} ${entry.key}`);
  }
  return { paths: pathEntries.map(({ key }) => key), operations: operations.sort(), pathEntries };
}

export function outputComponentInventory(text) {
  const lines = text.split(/\r?\n/);
  const components = getTopLevelSection(lines, 'components');
  if (!components) throw new Error('El OpenAPI consolidado no tiene una sección components');
  const inventory = new Map();
  for (const section of getMapEntries(components, 2)) {
    inventory.set(section.key, new Set(getMapEntries(section.lines, 4).map(({ key }) => key)));
  }
  return inventory;
}

export function findComponentReferences(text) {
  const references = [];
  const pattern = /(?:"\$ref"|\$ref)\s*:\s*(?:"([^"]+)"|'([^']+)'|([^\s,}\]]+))/g;
  for (const match of text.matchAll(pattern)) {
    references.push(match[1] ?? match[2] ?? match[3]);
  }
  return references;
}

export function outputOperationBlock(entry, method) {
  const indices = [];
  for (let index = 1; index < entry.lines.length; index += 1) {
    const parsed = parseYamlKey(entry.lines[index], 4);
    if (parsed && OPENAPI_METHODS.has(String(parsed.key).toLowerCase())) indices.push(index);
  }
  for (let position = 0; position < indices.length; position += 1) {
    const start = indices[position];
    const end = indices[position + 1] ?? entry.lines.length;
    const parsed = parseYamlKey(entry.lines[start], 4);
    if (String(parsed?.key).toLowerCase() === method.toLowerCase()) {
      return entry.lines.slice(start, end);
    }
  }
  return undefined;
}

export function outputFilePath() {
  return OUTPUT_FILE;
}
