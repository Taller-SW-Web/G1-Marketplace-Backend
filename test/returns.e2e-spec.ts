import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseExceptionFilter } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { ApiErrorFilter } from '../src/http/api-error.filter';
import { SANDBOX_AUDIENCE, SANDBOX_ISSUER, SANDBOX_CUSTOMERS } from '../src/identity/sandbox-token';
import { OrdersService } from '../src/orders/orders.service';
import { ReturnsController } from '../src/orders/returns/returns.controller';
import { PostventaReturnsGateway } from '../src/orders/returns/returns.gateway';
import { ReturnsService } from '../src/orders/returns/returns.service';
import { ReturnsGateway } from '../src/orders/returns/returns.types';
import { AuthGuard } from '../src/security/auth.guard';

const secret = 'returns-e2e-synthetic-secret-key-only-for-local-tests';
const buyer = SANDBOX_CUSTOMERS.A;
const token = (sub = buyer) => sign({}, secret, { algorithm: 'HS256', subject: sub, issuer: SANDBOX_ISSUER, audience: SANDBOX_AUDIENCE, expiresIn: '5m' });
const buyerToken = token();
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('synthetic')]);
const g5Case = { devolucionId: 'DEV-2026-0001', pedidoId: 'PED-2026-00109', tipo: 'DEVOLUCION_DINERO', estado: 'SOLICITADA',
  motivo: 'PRODUCTO_DANADO', fechaRegistro: '2026-12-10T10:00:00Z' };

describe('Returns (Postventa F3) through the BFF', () => {
  let app: INestApplication;
  let postventa: Server;
  const seen: Array<{ method: string; url: string; authorization?: string; body: string }> = [];
  let createStatus = 201;
  let createBody: unknown = g5Case;

  beforeAll(async () => {
    postventa = createServer((req: IncomingMessage, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        seen.push({ method: req.method ?? '', url: req.url ?? '', authorization: req.headers.authorization, body });
        const send = (status: number, payload: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(payload)); };
        if (req.method === 'POST' && req.url === '/api/v2/devoluciones') return send(createStatus, createBody);
        if (req.method === 'POST' && req.url === '/api/v2/devoluciones/evidencias/upload') {
          return send(201, { tipo: 'IMAGEN', url: 'http://127.0.0.1/uploads/e.png', nombreArchivoOriginal: 'evidencia.png', tamanioBytes: png.length });
        }
        if (req.method === 'GET' && req.url?.startsWith('/api/v2/devoluciones/me')) {
          return send(200, { contenido: [g5Case, { ...g5Case, devolucionId: 'DEV-2026-0002', pedidoId: 'PED-2026-00999' }], pagina: 0, totalPaginas: 1, totalElementos: 2 });
        }
        if (req.method === 'GET' && req.url === '/api/v2/devoluciones/DEV-2026-0001') {
          return send(200, { ...g5Case, items: [{ productoId: 'prd-1', cantidad: 1 }], evidencias: [], historial: [{ estado: 'SOLICITADA', actor: 'CLIENTE', idActor: 'u', fecha: '2026-12-10T10:00:00Z' }] });
        }
        return send(404, { codigo: 'DEVOLUCION_NO_ENCONTRADA' });
      });
    });
    await new Promise<void>((resolve) => postventa.listen(0, '127.0.0.1', resolve));
    const port = (postventa.address() as AddressInfo).port;

    const config = new ConfigService({
      H3_SANDBOX_ENABLED: true, H3_JWT_SECRET: secret, G7_INTROSPECTION_ENABLED: 'false', NODE_ENV: 'test',
      RETURNS_ENABLED: 'true', RETURNS_INTEGRATION_APPROVED: 'true', RETURNS_POSTVENTA_BASE_URL: `http://127.0.0.1:${port}`,
    });
    const orders = {
      getOrderDetail: jest.fn(async () => ({ orderId: 'PED-2026-00109', state: 'ENTREGADO', history: [{ state: 'ENTREGADO', at: new Date().toISOString() }] })),
      getOrderForReorder: jest.fn(async () => ({ orderId: 'PED-2026-00109', lines: [{ sku: 'SKU-A', quantity: 2, productId: 'prd-1' }] })),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ReturnsController],
      providers: [AuthGuard, ReturnsService, { provide: ConfigService, useValue: config }, { provide: OrdersService, useValue: orders },
        { provide: ReturnsGateway, useClass: PostventaReturnsGateway }],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiErrorFilter(new BaseExceptionFilter(app.getHttpAdapter())));
    await app.init();
  });

  afterAll(async () => { await app.close(); await new Promise<void>((resolve) => postventa.close(() => resolve())); });
  beforeEach(() => { seen.length = 0; createStatus = 201; createBody = g5Case; });

  const orderUrl = '/api/v1/orders/PED-2026-00109/returns';
  const body = { type: 'DEVOLUCION_DINERO', reason: 'PRODUCTO_DANADO', description: 'Llegó roto', items: [{ sku: 'SKU-A', quantity: 1 }],
    evidence: [{ type: 'IMAGEN', url: 'http://127.0.0.1/uploads/e.png' }] };

  it('requires the buyer session on every route', async () => {
    await request(app.getHttpServer()).get(orderUrl).expect(401);
    await request(app.getHttpServer()).post(orderUrl).send(body).expect(401);
    await request(app.getHttpServer()).get(`${orderUrl}/DEV-2026-0001`).expect(401);
    await request(app.getHttpServer()).post(`${orderUrl}/evidence`).expect(401);
    expect(seen).toHaveLength(0);
  });

  it('shows eligibility and only the returns of that order, without caching', async () => {
    const response = await request(app.getHttpServer()).get(orderUrl).set('Authorization', `Bearer ${buyerToken}`).expect(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.body.data.eligibility.eligible).toBe(true);
    expect(response.body.data.returns.map((item: { returnId: string }) => item.returnId)).toEqual(['DEV-2026-0001']);
    expect(seen[0].authorization).toBe(`Bearer ${buyerToken}`);
  });

  it('creates a return with the product id from Ventas and forwards the buyer token to Postventa', async () => {
    const response = await request(app.getHttpServer()).post(orderUrl).set('Authorization', `Bearer ${buyerToken}`).send(body).expect(201);
    expect(response.body.data).toMatchObject({ returnId: 'DEV-2026-0001', orderId: 'PED-2026-00109', state: 'SOLICITADA', reason: 'PRODUCTO_DANADO' });
    const call = seen.find((entry) => entry.method === 'POST' && entry.url === '/api/v2/devoluciones');
    expect(call?.authorization).toBe(`Bearer ${buyerToken}`);
    expect(JSON.parse(call?.body ?? '{}')).toEqual({ pedidoId: 'PED-2026-00109', tipo: 'DEVOLUCION_DINERO', motivo: 'PRODUCTO_DANADO',
      descripcion: 'Llegó roto', items: [{ productoId: 'prd-1', cantidad: 1 }], evidencias: [{ tipo: 'IMAGEN', url: 'http://127.0.0.1/uploads/e.png' }] });
  });

  it('rejects malformed bodies before reaching Postventa', async () => {
    await request(app.getHttpServer()).post(orderUrl).set('Authorization', `Bearer ${buyerToken}`)
      .send({ ...body, items: [{ sku: 'SKU-A', quantity: 1, productId: 'forged' }] }).expect(400);
    await request(app.getHttpServer()).post('/api/v1/orders/not-an-order/returns').set('Authorization', `Bearer ${buyerToken}`).send(body).expect(400);
    expect(seen).toHaveLength(0);
  });

  it('answers 409 when Postventa reports a return already in progress', async () => {
    createStatus = 409; createBody = { codigo: 'DEVOLUCION_EN_CURSO', mensaje: 'x', timestamp: '2026-12-10T10:00:00Z' };
    const response = await request(app.getHttpServer()).post(orderUrl).set('Authorization', `Bearer ${buyerToken}`).send(body).expect(409);
    expect(JSON.stringify(response.body)).toContain('RETURN_IN_PROGRESS');
  });

  it('uploads evidence as multipart and rejects a file whose content is not an image', async () => {
    const ok = await request(app.getHttpServer()).post(`${orderUrl}/evidence`).set('Authorization', `Bearer ${buyerToken}`)
      .attach('file', png, { filename: 'foto-de-ana.png', contentType: 'image/png' }).expect(201);
    expect(ok.body.data).toMatchObject({ type: 'IMAGEN', url: 'http://127.0.0.1/uploads/e.png' });
    const upload = seen.find((entry) => entry.url === '/api/v2/devoluciones/evidencias/upload');
    expect(upload?.body).toContain('name="file"');
    expect(upload?.body).not.toContain('foto-de-ana');
    seen.length = 0;
    const bad = await request(app.getHttpServer()).post(`${orderUrl}/evidence`).set('Authorization', `Bearer ${buyerToken}`)
      .attach('file', Buffer.from('<html>no soy png</html>'), { filename: 'x.png', contentType: 'image/png' }).expect(400);
    expect(JSON.stringify(bad.body)).toContain('EVIDENCE_FILE_INVALID');
    expect(seen).toHaveLength(0);
  });

  it('reads the status of a return and hides it under another order id', async () => {
    const ok = await request(app.getHttpServer()).get(`${orderUrl}/DEV-2026-0001`).set('Authorization', `Bearer ${buyerToken}`).expect(200);
    expect(ok.body.data).toMatchObject({ returnId: 'DEV-2026-0001', state: 'SOLICITADA', history: [{ state: 'SOLICITADA', actor: 'CLIENTE' }] });
    expect(JSON.stringify(ok.body)).not.toContain('idActor');
    await request(app.getHttpServer()).get('/api/v1/orders/PED-2026-00300/returns/DEV-2026-0001').set('Authorization', `Bearer ${buyerToken}`).expect(404);
  });
});
