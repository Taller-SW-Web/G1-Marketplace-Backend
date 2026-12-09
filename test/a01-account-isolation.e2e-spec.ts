import { INestApplication, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { NotFoundFilter } from '../src/http/not-found.filter';
import { ORDERS_PROVIDER, OrderDetail, OrdersProvider } from '../src/orders/orders.types';
import { OrdersController } from '../src/orders/orders.controller';
import { OrdersService } from '../src/orders/orders.service';
import { ReorderService } from '../src/orders/reorder.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuthGuard } from '../src/security/auth.guard';

const customerA = 'customer-a01-a';
const customerB = 'customer-a01-b';
const orderA = 'PED-2099-00001';
const orderB = 'PED-2099-00002';
const tokenA = 'synthetic-bearer-a';
const tokenB = 'synthetic-bearer-b';

describe('A01 local tracking account isolation (MOCK)', () => {
  let app: INestApplication;
  let getForCustomer: jest.Mock;
  let findMany: jest.Mock;

  const summaries: Record<string, OrderDetail> = {
    [orderA]: {
      orderId: orderA, state: 'DESPACHADO', total: { amount: 31, currency: 'PEN' },
      createdAt: '2026-11-30T10:00:00.000Z',
      maskedContact: { phone: '*** *** 123' },
    },
    [orderB]: {
      orderId: orderB, state: 'DESPACHADO', total: { amount: 42, currency: 'PEN' },
      createdAt: '2026-11-30T11:00:00.000Z',
      maskedContact: { phone: '*** *** 456' },
    },
  };
  const owners = new Map([[orderA, customerA], [orderB, customerB]]);
  const events = new Map([
    [orderA, { eventId: '5b737f4e-8644-4b2a-9e8b-ff8a0921cd01', trackingNumber: 'SYN-TRACK-A' }],
    [orderB, { eventId: 'ab06aaf0-9658-4f17-a18f-88aa2794eb02', trackingNumber: 'SYN-TRACK-B' }],
  ]);

  beforeAll(async () => {
    getForCustomer = jest.fn(async (requestedOrderId: string, _token: string, requestedCustomerId: string) => {
      if (owners.get(requestedOrderId) !== requestedCustomerId) {
        throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
      }
      return summaries[requestedOrderId];
    });
    findMany = jest.fn(async ({ where }: { where: { orderId: string } }) => {
      const event = events.get(where.orderId);
      if (!event) return [];
      return [{ payload: {
        eventId: event.eventId,
        eventType: 'ShipmentStatusUpdated',
        version: '1.0.0',
        emitter: 'modulo-ventas',
        timestamp: '2026-11-30T12:00:00.000Z',
        data: {
          orderId: where.orderId,
          publicStatus: 'DESPACHADO',
          trackingNumber: event.trackingNumber,
          estimatedDeliveryDate: null,
        },
      } }];
    });

    const moduleRef = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        OrdersService,
        { provide: ConfigService, useValue: new ConfigService({ ORDERS_SOURCE: 'real', NODE_ENV: 'development' }) },
        { provide: ORDERS_PROVIDER, useValue: { getForCustomer } as unknown as OrdersProvider },
        { provide: PrismaService, useValue: { shipmentEventInbox: { findMany } } },
        { provide: ReorderService, useValue: { reorder: jest.fn() } },
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp(): { getRequest(): { headers: Record<string, string>; user?: { sub: string } } } }) => {
          const req = context.switchToHttp().getRequest();
          const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, '');
          req.user = { sub: bearer === tokenB ? customerB : customerA };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new NotFoundFilter());
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    getForCustomer.mockClear();
    findMany.mockClear();
  });

  it.each([
    [customerA, tokenA, orderA, 'SYN-TRACK-A', 'SYN-TRACK-B'],
    [customerB, tokenB, orderB, 'SYN-TRACK-B', 'SYN-TRACK-A'],
  ])('returns only the authenticated owner tracking for %s', async (_owner, token, ownOrder, ownTracking, foreignTracking) => {
    const response = await request(app.getHttpServer())
      .get(`/api/v1/orders/${ownOrder}/tracking`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.data).toMatchObject({ state: 'DESPACHADO', trackingNumber: ownTracking, maskedContact: summaries[ownOrder].maskedContact });
    expect(JSON.stringify(response.body)).not.toContain(foreignTracking);
  });

  it('denies B access to A tracking before reading shipment events and hides the foreign order id', async () => {
    const foreign = await request(app.getHttpServer())
      .get(`/api/v1/orders/${orderA}/tracking`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    const missing = await request(app.getHttpServer())
      .get('/api/v1/orders/PED-2099-00003/tracking')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    expect(foreign.body).toEqual({ error: { code: 'ORDER_NOT_AVAILABLE' } });
    expect(foreign.body).toEqual(missing.body);
    expect(JSON.stringify(foreign.body)).not.toContain(orderA);
    expect(JSON.stringify(foreign.body)).not.toContain('SYN-TRACK-A');
    expect(JSON.stringify(foreign.body)).not.toContain('*** *** 123');
    expect(getForCustomer).toHaveBeenNthCalledWith(1, orderA, tokenB, customerB, true);
    expect(findMany).not.toHaveBeenCalled();
  });
});
