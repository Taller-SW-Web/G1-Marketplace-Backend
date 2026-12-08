import { type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { G7SessionService } from '../src/auth/g7-session.service';
import { SessionMiddleware } from '../src/auth/session.middleware';
import { issueSandboxToken, SANDBOX_CUSTOMERS } from '../src/identity/sandbox-token';
import { OrdersController } from '../src/orders/orders.controller';
import { OrdersService } from '../src/orders/orders.service';
import { ReorderService } from '../src/orders/reorder.service';
import { AuthGuard } from '../src/security/auth.guard';

describe('GET order lines with an opaque buyer session', () => {
  const orderId = 'PED-2026-00109';
  const path = `/api/v1/orders/${orderId}/lines`;
  const customerId = SANDBOX_CUSTOMERS.A;
  const secret = randomBytes(32).toString('base64url');
  const opaque = randomBytes(32).toString('base64url');
  const lines = [{ sku: 'SKU-SIMPLE', quantity: 1 }];
  const orders = { getOrderForReorder: jest.fn().mockResolvedValue({ orderId, lines }) };
  let app: INestApplication;
  let accessToken: string;

  beforeAll(async () => {
    accessToken = issueSandboxToken(customerId, secret);
    const config = new ConfigService({
      AUTH_ENABLED: 'true', NODE_ENV: 'test', H3_SANDBOX_ENABLED: true, H3_JWT_SECRET: secret,
    });
    const module = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        AuthGuard,
        { provide: ConfigService, useValue: config },
        { provide: OrdersService, useValue: orders },
        { provide: ReorderService, useValue: {} },
      ],
    }).compile();

    const sessions = new G7SessionService(config, {} as never, {} as never, module.get(AuthGuard));
    jest.spyOn(sessions, 'access').mockImplementation(async (id) =>
      id === opaque ? { tokens: { accessToken } } as Awaited<ReturnType<G7SessionService['access']>> : null,
    );
    const middleware = new SessionMiddleware(sessions);
    app = module.createNestApplication();
    app.use(middleware.use.bind(middleware));
    await app.init();
  });

  beforeEach(() => orders.getOrderForReorder.mockClear());

  afterAll(async () => { await app?.close(); });

  it('returns the lines of a buyer’s order with only the session cookie', async () => {
    await request(app.getHttpServer()).get(path)
      .set('Cookie', `g1_session=${opaque}`)
      .expect('Cache-Control', 'no-store')
      .expect(200, { data: lines });
    expect(orders.getOrderForReorder).toHaveBeenCalledWith(customerId, orderId, accessToken);
  });

  it('returns 401 without a session and does not query orders', async () => {
    await request(app.getHttpServer()).get(path).expect(401);
    expect(orders.getOrderForReorder).not.toHaveBeenCalled();
  });

  it('returns 401 for an unknown session and does not query orders', async () => {
    const unknown = randomBytes(32).toString('base64url');
    await request(app.getHttpServer()).get(path).set('Cookie', `g1_session=${unknown}`).expect(401);
    expect(orders.getOrderForReorder).not.toHaveBeenCalled();
  });
});
