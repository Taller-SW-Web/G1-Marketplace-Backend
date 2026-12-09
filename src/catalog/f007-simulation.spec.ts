import { createHash } from 'node:crypto';
import request from 'supertest';
import {
  createF007Simulation,
  F007SimulationLogWriter,
  F007_SIMULATION_FEATURED_PRODUCT_ID,
  readF007SimulationOptions,
} from './f007-simulation';

const bearerToken = 'a'.repeat(64);
const runId = '49f00700-0000-4000-8000-000000000049';
const query = `SIMULADO-F007-${runId}`;
const path = `/api/v1/catalog/products?q=${encodeURIComponent(query)}&page=0&pageSize=2`;
const requestIds = [
  '49f00700-0000-4000-8000-000000000101',
  '49f00700-0000-4000-8000-000000000102',
  '49f00700-0000-4000-8000-000000000103',
];
const homeRequestIds = [
  '49f00700-0000-4000-8000-000000000201',
  '49f00700-0000-4000-8000-000000000202',
  '49f00700-0000-4000-8000-000000000203',
];
const filterRequestIds = [
  '49f00700-0000-4000-8000-000000000301',
  '49f00700-0000-4000-8000-000000000302',
  '49f00700-0000-4000-8000-000000000303',
];
const invalidFilterRequestId = '49f00700-0000-4000-8000-000000000304';
const filterQuery = new URLSearchParams({
  categoryIds: 'qa-simulado', brandIds: 'qa-marca', minPrice: '0', maxPrice: '100',
  sort: 'NAME_ASC', page: '0', pageSize: '2',
}).toString();
const filterPath = `/api/v1/catalog/products?${filterQuery}`;
const filterQueryHash = createHash('sha256').update(
  new URLSearchParams([...new URLSearchParams(filterQuery).entries()].sort(([left], [right]) => left.localeCompare(right))).toString(),
).digest('hex');
const fixtureFilterQueryHash = createHash('sha256').update(
  new URLSearchParams([
    ['canal', 'MARKETPLACE'], ['pagina', '1'], ['tamanio', '2'], ['categoriaId', 'qa-simulado'],
    ['marcaId', 'qa-marca'], ['precioMin', '0'], ['precioMax', '100'], ['orden', 'NOMBRE_ASC'],
  ].sort(([left], [right]) => left.localeCompare(right))).toString(),
).digest('hex');

describe('F007 isolated QA simulation service', () => {
  let runtime: Awaited<ReturnType<typeof createF007Simulation>>;
  let logs: string[];
  const writeLog: F007SimulationLogWriter = line => logs.push(line);

  beforeAll(async () => {
    logs = [];
    runtime = await createF007Simulation({ bearerToken, runId }, writeLog);
  });

  afterAll(async () => {
    await runtime?.close();
  });

  it('fails closed unless the dedicated isolated service is explicitly enabled', () => {
    expect(() => readF007SimulationOptions({})).toThrow('QA_SIMULATION_ENABLED=true');
    expect(() => readF007SimulationOptions({
      QA_SIMULATION_ENABLED: 'true', QA_SIMULATION_BEARER_TOKEN: 'short',
      QA_SIMULATION_RUN_ID: runId,
    })).toThrow('generated base64url token');
    expect(() => readF007SimulationOptions({
      QA_SIMULATION_ENABLED: 'true', QA_SIMULATION_BEARER_TOKEN: bearerToken,
      QA_SIMULATION_RUN_ID: 'not-a-uuid',
    })).toThrow('must be a UUID');
    expect(() => readF007SimulationOptions({
      QA_SIMULATION_ENABLED: 'true', QA_SIMULATION_BEARER_TOKEN: bearerToken,
      QA_SIMULATION_RUN_ID: runId, QA_SIMULATION_BIND_HOST: '0.0.0.0', PORT: '4100',
    })).not.toThrow();
    expect(() => readF007SimulationOptions({
      QA_SIMULATION_ENABLED: 'true', QA_SIMULATION_BEARER_TOKEN: bearerToken,
      QA_SIMULATION_RUN_ID: runId, QA_SIMULATION_BIND_HOST: '192.0.2.15', PORT: '4100',
    })).toThrow('must be 127.0.0.1 or 0.0.0.0');
  });

  it('rejects unauthenticated and out-of-contract requests before calling the fixture', async () => {
    const server = runtime.app.getHttpServer();
    const denied = await request(server).get(path).expect(401);
    expect(denied.body).toEqual({ error: { code: 'QA_SIMULATION_AUTH_REQUIRED' } });

    const wrongQuery = await request(server)
      .get(`/api/v1/catalog/products?q=private-search&page=0&pageSize=2`)
      .set('Authorization', `Bearer ${bearerToken}`)
      .set('X-QA-Run-ID', runId)
      .set('X-QA-Scenario', 'search')
      .expect(404);
    expect(wrongQuery.body).toEqual({ error: { code: 'NOT_FOUND' } });
    await request(server).get(path)
      .set('Authorization', `Bearer ${bearerToken}`)
      .set('X-QA-Run-ID', '49f00700-0000-4000-8000-000000009999')
      .set('X-QA-Scenario', 'search')
      .expect(404);
    await request(server).get('/api/v1/catalog/products?categoryIds=other&brandIds=qa-marca&minPrice=0&maxPrice=100&sort=NAME_ASC&page=0&pageSize=2')
      .set('Authorization', `Bearer ${bearerToken}`)
      .set('X-QA-Run-ID', runId)
      .set('X-QA-Scenario', 'filters')
      .expect(404);
    expect(logs.some(line => line.includes('private-search'))).toBe(false);
    expect(logs.some(line => line.includes(bearerToken))).toBe(false);
  });

  it('runs the real CatalogModule/provider through loopback 503 → timeout → 200 with correlated sanitized logs', async () => {
    const server = runtime.app.getHttpServer();

    const unavailable = await request(server).get(path)
      .set('Authorization', `Bearer ${bearerToken}`)
      .set('X-QA-Run-ID', runId)
      .set('X-QA-Scenario', 'search')
      .set('X-Request-Id', requestIds[0])
      .expect(503);
    expect(unavailable.headers['x-catalog-source']).toBe('REAL');
    expect(unavailable.headers['x-qa-simulation']).toBe('SIMULADA; NO-G6');
    expect(unavailable.body).toMatchObject({ code: 'CATALOG_UNAVAILABLE', requestId: requestIds[0] });
    expect(unavailable.body.detail).toBeUndefined();

    const timedOut = await request(server).get(path)
      .set('Authorization', `Bearer ${bearerToken}`)
      .set('X-QA-Run-ID', runId)
      .set('X-QA-Scenario', 'search')
      .set('X-Request-Id', requestIds[1])
      .expect(503);
    expect(timedOut.headers['x-catalog-source']).toBe('REAL');
    expect(timedOut.headers['x-qa-simulation']).toBe('SIMULADA; NO-G6');
    expect(timedOut.body).toMatchObject({ code: 'CATALOG_TIMEOUT', requestId: requestIds[1] });

    const recovered = await request(server).get(path)
      .set('Authorization', `Bearer ${bearerToken}`)
      .set('X-QA-Run-ID', runId)
      .set('X-QA-Scenario', 'search')
      .set('X-Request-Id', requestIds[2])
      .expect(200);
    expect(recovered.headers['x-catalog-source']).toBe('REAL');
    expect(recovered.headers['x-qa-simulation']).toBe('SIMULADA; NO-G6');
    expect(recovered.headers['x-request-id']).toBe(requestIds[2]);
    expect(recovered.body.data).toEqual([{
      productId: 'f007-simulated-product', slug: 'producto-qa-simulado',
      name: 'Producto QA simulado', categoryId: 'qa-simulado', brandId: 'qa-marca', image: null,
    }]);
    expect(recovered.body.page).toEqual({ number: 0, size: 2, totalElements: 1, totalPages: 1 });

    const parsedLogs = logs.map(line => JSON.parse(line) as Record<string, unknown>);
    const fixtureAttempts = parsedLogs.filter(event => event.event === 'qa_f007_fixture_attempt' && event.scenario === 'search');
    expect(fixtureAttempts.map(event => event.mode)).toEqual([
      'upstream_503', 'delayed_200_timeout', 'recovery_200',
    ]);
    expect(fixtureAttempts.map(event => event.correlationId)).toEqual(requestIds);
    expect(fixtureAttempts.map(event => event.queryHash)).toEqual([
      createHash('sha256').update(query).digest('hex'),
      createHash('sha256').update(query).digest('hex'),
      createHash('sha256').update(query).digest('hex'),
    ]);

    const catalogErrors = parsedLogs.filter(event => event.event === 'catalog_error');
    expect(catalogErrors).toEqual(expect.arrayContaining([
      expect.objectContaining({ requestId: requestIds[0], code: 'CATALOG_UNAVAILABLE', status: 503,
        queryHash: createHash('sha256').update(query).digest('hex'), simulation: 'SIMULADA', noG6: true,
        runId, scenario: 'search' }),
      expect.objectContaining({ requestId: requestIds[1], code: 'CATALOG_TIMEOUT', status: 503,
        queryHash: createHash('sha256').update(query).digest('hex'), simulation: 'SIMULADA', noG6: true,
        runId, scenario: 'search' }),
    ]));
    const catalogRead = parsedLogs.find(event => event.event === 'catalog_read');
    expect(catalogRead).toMatchObject({ requestId: requestIds[2], status: 200,
      queryHash: createHash('sha256').update(query).digest('hex'), simulation: 'SIMULADA', noG6: true,
      runId, scenario: 'search' });
    const accessLogs = parsedLogs.filter(event => event.event === 'http_access');
    expect(accessLogs).toEqual(expect.arrayContaining([
      expect.objectContaining({ requestId: requestIds[0], status: 503, simulation: 'SIMULADA', noG6: true, runId, scenario: 'search' }),
      expect.objectContaining({ requestId: requestIds[1], status: 503, simulation: 'SIMULADA', noG6: true, runId, scenario: 'search' }),
      expect.objectContaining({ requestId: requestIds[2], status: 200, simulation: 'SIMULADA', noG6: true, runId, scenario: 'search' }),
    ]));

    const timeoutAbort = parsedLogs.find(event => event.event === 'qa_f007_fixture_client_abort');
    expect(timeoutAbort).toMatchObject({
      simulation: 'SIMULADA', noG6: true, attempt: 2, correlationId: requestIds[1], scenario: 'search', runId,
      queryHash: createHash('sha256').update(query).digest('hex'), aborted: true,
    });

    const completeLog = JSON.stringify(parsedLogs);
    expect(completeLog).not.toContain(query);
    expect(completeLog).not.toContain(bearerToken);
    expect(completeLog).not.toContain('SIMULATED_PROVIDER_UNAVAILABLE');
  });

  it('runs an independent Home 503 → timeout → 200 sequence keyed by run ID and scenario without query hash', async () => {
    const server = runtime.app.getHttpServer();
    const getHome = (requestId: string) => request(server).get('/api/v1/catalog/home')
      .set('Authorization', `Bearer ${bearerToken}`)
      .set('X-QA-Run-ID', runId)
      .set('X-QA-Scenario', 'home')
      .set('X-Request-Id', requestId);

    const unavailable = await getHome(homeRequestIds[0]).expect(503);
    expect(unavailable.headers['x-catalog-source']).toBe('REAL');
    expect(unavailable.headers['x-qa-simulation']).toBe('SIMULADA; NO-G6');
    expect(unavailable.body).toMatchObject({ code: 'CATALOG_UNAVAILABLE', requestId: homeRequestIds[0] });

    const timedOut = await getHome(homeRequestIds[1]).expect(503);
    expect(timedOut.headers['x-catalog-source']).toBe('REAL');
    expect(timedOut.body).toMatchObject({ code: 'CATALOG_TIMEOUT', requestId: homeRequestIds[1] });

    const recovered = await getHome(homeRequestIds[2]).expect(200);
    expect(recovered.headers['x-catalog-source']).toBe('REAL');
    expect(recovered.headers['x-qa-simulation']).toBe('SIMULADA; NO-G6');
    expect(recovered.body).toEqual({
      categories: [{ categoryId: 'qa-simulado', name: 'Categoría QA simulada' }],
      featuredProducts: [{
        productId: F007_SIMULATION_FEATURED_PRODUCT_ID,
        slug: 'producto-destacado-qa-simulado',
        name: 'Producto destacado QA simulado',
        categoryId: 'qa-simulado',
        brandId: 'qa-marca',
        image: null,
      }],
    });

    const parsedLogs = logs.map(line => JSON.parse(line) as Record<string, unknown>);
    const fixtureAttempts = parsedLogs.filter(event => event.event === 'qa_f007_fixture_attempt' && event.scenario === 'home');
    expect(fixtureAttempts.map(event => event.mode)).toEqual([
      'upstream_503', 'delayed_200_timeout', 'recovery_200',
    ]);
    expect(fixtureAttempts.map(event => event.correlationId)).toEqual(homeRequestIds);
    expect(fixtureAttempts.every(event => !Object.prototype.hasOwnProperty.call(event, 'queryHash'))).toBe(true);
    expect(fixtureAttempts.every(event => event.upstreamOperation === 'categories')).toBe(true);

    const featuredProductEvents = parsedLogs.filter(event => event.event === 'qa_f007_fixture_featured_product');
    expect(featuredProductEvents).toHaveLength(3);
    expect(featuredProductEvents).toEqual(expect.arrayContaining(homeRequestIds.map(correlationId =>
      expect.objectContaining({
        simulation: 'SIMULADA', noG6: true, runId, scenario: 'home', upstreamOperation: 'featured_product',
        correlationId, productId: F007_SIMULATION_FEATURED_PRODUCT_ID, status: 200,
      }),
    )));

    const homeErrors = parsedLogs.filter(event => event.event === 'catalog_error' && event.scenario === 'home');
    expect(homeErrors).toEqual(expect.arrayContaining([
      expect.objectContaining({ requestId: homeRequestIds[0], runId, scenario: 'home',
        code: 'CATALOG_UNAVAILABLE', simulation: 'SIMULADA', noG6: true }),
      expect.objectContaining({ requestId: homeRequestIds[1], runId, scenario: 'home',
        code: 'CATALOG_TIMEOUT', simulation: 'SIMULADA', noG6: true }),
    ]));
    expect(homeErrors.every(event => !Object.prototype.hasOwnProperty.call(event, 'queryHash'))).toBe(true);
    const homeRead = parsedLogs.find(event => event.event === 'catalog_read' && event.scenario === 'home');
    expect(homeRead).toMatchObject({ requestId: homeRequestIds[2], runId, scenario: 'home',
      simulation: 'SIMULADA', noG6: true, status: 200 });
    expect(Object.prototype.hasOwnProperty.call(homeRead, 'queryHash')).toBe(false);
  });

  it('runs F008 price/category/brand filters through loopback 503 → timeout → 200 and keeps invalid-range validation upstream-free', async () => {
    const server = runtime.app.getHttpServer();
    const getFilters = (requestId: string) => request(server).get(filterPath)
      .set('Authorization', `Bearer ${bearerToken}`)
      .set('X-QA-Run-ID', runId)
      .set('X-QA-Scenario', 'filters')
      .set('X-Request-Id', requestId);

    const unavailable = await getFilters(filterRequestIds[0]).expect(503);
    expect(unavailable.headers['x-catalog-source']).toBe('REAL');
    expect(unavailable.headers['x-qa-simulation']).toBe('SIMULADA; NO-G6');
    expect(unavailable.body).toMatchObject({ code: 'CATALOG_UNAVAILABLE', requestId: filterRequestIds[0] });
    expect(unavailable.body.detail).toBeUndefined();

    const timedOut = await getFilters(filterRequestIds[1]).expect(503);
    expect(timedOut.headers['x-catalog-source']).toBe('REAL');
    expect(timedOut.headers['x-qa-simulation']).toBe('SIMULADA; NO-G6');
    expect(timedOut.body).toMatchObject({ code: 'CATALOG_TIMEOUT', requestId: filterRequestIds[1] });

    const recovered = await getFilters(filterRequestIds[2]).expect(200);
    expect(recovered.headers['x-catalog-source']).toBe('REAL');
    expect(recovered.headers['x-qa-simulation']).toBe('SIMULADA; NO-G6');
    expect(recovered.headers['x-request-id']).toBe(filterRequestIds[2]);
    expect(recovered.body.data).toEqual([{
      productId: 'f007-simulated-product', slug: 'producto-qa-simulado',
      name: 'Producto QA simulado', categoryId: 'qa-simulado', brandId: 'qa-marca', image: null,
    }]);
    expect(recovered.body.page).toEqual({ number: 0, size: 2, totalElements: 1, totalPages: 1 });

    const invalid = await request(server).get('/api/v1/catalog/products?minPrice=20&maxPrice=10')
      .set('Authorization', `Bearer ${bearerToken}`)
      .set('X-QA-Run-ID', runId)
      .set('X-QA-Scenario', 'filters')
      .set('X-Request-Id', invalidFilterRequestId)
      .expect(400);
    expect(invalid.headers['x-catalog-source']).toBe('REAL');
    expect(invalid.headers['x-qa-simulation']).toBe('SIMULADA; NO-G6');
    expect(invalid.body).toMatchObject({ code: 'INVALID_PRICE_RANGE', requestId: invalidFilterRequestId });

    const parsedLogs = logs.map(line => JSON.parse(line) as Record<string, unknown>);
    const fixtureAttempts = parsedLogs.filter(event => event.event === 'qa_f007_fixture_attempt' && event.scenario === 'filters');
    expect(fixtureAttempts.map(event => event.mode)).toEqual([
      'upstream_503', 'delayed_200_timeout', 'recovery_200',
    ]);
    expect(fixtureAttempts.map(event => event.correlationId)).toEqual(filterRequestIds);
    expect(fixtureAttempts.map(event => event.queryHash)).toEqual([fixtureFilterQueryHash, fixtureFilterQueryHash, fixtureFilterQueryHash]);
    expect(fixtureAttempts.every(event => event.upstreamOperation === 'product_search')).toBe(true);

    const filterErrors = parsedLogs.filter(event => event.event === 'catalog_error' && event.scenario === 'filters');
    expect(filterErrors).toEqual(expect.arrayContaining([
      expect.objectContaining({ requestId: filterRequestIds[0], code: 'CATALOG_UNAVAILABLE', status: 503,
        queryHash: filterQueryHash, simulation: 'SIMULADA', noG6: true, runId, scenario: 'filters' }),
      expect.objectContaining({ requestId: filterRequestIds[1], code: 'CATALOG_TIMEOUT', status: 503,
        queryHash: filterQueryHash, simulation: 'SIMULADA', noG6: true, runId, scenario: 'filters' }),
      expect.objectContaining({ requestId: invalidFilterRequestId, code: 'INVALID_PRICE_RANGE', status: 400,
        simulation: 'SIMULADA', noG6: true, runId, scenario: 'filters' }),
    ]));
    expect(fixtureAttempts.some(event => event.correlationId === invalidFilterRequestId)).toBe(false);
    const filterRead = parsedLogs.find(event => event.event === 'catalog_read' && event.requestId === filterRequestIds[2]);
    expect(filterRead).toMatchObject({ requestId: filterRequestIds[2], status: 200, queryHash: filterQueryHash,
      simulation: 'SIMULADA', noG6: true, runId, scenario: 'filters' });

    const timeoutAbort = parsedLogs.find(event => event.event === 'qa_f007_fixture_client_abort' && event.scenario === 'filters');
    expect(timeoutAbort).toMatchObject({
      simulation: 'SIMULADA', noG6: true, attempt: 2, correlationId: filterRequestIds[1],
      scenario: 'filters', runId, queryHash: fixtureFilterQueryHash, aborted: true,
    });
    const completeLog = JSON.stringify(parsedLogs);
    expect(completeLog).not.toContain('qa-simulado');
    expect(completeLog).not.toContain('qa-marca');
    expect(completeLog).not.toContain(bearerToken);
  });
});
