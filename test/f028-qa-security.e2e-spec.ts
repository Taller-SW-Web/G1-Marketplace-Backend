import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { SANDBOX_AUDIENCE, SANDBOX_ISSUER, SANDBOX_CUSTOMERS } from '../src/identity/sandbox-token';
import { OrdersController } from '../src/orders/orders.controller';
import { OrdersService } from '../src/orders/orders.service';
import { ReorderService } from '../src/orders/reorder.service';
import { AuthGuard } from '../src/security/auth.guard';

const secret = 'f028-qa-synthetic-secret-key-only-for-local-tests';
const customerA = SANDBOX_CUSTOMERS.A;
const customerB = SANDBOX_CUSTOMERS.B;

function issueSyntheticToken(sub: string, clienteId: string, signingSecret = secret): string {
  return sign({ clienteId }, signingSecret, {
    algorithm: 'HS256', subject: sub, issuer: SANDBOX_ISSUER, audience: SANDBOX_AUDIENCE, expiresIn: '5m',
  });
}

describe('F-028 local security: verified subject, owner isolation and cache controls', () => {
  let app: INestApplication;
  let listMyOrders: jest.Mock;

  beforeAll(async () => {
    listMyOrders = jest.fn(async (customerId: string) => ({
      data: [{
        orderId: customerId === customerA ? 'PED-SYN-A' : 'PED-SYN-B',
        state: 'PAGADO', total: { amount: 1, currency: 'PEN' }, createdAt: '2026-11-30T12:00:00Z',
      }],
      page: { number: 0, size: 10, totalElements: 1, totalPages: 1 },
    }));

    const config = new ConfigService({
      H3_SANDBOX_ENABLED: true,
      H3_JWT_SECRET: secret,
      G7_INTROSPECTION_ENABLED: 'false',
      ORDERS_SOURCE: 'real',
      NODE_ENV: 'test',
    });
    const moduleRef = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        AuthGuard,
        { provide: ConfigService, useValue: config },
        { provide: OrdersService, useValue: { listMyOrders, getOrderForCustomer: jest.fn(), getMyOrderTracking: jest.fn() } },
        { provide: ReorderService, useValue: { reorder: jest.fn() } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => app.close());
  beforeEach(() => listMyOrders.mockClear());

  it('ignores a forged clienteId claim and isolates repeated history reads by verified JWT sub', async () => {
    const tokenA = issueSyntheticToken(customerA, customerB);
    const tokenB = issueSyntheticToken(customerB, customerA);

    const responseA = await request(app.getHttpServer())
      .get('/api/v1/orders/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    const responseB = await request(app.getHttpServer())
      .get('/api/v1/orders/me')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);

    expect(responseA.headers['cache-control']).toBe('no-store');
    expect(responseB.headers['cache-control']).toBe('no-store');
    expect(responseA.body.data.map((order: { orderId: string }) => order.orderId)).toEqual(['PED-SYN-A']);
    expect(responseB.body.data.map((order: { orderId: string }) => order.orderId)).toEqual(['PED-SYN-B']);
    expect(JSON.stringify(responseA.body)).not.toContain('PED-SYN-B');
    expect(JSON.stringify(responseB.body)).not.toContain('PED-SYN-A');
    expect(listMyOrders).toHaveBeenNthCalledWith(1, customerA, { page: 0, pageSize: 10 }, tokenA);
    expect(listMyOrders).toHaveBeenNthCalledWith(2, customerB, { page: 0, pageSize: 10 }, tokenB);
    expect(listMyOrders).toHaveBeenCalledTimes(2);
  });

  it('rejects client-supplied identity filters and tokens signed by an untrusted secret', async () => {
    const validToken = issueSyntheticToken(customerA, customerB);
    await request(app.getHttpServer())
      .get(`/api/v1/orders/me?clienteId=${customerB}`)
      .set('Authorization', `Bearer ${validToken}`)
      .expect(400);
    expect(listMyOrders).not.toHaveBeenCalled();

    const untrustedToken = issueSyntheticToken(customerB, customerA, 'different-synthetic-secret');
    await request(app.getHttpServer())
      .get('/api/v1/orders/me')
      .set('Authorization', `Bearer ${untrustedToken}`)
      .expect(401);
    expect(listMyOrders).not.toHaveBeenCalled();
  });
});
