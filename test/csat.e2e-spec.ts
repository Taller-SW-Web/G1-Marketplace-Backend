import { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { once } from 'node:events';
import { createServer, Server } from 'node:http';
import request from 'supertest';
import { CsatModule } from '../src/csat/csat.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureApp } from '../src/http/configure-app';
import { issueSandboxToken, SANDBOX_CUSTOMERS } from '../src/identity/sandbox-token';

const m2Error = (codigo: string) => ({
  codigo, mensaje: 'private-provider-data', timestamp: '2026-11-24T10:15:00.000Z',
});

describe('CSAT HTTP -> Sales adapter -> local provider (MOCK identity/persistence/provider)', () => {
  let app: INestApplication;
  let server: Server;
  let enabled = true;
  let promptState: string;
  let shownAt: Date | null;
  let promptExists: boolean;
  let orderState: string;
  let owner: string;
  let providerStatus: number;
  let providerCode: string;
  let providerBody: unknown;
  let malformed: boolean;
  let timeout: boolean;
  let mutationTimeout: boolean;
  let orderStatus: number;
  let sent: Record<string, unknown>[];
  let requests: { method?: string; url?: string; authorization?: string; contentType?: string }[];
  const orderId = 'PED-2026-00001';
  const secret = 'csat-synthetic-test-only-secret-'.repeat(2);
  const token = (id: string = SANDBOX_CUSTOMERS.A) => issueSandboxToken(id, secret);
  const endpoint = `/api/v1/orders/${orderId}/csat`;
  const update = jest.fn(async ({ where, data }: {
    where: { customerId: string; state: unknown };
    data: { state: string; shownAt?: Date };
  }) => {
    if (where.state === 'ELIGIBLE') {
      if (!promptExists || promptState !== 'ELIGIBLE' || where.customerId !== SANDBOX_CUSTOMERS.A) return { count: 0 };
      shownAt = data.shownAt ?? null;
    }
    promptState = data.state;
    return { count: 1 };
  });
  const lookup = jest.fn(async (args?: { where: { customerId_externalOrderId: { customerId: string } } }) =>
    promptExists && args?.where.customerId_externalOrderId.customerId === SANDBOX_CUSTOMERS.A
      ? { state: promptState, deliveryConfirmedAt: new Date('2026-01-01'), shownAt } : null);
  const create = jest.fn(async () => {
    if (promptExists) return { count: 0 };
    promptExists = true;
    promptState = 'ELIGIBLE';
    shownAt = null;
    return { count: 1 };
  });
  beforeAll(async () => {
    server = createServer(async (req, res) => {
      requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization,
        contentType: req.headers['content-type'] });
      if (req.method === 'GET' && req.url === `/api/v1/pedidos/${orderId}`) {
        if (timeout) return;
        res.statusCode = orderStatus;
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify(malformed ? {} : { pedidoId: orderId, canal: 'MARKETPLACE',
          estado: orderState, contacto: { clienteId: owner } }));
      }
      if (req.method !== 'POST' || req.url !== '/api/v2/csat') {
        res.writeHead(404).end();
        return;
      }
      let body = ''; for await (const chunk of req) body += chunk;
      sent.push(JSON.parse(body));
      if (mutationTimeout) return;
      res.writeHead(providerStatus, { 'Content-Type': 'application/json' });
      res.end(providerStatus === 201 ? undefined : JSON.stringify(providerBody ?? {
        codigo: providerCode, mensaje: 'private-provider-data', timestamp: '2026-11-24T10:15:00.000Z',
      }));
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('Port');
    const config = { NODE_ENV: 'test', H3_SANDBOX_ENABLED: true, H3_JWT_SECRET: secret,
      CSAT_INTEGRATION_APPROVED: 'true', CSAT_PROMPT_APPROVED: 'true', HTTP_TIMEOUT_MS: 500, CSAT_SUBMIT_TIMEOUT_MS: 500,
      CSAT_SALES_BASE_URL: `http://127.0.0.1:${address.port}`, CSAT_POSTVENTA_BASE_URL: `http://127.0.0.1:${address.port}`,
      get CSAT_ENABLED() { return enabled ? 'true' : 'false'; } };
    const module = await Test.createTestingModule({ imports: [ConfigModule.forRoot({ isGlobal: true,
      ignoreEnvFile: true, ignoreEnvVars: true }), CsatModule] })
      .overrideProvider(ConfigService).useValue({ get: (key: keyof typeof config, fallback?: unknown) => config[key] ?? fallback,
        getOrThrow: (key: keyof typeof config) => config[key] })
      .overrideProvider(PrismaService).useValue({ postDeliveryPrompt: {
        createMany: create, findUniqueOrThrow: lookup, findUnique: lookup, updateMany: update,
      } }).compile();
    app = module.createNestApplication(); configureApp(app); await app.init();
  });
  afterAll(async () => { await app?.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  beforeEach(() => { enabled = true; promptState = 'SHOWN'; shownAt = new Date('2026-01-02'); promptExists = true; orderState = 'ENTREGADO';
    owner = SANDBOX_CUSTOMERS.A; providerStatus = 201; providerCode = ''; malformed = false; timeout = false;
    mutationTimeout = false; orderStatus = 200;
    providerBody = undefined; sent = []; requests = []; jest.clearAllMocks(); });
  const submit = (body: object = { sentiment: 'GOOD', reasons: ['ENTREGA_RAPIDA'], comment: 'Excelente' }, id?: string,
    accessToken = token(id)) => request(app.getHttpServer()).post(endpoint).auth(accessToken, { type: 'bearer' }).send(body);
  const expectedRequests = (accessToken: string) => [
    { method: 'GET', url: `/api/v1/pedidos/${orderId}`, authorization: `Bearer ${accessToken}`, contentType: undefined },
    { method: 'POST', url: '/api/v2/csat', authorization: `Bearer ${accessToken}`, contentType: 'application/json' },
  ];

  it.each([['GOOD', 5], ['REGULAR', 3], ['BAD', 1]])('maps %s to %s with verified owner and no second CSAT table', async (sentiment, score) => {
    const accessToken = token();
    const response = await submit({ sentiment, reasons: ['ENTREGA_RAPIDA'], comment: 'Excelente' }, undefined, accessToken).expect(201);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.text).toBe('');
    expect(sent).toEqual([{ pedidoId: orderId, clienteId: SANDBOX_CUSTOMERS.A, canal: 'MARKETPLACE',
      puntuacion: score, comentario: 'Motivos: [ENTREGA_RAPIDA] - Excelente' }]);
    expect(requests).toEqual(expectedRequests(accessToken));
    expect(promptState).toBe('SUBMITTED');
    await submit().expect(409); expect(requests).toEqual(expectedRequests(accessToken));
  });
  it('rejects anonymous, tampered identity, unknown fields and invalid input before provider calls', async () => {
    await request(app.getHttpServer()).post(endpoint).send({ sentiment: 'GOOD' }).expect(401);
    await request(app.getHttpServer()).post(endpoint).auth('invalid', { type: 'bearer' }).send({ sentiment: 'GOOD' }).expect(401);
    for (const body of [{ sentiment: 'OTHER' }, { sentiment: 'GOOD', clienteId: owner },
      { sentiment: 'GOOD', reasons: ['<script>'] }, { sentiment: 'GOOD', comment: 'x'.repeat(1001) }]) await submit(body).expect(400);
    await request(app.getHttpServer()).post(endpoint + '?customerId=other').auth(token(), { type: 'bearer' }).send({ sentiment: 'GOOD' }).expect(400);
    expect(lookup).not.toHaveBeenCalled(); expect(requests).toEqual([]);
  });
  it('rejects another owner, undelivered orders, missing/dismissed prompts and disabled gates', async () => {
    const accessToken = token();
    owner = SANDBOX_CUSTOMERS.B;
    await submit(undefined, undefined, accessToken).expect(403, { code: 'ORDER_FORBIDDEN', message: 'Pedido no disponible' });
    expect(requests).toEqual(expectedRequests(accessToken).slice(0, 1));
    owner = SANDBOX_CUSTOMERS.A; orderState = 'CREADO'; await submit().expect(422);
    orderState = 'ENTREGADO'; promptExists = false; await submit().expect(409);
    promptExists = true; promptState = 'DISMISSED'; await submit().expect(409);
    promptState = 'ELIGIBLE'; shownAt = null; await submit().expect(409);
    promptState = 'SHOWN'; enabled = false; await submit().expect(503);
    expect(update).not.toHaveBeenCalled(); expect(sent).toEqual([]);
  });

  it('keeps GET eligible until the owner acknowledges display and preserves the first shownAt through submission', async () => {
    promptExists = false;
    const lookupInvitation = () => request(app.getHttpServer()).get(endpoint).auth(token(), { type: 'bearer' });
    const acknowledge = (customerId: string = SANDBOX_CUSTOMERS.A) => request(app.getHttpServer())
      .post(endpoint + '/shown').auth(token(customerId), { type: 'bearer' });

    await lookupInvitation().expect('Cache-Control', 'private, no-store').expect(200, { eligible: true });
    await lookupInvitation().expect(200, { eligible: true });
    expect(promptState).toBe('ELIGIBLE');
    expect(shownAt).toBeNull();
    expect(update).not.toHaveBeenCalled();
    await submit().expect(409, { code: 'PROMPT_NOT_ELIGIBLE', message: 'Evaluación no habilitada' });
    await acknowledge(SANDBOX_CUSTOMERS.B).expect(409);
    await request(app.getHttpServer()).post(endpoint + '/shown').expect(401);

    await acknowledge().expect(204);
    const firstShownAt = shownAt;
    expect(firstShownAt).toBeInstanceOf(Date);
    expect(promptState).toBe('SHOWN');
    await acknowledge().expect(204);
    expect(shownAt).toBe(firstShownAt);
    expect(sent).toHaveLength(0);

    await submit().expect(201);
    expect(shownAt).toBe(firstShownAt);
    await lookupInvitation().expect(200, { eligible: false });
    await acknowledge().expect(409);
    expect(sent).toHaveLength(1);
  });

  it.each([{ sentiment: 'GOOD', reasons: null }, { sentiment: 'GOOD', comment: null },
    { sentiment: 'GOOD', reasons: ['REASON', 'REASON'] }, { sentiment: 'GOOD', comment: 'bad\u0000comment' }])(
    'rejects invalid optional fields before persistence or external calls: %j', async body => {
      await submit(body).expect(400);
      expect(lookup).not.toHaveBeenCalled(); expect(sent).toEqual([]);
    });

  it('accepts omitted optional fields and sends no invented reasons', async () => {
    await submit({ sentiment: 'REGULAR' }).expect(201);
    expect(sent[0]).toMatchObject({ puntuacion: 3, comentario: '' });
  });
  it('treats HTML-like comments as inert provider text, never reflects them and stores no rating locally', async () => {
    const untrusted = '<img src=x onerror=alert(1)> persona@example.test';
    const response = await submit({ sentiment: 'BAD', reasons: ['RETRASO'], comment: untrusted }).expect(201);
    expect(response.text).toBe('');
    expect(JSON.stringify(response.headers)).not.toContain(untrusted);
    expect(sent).toEqual([{ pedidoId: orderId, clienteId: SANDBOX_CUSTOMERS.A, canal: 'MARKETPLACE', puntuacion: 1,
      comentario: `Motivos: [RETRASO] - ${untrusted}` }]);
    expect(update).toHaveBeenCalledWith({
      where: { customerId: SANDBOX_CUSTOMERS.A, externalOrderId: orderId, state: { not: 'SUBMITTED' } },
      data: { state: 'SUBMITTED', submittedAt: expect.any(Date), dismissedAt: null },
    });
    expect(JSON.stringify(update.mock.calls)).not.toContain(untrusted);
    expect(JSON.stringify(update.mock.calls)).not.toContain('puntuacion');
  });
  it('treats HTML-like comments as inert provider text, never reflects them and stores no rating locally', async () => {
    const untrusted = '<img src=x onerror=alert(1)> persona@example.test';
    const response = await submit({ sentiment: 'BAD', reasons: ['RETRASO'], comment: untrusted }).expect(201);
    expect(response.text).toBe('');
    expect(JSON.stringify(response.headers)).not.toContain(untrusted);
    expect(sent).toEqual([{ pedidoId: orderId, clienteId: SANDBOX_CUSTOMERS.A, canal: 'MARKETPLACE', puntuacion: 1,
      comentario: `Motivos: [RETRASO] - ${untrusted}` }]);
    expect(update).toHaveBeenCalledWith({
      where: { customerId: SANDBOX_CUSTOMERS.A, externalOrderId: orderId, state: { not: 'SUBMITTED' } },
      data: { state: 'SUBMITTED', submittedAt: expect.any(Date), dismissedAt: null },
    });
    expect(JSON.stringify(update.mock.calls)).not.toContain(untrusted);
    expect(JSON.stringify(update.mock.calls)).not.toContain('puntuacion');
  });
  it('reconciles the canonical M2 duplicate and rejects an arbitrary conflict', async () => {
    providerStatus = 409; providerBody = m2Error('UNKNOWN_CONFLICT'); await submit().expect(503);
    expect(promptState).toBe('SHOWN'); expect(sent).toHaveLength(1);
    providerBody = m2Error('CSAT_ALREADY_SUBMITTED'); await submit().expect(409);
    expect(promptState).toBe('SUBMITTED');
  });
  it('preserves prompt on uncertain results and does not retry or expose upstream details', async () => {
    providerStatus = 500; const response = await submit().expect(502);
    expect(response.body.code).toBe('RESULT_UNCERTAIN');
    expect(JSON.stringify(response.body)).not.toContain('private-provider-data');
    expect(sent).toHaveLength(1); expect(update).not.toHaveBeenCalled();
    malformed = true; await submit().expect(503);
    malformed = false; timeout = true; await submit().expect(503);
    expect(promptState).toBe('SHOWN'); expect(sent).toHaveLength(1);
  });

  it.each([[401, 401], [403, 403], [404, 404], [500, 503]])('maps order lookup HTTP %s to %s without a mutation', async (status, expected) => {
    orderStatus = status;
    await submit().expect(expected);
    expect(sent).toEqual([]); expect(update).not.toHaveBeenCalled();
  });

  it.each([[422, 'ORDER_NOT_DELIVERED', 422],
    [422, 'UNKNOWN', 503], [200, '', 503]])('maps CSAT provider status %s/codigo %s to %s', async (status, codigo, expected) => {
    providerStatus = Number(status);
    providerBody = codigo ? m2Error(String(codigo)) : undefined;
    await submit().expect(Number(expected));
    expect(sent).toHaveLength(1); expect(update).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'TOKEN_INVALIDO', { code: 'UNAUTHORIZED', message: 'Autenticación requerida' }],
    [403, 'ACCESO_DENEGADO', { code: 'ORDER_FORBIDDEN', message: 'Pedido no disponible' }],
  ])('maps pinned M2 %i / %s without leaking upstream details or mutating the prompt', async (status, codigo, body) => {
    providerStatus = status;
    providerBody = m2Error(codigo);
    const accessToken = token();

    await submit(undefined, undefined, accessToken).expect(status, body);
    expect(requests).toEqual(expectedRequests(accessToken));
    expect(update).not.toHaveBeenCalled();
    expect(promptState).toBe('SHOWN');
  });

  it('does not retry a mutation whose response times out', async () => {
    mutationTimeout = true;
    await submit().expect(502, { code: 'RESULT_UNCERTAIN', message: 'Resultado de evaluación por confirmar' });
    expect(sent).toHaveLength(1); expect(update).not.toHaveBeenCalled(); expect(promptState).toBe('SHOWN');
  });

  it('recovers a confirmed provider submission after a local persistence failure through manual retry', async () => {
    update.mockRejectedValueOnce(new Error('private-database-detail'));
    const response = await submit().expect(500);
    expect(JSON.stringify(response.body)).not.toContain('private-database-detail');
    expect(promptState).toBe('SHOWN'); expect(sent).toHaveLength(1);
    providerStatus = 409; providerBody = m2Error('CSAT_ALREADY_SUBMITTED');
    await submit().expect(409);
    expect(promptState).toBe('SUBMITTED'); expect(sent).toHaveLength(2);
  });
});
