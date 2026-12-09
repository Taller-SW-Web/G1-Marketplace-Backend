import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { DynamicModule, LoggerService } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { CatalogModule } from './catalog.module';
import { CONTRACT_SHA, CONTRACT_VERSION } from './provider';
import { createAccessLogMiddleware } from '../http/access-log.middleware';
import { requestIdMiddleware } from '../http/request-id.middleware';

export const F007_SIMULATION_TIMEOUT_MS = 500;
export const F007_SIMULATION_DELAY_MS = 2000;
const CATALOG_PRODUCTS_PATH = '/api/v1/catalog/products';
const CATALOG_HOME_PATH = '/api/v1/catalog/home';
const FIXTURE_PRODUCTS_PATH = '/api/v1/productos';
const FIXTURE_CATEGORIES_PATH = '/api/v1/categorias';
export const F007_SIMULATION_FEATURED_PRODUCT_ID = '49f00700-0000-4000-8000-000000000049';
const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REQUEST_ID_PATTERN = RUN_ID_PATTERN;
const CATALOG_QUERY_PREFIX = 'SIMULADO-F007-';
const SORT_QUERY_PREFIX = 'SIMULADO-F009-';
const SEARCH_PRODUCT = {
  product_id: 'f007-simulated-product',
  slug: 'producto-qa-simulado',
  name: 'Producto QA simulado',
  categoria_id: 'qa-simulado',
  marca_id: 'qa-marca',
  status: 'ACTIVO',
};
const SORT_PRODUCTS = [
  {
    product_id: 'f0090000-0000-4000-8000-000000000001',
    slug: 'producto-qa-sort-001',
    name: 'Producto QA sort homónimo',
    categoria_id: 'qa-simulado',
    marca_id: 'qa-marca',
    status: 'ACTIVO',
  },
  {
    product_id: 'f0090000-0000-4000-8000-000000000002',
    slug: 'producto-qa-sort-002',
    name: 'Producto QA sort homónimo',
    categoria_id: 'qa-simulado',
    marca_id: 'qa-marca',
    status: 'ACTIVO',
  },
];
const FEATURED_PRODUCT = {
  product_id: F007_SIMULATION_FEATURED_PRODUCT_ID,
  slug: 'producto-destacado-qa-simulado',
  name: 'Producto destacado QA simulado',
  categoria_id: 'qa-simulado',
  marca_id: 'qa-marca',
  status: 'ACTIVO',
};

export interface F007SimulationOptions {
  bearerToken: string;
  runId: string;
  bindHost?: '127.0.0.1' | '0.0.0.0';
  port?: number;
}

export interface F007SimulationRuntime {
  app: INestApplication;
  fixtureUrl: string;
  close(): Promise<void>;
}

export type F007SimulationLogWriter = (line: string) => void;

function queryHash(value: string): string {
  return createHash('sha256').update(value.trim().replace(/\s+/gu, ' ')).digest('hex');
}

function readStringEnvironment(name: string, env: NodeJS.ProcessEnv): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is required to start the isolated F007 QA service`);
  return value;
}

export function readF007SimulationOptions(env: NodeJS.ProcessEnv = process.env): F007SimulationOptions {
  if (env.QA_SIMULATION_ENABLED !== 'true') {
    throw new Error('Set QA_SIMULATION_ENABLED=true only on the isolated F007 QA service');
  }

  const bearerToken = readStringEnvironment('QA_SIMULATION_BEARER_TOKEN', env);
  if (!/^[A-Za-z0-9_-]{43,128}$/u.test(bearerToken)) {
    throw new Error('QA_SIMULATION_BEARER_TOKEN must be a generated base64url token of at least 32 bytes');
  }

  const runId = readStringEnvironment('QA_SIMULATION_RUN_ID', env);
  if (!RUN_ID_PATTERN.test(runId)) throw new Error('QA_SIMULATION_RUN_ID must be a UUID');

  const bindHost = env.QA_SIMULATION_BIND_HOST || '127.0.0.1';
  if (bindHost !== '127.0.0.1' && bindHost !== '0.0.0.0') {
    throw new Error('QA_SIMULATION_BIND_HOST must be 127.0.0.1 or 0.0.0.0');
  }

  const port = Number(env.PORT || '4100');
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535');
  return { bearerToken, runId: runId.toLowerCase(), bindHost, port };
}

function emitJson(writeLog: F007SimulationLogWriter, value: Record<string, unknown>, secrets: string[]): void {
  let line = JSON.stringify(value);
  for (const secret of secrets) {
    if (secret) line = line.replaceAll(secret, '[REDACTED]');
  }
  writeLog(line);
}

function createStructuredLogger(writeLog: F007SimulationLogWriter, secrets: string[]): LoggerService {
  const logStructuredEvent = (message: unknown) => {
    if (typeof message !== 'string') return;
    try {
      const event: unknown = JSON.parse(message);
      if (typeof event === 'object' && event !== null && 'event' in event && typeof event.event === 'string') {
        let line = JSON.stringify(event);
        for (const secret of secrets) {
          if (secret) line = line.replaceAll(secret, '[REDACTED]');
        }
        writeLog(line);
      }
    } catch {
      // Nest bootstrap and unstructured messages are omitted from this QA-only log stream.
    }
  };

  return {
    log: (message: unknown) => logStructuredEvent(message),
    error: (message: unknown) => logStructuredEvent(message),
    warn: (message: unknown) => logStructuredEvent(message),
    debug: (message: unknown) => logStructuredEvent(message),
    verbose: (message: unknown) => logStructuredEvent(message),
    fatal: (message: unknown) => logStructuredEvent(message),
  };
}

function responseJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(body));
}

function rejectRequest(response: ServerResponse, status: number, code: string): void {
  responseJson(response, status, { error: { code } });
}

function safeBearerMatches(header: string | undefined, token: string): boolean {
  const prefix = 'Bearer ';
  if (!header?.startsWith(prefix)) return false;
  const supplied = Buffer.from(header.slice(prefix.length));
  const expected = Buffer.from(token);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function createPublicAccessGuard(options: F007SimulationOptions) {
  return (request: IncomingMessage, response: ServerResponse, next: () => void): void => {
    if (!safeBearerMatches(request.headers.authorization, options.bearerToken)) {
      response.setHeader('WWW-Authenticate', 'Bearer');
      rejectRequest(response, 401, 'QA_SIMULATION_AUTH_REQUIRED');
      return;
    }

    let url: URL;
    try {
      if (typeof request.url !== 'string' || request.url.length > 512) {
        rejectRequest(response, 404, 'NOT_FOUND');
        return;
      }
      url = new URL(request.url, 'http://127.0.0.1');
    } catch {
      rejectRequest(response, 404, 'NOT_FOUND');
      return;
    }

    const params = url.searchParams;
    const runIdHeader = request.headers['x-qa-run-id'];
    const scenarioHeader = request.headers['x-qa-scenario'];
    if (typeof runIdHeader !== 'string' || runIdHeader !== options.runId ||
        (scenarioHeader !== 'home' && scenarioHeader !== 'search' && scenarioHeader !== 'sort')) {
      response.setHeader('Allow', 'GET');
      rejectRequest(response, request.method === 'GET' ? 404 : 405, 'NOT_FOUND');
      return;
    }
    const runId = runIdHeader;
    const scenario = scenarioHeader;
    const acceptedHome =
      request.method === 'GET' &&
      url.pathname === CATALOG_HOME_PATH &&
      params.size === 0 && scenario === 'home';
    const acceptedSearch =
      request.method === 'GET' &&
      url.pathname === CATALOG_PRODUCTS_PATH &&
      scenario === 'search' &&
      [...params.keys()].length === 3 &&
      params.getAll('q').length === 1 && params.get('q') === `${CATALOG_QUERY_PREFIX}${options.runId}` &&
      params.getAll('page').length === 1 && params.get('page') === '0' &&
      params.getAll('pageSize').length === 1 && params.get('pageSize') === '2';
    const acceptedSort =
      request.method === 'GET' &&
      url.pathname === CATALOG_PRODUCTS_PATH &&
      scenario === 'sort' &&
      [...params.keys()].length === 4 &&
      params.getAll('q').length === 1 && params.get('q') === `${SORT_QUERY_PREFIX}${options.runId}` &&
      params.getAll('page').length === 1 && params.get('page') === '0' &&
      params.getAll('pageSize').length === 1 && params.get('pageSize') === '2' &&
      params.getAll('sort').length === 1 && params.get('sort') === 'NAME_DESC';
    if (!acceptedHome && !acceptedSearch && !acceptedSort) {
      response.setHeader('Allow', 'GET');
      rejectRequest(response, request.method === 'GET' ? 404 : 405, 'NOT_FOUND');
      return;
    }

    const simulationRequest = request as IncomingMessage & {
      qaSimulation?: boolean;
      qaSimulationRunId?: string;
      qaSimulationScenario?: 'home' | 'search' | 'sort';
    };
    simulationRequest.qaSimulation = true;
    simulationRequest.qaSimulationRunId = runId;
    simulationRequest.qaSimulationScenario = scenario;
    response.setHeader('X-QA-Simulation', 'SIMULADA; NO-G6');
    next();
  };
}

function isUuid(value: string | string[] | undefined): value is string {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value);
}

function startLoopbackFixture(
  options: F007SimulationOptions,
  serviceToken: string,
  safeLog: (value: Record<string, unknown>) => void,
): Promise<{ server: Server; fixtureUrl: string; close(): Promise<void> }> {
  const attempts = new Map<string, number>();
  const timers = new Set<NodeJS.Timeout>();
  const server = createServer((request, response) => {
    if (request.socket.remoteAddress !== '127.0.0.1') {
      rejectRequest(response, 403, 'FIXTURE_LOOPBACK_ONLY');
      return;
    }

    if (typeof request.url !== 'string' || request.url.length > 512) {
      rejectRequest(response, 404, 'NOT_FOUND');
      return;
    }

    let url: URL;
    try { url = new URL(request.url, 'http://127.0.0.1'); }
    catch {
      rejectRequest(response, 404, 'NOT_FOUND');
      return;
    }

    const correlationId = request.headers['x-correlation-id'];
    const featuredDetailPath = `${FIXTURE_PRODUCTS_PATH}/${F007_SIMULATION_FEATURED_PRODUCT_ID}`;
    if (request.method === 'GET' && url.pathname === featuredDetailPath &&
        url.searchParams.size === 1 && url.searchParams.getAll('canal').length === 1 &&
        url.searchParams.get('canal') === 'MARKETPLACE' &&
        request.headers.authorization === `Bearer ${serviceToken}` && isUuid(correlationId)) {
      safeLog({
        event: 'qa_f007_fixture_featured_product', simulation: 'SIMULADA', noG6: true,
        runId: options.runId, scenario: 'home', upstreamOperation: 'featured_product', correlationId,
        productId: F007_SIMULATION_FEATURED_PRODUCT_ID, status: 200,
      });
      responseJson(response, 200, FEATURED_PRODUCT);
      return;
    }

    const fixtureQuery = url.searchParams.get('q');
    const scenario = url.pathname === FIXTURE_PRODUCTS_PATH && fixtureQuery === `${SORT_QUERY_PREFIX}${options.runId}` ? 'sort' :
      url.pathname === FIXTURE_PRODUCTS_PATH ? 'search' :
      url.pathname === FIXTURE_CATEGORIES_PATH ? 'home' : undefined;
    const exactFixtureQuery = scenario === 'sort'
      ? `${SORT_QUERY_PREFIX}${options.runId}`
      : `${CATALOG_QUERY_PREFIX}${options.runId}`;
    if (!scenario || !isUuid(correlationId)) {
      safeLog({
        event: 'qa_f007_fixture_rejected', simulation: 'SIMULADA', noG6: true,
        runId: options.runId, reason: 'request_outside_fixture_contract', status: 403,
      });
      rejectRequest(response, 403, 'FIXTURE_CONTRACT_REJECTED');
      return;
    }
    const acceptedCommon =
      request.method === 'GET' &&
      request.headers.authorization === `Bearer ${serviceToken}`;
    const acceptedSearch = scenario === 'search' && [...url.searchParams.keys()].length === 4 &&
      url.searchParams.getAll('canal').length === 1 && url.searchParams.get('canal') === 'MARKETPLACE' &&
      url.searchParams.getAll('pagina').length === 1 && url.searchParams.get('pagina') === '1' &&
      url.searchParams.getAll('tamanio').length === 1 && url.searchParams.get('tamanio') === '2' &&
      url.searchParams.getAll('q').length === 1 && url.searchParams.get('q') === exactFixtureQuery;
    const acceptedSort = scenario === 'sort' && [...url.searchParams.keys()].length === 5 &&
      url.searchParams.getAll('canal').length === 1 && url.searchParams.get('canal') === 'MARKETPLACE' &&
      url.searchParams.getAll('pagina').length === 1 && url.searchParams.get('pagina') === '1' &&
      url.searchParams.getAll('tamanio').length === 1 && url.searchParams.get('tamanio') === '2' &&
      url.searchParams.getAll('q').length === 1 && url.searchParams.get('q') === exactFixtureQuery &&
      url.searchParams.getAll('orden').length === 1 && url.searchParams.get('orden') === 'NOMBRE_DESC';
    const acceptedHome = scenario === 'home' && url.searchParams.size === 0;
    if (!acceptedCommon || (!acceptedSearch && !acceptedSort && !acceptedHome)) {
      safeLog({
        event: 'qa_f007_fixture_rejected', simulation: 'SIMULADA', noG6: true,
        runId: options.runId, reason: 'request_outside_fixture_contract', status: 403,
      });
      rejectRequest(response, 403, 'FIXTURE_CONTRACT_REJECTED');
      return;
    }

    const sequenceKey = `${options.runId}:${scenario}`;
    const attempt = attempts.get(sequenceKey) ?? 0;
    if (attempt >= 3) {
      safeLog({
        event: 'qa_f007_fixture_rejected', simulation: 'SIMULADA', noG6: true,
        runId: options.runId, scenario,
        queryHash: scenario === 'home' ? undefined : queryHash(exactFixtureQuery), correlationId,
        reason: 'sequence_complete', status: 409,
      });
      rejectRequest(response, 409, 'SIMULATION_SEQUENCE_COMPLETE');
      return;
    }

    attempts.set(sequenceKey, attempt + 1);
    const currentAttempt = attempt + 1;
    const common = {
      simulation: 'SIMULADA', noG6: true, runId: options.runId, scenario,
      upstreamOperation: scenario === 'home' ? 'categories' : 'product_search', attempt: currentAttempt,
      queryHash: scenario === 'home' ? undefined : queryHash(exactFixtureQuery), correlationId,
    };

    if (currentAttempt === 1) {
      safeLog({
        event: 'qa_f007_fixture_attempt', ...common, mode: 'upstream_503', status: 503,
        responseDelayMs: 0,
      });
      responseJson(response, 503, { code: 'SIMULATED_PROVIDER_UNAVAILABLE', detail: serviceToken });
      return;
    }

    if (currentAttempt === 2) {
      safeLog({
        event: 'qa_f007_fixture_attempt', ...common, mode: 'delayed_200_timeout',
        plannedStatus: 200, responseDelayMs: F007_SIMULATION_DELAY_MS,
      });
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!response.destroyed) {
          safeLog({ event: 'qa_f007_fixture_delayed_response', ...common, status: 200 });
          if (scenario === 'search') {
            responseJson(response, 200, { items: [SEARCH_PRODUCT], pagina: 1, tamanio: 2, total: 1 });
          } else if (scenario === 'sort') {
            responseJson(response, 200, { items: SORT_PRODUCTS, pagina: 1, tamanio: 2, total: 2 });
          } else {
            responseJson(response, 200, {
              categories: [{ categoria_id: 'qa-simulado', name: 'Categoría QA simulada', status: 'ACTIVA' }],
            });
          }
        }
      }, F007_SIMULATION_DELAY_MS);
      timers.add(timer);
      response.once('close', () => {
        clearTimeout(timer);
        timers.delete(timer);
        if (!response.writableFinished) {
          safeLog({ event: 'qa_f007_fixture_client_abort', ...common, aborted: true, status: 0 });
        }
      });
      return;
    }

    safeLog({
      event: 'qa_f007_fixture_attempt', ...common, mode: 'recovery_200', status: 200,
      responseDelayMs: 0,
    });
    if (scenario === 'search') {
      responseJson(response, 200, { items: [SEARCH_PRODUCT], pagina: 1, tamanio: 2, total: 1 });
    } else if (scenario === 'sort') {
      responseJson(response, 200, { items: SORT_PRODUCTS, pagina: 1, tamanio: 2, total: 2 });
    } else {
      responseJson(response, 200, {
        categories: [{ categoria_id: 'qa-simulado', name: 'Categoría QA simulada', status: 'ACTIVA' }],
      });
    }
  });

  server.listen(0, '127.0.0.1');
  return once(server, 'listening').then(() => {
    const address = server.address();
    if (!address || typeof address === 'string' || address.address !== '127.0.0.1') {
      throw new Error('The F007 synthetic provider must bind to IPv4 loopback');
    }
    const fixtureUrl = `http://127.0.0.1:${address.port}`;
    return {
      server,
      fixtureUrl,
      async close() {
        for (const timer of timers) clearTimeout(timer);
        timers.clear();
        server.closeAllConnections();
        if (server.listening) {
          await new Promise<void>((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
          });
        }
      },
    };
  });
}

export async function createF007Simulation(
  options: F007SimulationOptions,
  writeLog: F007SimulationLogWriter = line => process.stdout.write(`${line}\n`),
): Promise<F007SimulationRuntime> {
  if (!/^[A-Za-z0-9_-]{43,128}$/u.test(options.bearerToken)) {
    throw new Error('The F007 QA bearer token must be a generated base64url token of at least 32 bytes');
  }
  if (!RUN_ID_PATTERN.test(options.runId)) throw new Error('The F007 QA run ID must be a UUID');

  const fixtureServiceToken = randomBytes(32).toString('hex');
  const secrets = [options.bearerToken, fixtureServiceToken];
  const safeLog = (event: Record<string, unknown>) => emitJson(writeLog, event, secrets);
  const fixture = await startLoopbackFixture(options, fixtureServiceToken, safeLog);
  const config = {
    NODE_ENV: 'test',
    CATALOG_SOURCE: 'real',
    CATALOG_INTEGRATION_APPROVED: 'true',
    PRODUCTOS_BASE_URL: fixture.fixtureUrl,
    PRODUCTOS_AUTH_MODE: 'service-token',
    PRODUCTOS_SERVICE_TOKEN: fixtureServiceToken,
    PRODUCTOS_CONTRACT_VERSION: CONTRACT_VERSION,
    PRODUCTOS_CONTRACT_SHA: CONTRACT_SHA,
    PRODUCTOS_MEDIA_HOSTS: '',
    PRODUCTOS_TIMEOUT_MS: String(F007_SIMULATION_TIMEOUT_MS),
    CATALOG_CACHE_TTL_MS: '0',
    CATALOG_FEATURED_ENABLED: 'true',
    CATALOG_FEATURED_APPROVED: 'true',
    CATALOG_FEATURED_IDS: F007_SIMULATION_FEATURED_PRODUCT_ID,
    CATALOG_HOME_FALLBACK_ENABLED: 'false',
  };
  class F007SimulationRootModule {}
  const rootModule: DynamicModule = {
    module: F007SimulationRootModule,
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, ignoreEnvVars: true, load: [() => config] }),
      CatalogModule,
    ],
  };

  let app: INestApplication;
  try {
    app = await NestFactory.create(rootModule, { logger: createStructuredLogger(writeLog, secrets) });
    app.use(requestIdMiddleware);
    app.use(createAccessLogMiddleware(writeLog));
    app.use(createPublicAccessGuard(options));
    await app.init();
  } catch (error) {
    await fixture.close();
    throw error;
  }

  return {
    app,
    fixtureUrl: fixture.fixtureUrl,
    async close() {
      try {
        await app.close();
      } finally {
        await fixture.close();
      }
    },
  };
}

export async function startF007Simulation(
  options: F007SimulationOptions,
  writeLog: F007SimulationLogWriter = line => process.stdout.write(`${line}\n`),
): Promise<F007SimulationRuntime> {
  const runtime = await createF007Simulation(options, writeLog);
  const bindHost = options.bindHost ?? '127.0.0.1';
  const port = options.port ?? 4100;
  try {
    await runtime.app.listen(port, bindHost);
    const address = runtime.app.getHttpServer().address();
    const actualPort = address && typeof address !== 'string' ? address.port : port;
    emitJson(writeLog, {
      event: 'qa_f007_simulation_started', simulation: 'SIMULADA', noG6: true,
      runId: options.runId, timeoutMs: F007_SIMULATION_TIMEOUT_MS,
      fixtureDelayMs: F007_SIMULATION_DELAY_MS, fixtureHost: '127.0.0.1',
      bindHost, port: actualPort,
    }, [options.bearerToken]);
    return runtime;
  } catch (error) {
    await runtime.close();
    throw error;
  }
}

