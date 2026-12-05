import 'reflect-metadata';
import { CartState, CheckoutOperationState, Prisma } from '@prisma/client';
import { validateTestDatabase } from '../scripts/test-database';
import { SANDBOX_CUSTOMERS } from '../src/identity/sandbox-token';
import { PrismaService } from '../src/prisma/prisma.service';
import { CheckoutService } from '../src/checkout/checkout.service';
import { CheckoutContactDto } from '../src/checkout/dto/contact.dto';
import { SalesOrder } from '../src/checkout/checkout.types';
import { MarketplaceGateway } from '../src/checkout/external/marketplace.gateway';
import { QuotesService } from '../src/checkout/quotes.service';

if (process.env.H3_ALLOW_TEST_DATABASE_WRITES !== 'true') {
  throw new Error('Database writes are disabled');
}
const databaseUrl = validateTestDatabase({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL });
if (process.env.NODE_ENV !== 'test' || process.env.DATABASE_URL !== databaseUrl) {
  throw new Error('Use npm run test:integration with an isolated database');
}

const customerA = SANDBOX_CUSTOMERS.A;
const customerB = SANDBOX_CUSTOMERS.B;
const preparationKey = '55555555-5555-4555-8555-555555555555';
const orderKey = '66666666-6666-4666-8666-666666666666';
const externalOrderId = 'PED-2026-12345';
const contact: CheckoutContactDto = {
  fullName: 'Checkout Integration',
  documentType: 'DNI',
  documentNumber: '12345678',
  phone: '999999999',
  email: 'checkout-integration@example.test',
};
const salesOrder = (estado: SalesOrder['estado'], pedidoId = externalOrderId): SalesOrder => ({
  pedidoId,
  estado,
  total: { amount: 355, currency: 'PEN' },
  createdAt: new Date().toISOString(),
  ...(estado === 'ANULADO' ? { failureCode: 'PAGO_NO_COMPLETADO' } : {}),
});

describe('Checkout order PostgreSQL 16 integration (Sales MOCK)', () => {
  let prisma: PrismaService;
  let quotes: QuotesService;
  let service: CheckoutService;
  let gateway: jest.Mocked<Pick<MarketplaceGateway,
    'createOrder' | 'getOrder' | 'getOrderByIdempotencyKey'>>;
  let cartA: string;
  let cartB: string;

  async function createCart(customerId: string): Promise<string> {
    const cart = await prisma.cart.create({
      data: { customerId, state: CartState.ACTIVE, version: 8 },
    });
    return cart.id;
  }

  async function seedPreparedOperation(
    customerId = customerA,
    cartId = cartA,
    operationIdempotencyKey = preparationKey,
  ) {
    return prisma.checkoutOperation.create({
      data: {
        customerId,
        cartId,
        idempotencyKey: operationIdempotencyKey,
        requestFingerprint: 'a'.repeat(64),
        state: CheckoutOperationState.PREPARED,
        preparedQuoteId: 'Q-CHECKOUT-INTEGRATION',
        preparedCartVersion: 8,
        preparedAddressId: 'ADR-CHECKOUT-INTEGRATION',
        preparedExpiresAt: new Date(Date.now() + 5 * 60_000),
        preparedTotalAmount: new Prisma.Decimal(355),
        preparedTotalCurrency: 'PEN',
        preparedLines: [{ sku: 'CHECKOUT-INTEGRATION-SKU', quantity: 1 }],
        revalidatedAt: new Date(),
      },
    });
  }

  async function clean(): Promise<void> {
    if (!prisma) return;
    const owners = [customerA, customerB];
    await prisma.checkoutOperation.deleteMany({ where: { customerId: { in: owners } } });
    await prisma.cartItem.deleteMany({ where: { cart: { customerId: { in: owners } } } });
    await prisma.cart.deleteMany({ where: { customerId: { in: owners } } });
  }

  function submit(customerId: string, operationId: string, key = orderKey) {
    return service.createOrder(customerId, { checkoutOperationId: operationId, contact }, key);
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    quotes = new QuotesService();
    gateway = {
      createOrder: jest.fn(),
      getOrder: jest.fn(),
      getOrderByIdempotencyKey: jest.fn(),
    };
    service = new CheckoutService(prisma, gateway as unknown as MarketplaceGateway, quotes);
  });

  beforeEach(async () => {
    await clean();
    jest.resetAllMocks();
    gateway.createOrder.mockResolvedValue(salesOrder('CREADO'));
    gateway.getOrderByIdempotencyKey.mockResolvedValue(salesOrder('CREADO'));
    gateway.getOrder.mockResolvedValue(salesOrder('CREADO'));
    cartA = await createCart(customerA);
    cartB = await createCart(customerB);
  });

  afterAll(async () => {
    await clean();
    await prisma?.$disconnect();
  });

  it('runs against PostgreSQL 16', async () => {
    const rows = await prisma.$queryRaw<Array<{ server_version: string }>>`SHOW server_version`;
    expect(rows[0]?.server_version).toMatch(/^16\./);
  });

  it('persists SUBMITTED and recovers CREADO without storing contact or treating it as success', async () => {
    const operation = await seedPreparedOperation();
    const created = salesOrder('CREADO');
    gateway.createOrder.mockResolvedValue(created);
    gateway.getOrder.mockResolvedValue(created);

    const result = await submit(customerA, operation.id);
    const persisted = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operation.id } });

    expect(result.status).toBe(202);
    expect(result.data).toMatchObject({ state: 'SUBMITTED', orderState: 'CREADO', orderId: created.pedidoId });
    expect(persisted).toMatchObject({
      customerId: customerA,
      cartId: cartA,
      state: CheckoutOperationState.SUBMITTED,
      orderIdempotencyKey: orderKey,
      externalOrderId: created.pedidoId,
    });
    expect(persisted.requestFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(persisted)).not.toContain(contact.email);
    expect(JSON.stringify(persisted)).not.toContain(contact.documentNumber);
    expect(gateway.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      customerId: customerA,
      checkoutOperationId: operation.id,
      idempotencyKey: orderKey,
    }));
    expect(gateway.getOrder).toHaveBeenCalledWith(created.pedidoId, undefined);

    const status = await service.getOperation(customerA, operation.id);
    expect(status).toMatchObject({
      status: 202,
      data: {
        state: 'SUBMITTED',
        order: { orderId: created.pedidoId, state: 'CREADO', total: created.total },
      },
    });
    expect((await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operation.id } })).state)
      .toBe(CheckoutOperationState.SUBMITTED);
    expect(gateway.createOrder).toHaveBeenCalledTimes(1);
    expect(gateway.getOrderByIdempotencyKey).not.toHaveBeenCalled();
  });

  it('marks an operation SUCCEEDED only after the persisted order lookup confirms PAGADO', async () => {
    const operation = await seedPreparedOperation();
    const paid = salesOrder('PAGADO');
    gateway.createOrder.mockResolvedValue(salesOrder('CREADO'));
    gateway.getOrder.mockResolvedValue(paid);

    const result = await submit(customerA, operation.id);
    const row = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operation.id } });
    expect(result.status).toBe(200);
    expect(result.data).toMatchObject({ state: 'SUCCEEDED', orderState: 'PAGADO', orderId: paid.pedidoId });
    expect(row).toMatchObject({
      state: CheckoutOperationState.SUCCEEDED,
      externalOrderId: paid.pedidoId,
      orderIdempotencyKey: orderKey,
    });
    const status = await service.getOperation(customerA, operation.id);
    expect(status).toMatchObject({
      status: 200,
      data: { state: 'SUCCEEDED', order: { orderId: paid.pedidoId, state: 'PAGADO' } },
    });
  });

  it('retries the G2-mode order claim with the persisted total CAS', async () => {
    const operation = await seedPreparedOperation();
    const g2Quote = {
      destination: { street: 'Synthetic test street', district: 'Synthetic district' },
      lines: [{ sku: 'CHECKOUT-INTEGRATION-SKU', quantity: 1 }],
      amount: 8,
      currency: 'PEN',
      estimatedDays: 2,
      quotedAt: '2026-12-05T01:00:00.000Z',
    };
    await prisma.checkoutOperation.update({
      where: { id: operation.id },
      data: {
        preparedTotalAmount: new Prisma.Decimal(87.9),
        preparedLines: [{ sku: 'CHECKOUT-INTEGRATION-SKU', quantity: 1, productId: 'PRODUCT-1', unitPrice: { amount: 79.9, currency: 'PEN' } }],
        preparedQuoteSnapshot: {
          subtotal: { amount: 79.9, currency: 'PEN' },
          discount: { amount: 0, currency: 'PEN' },
          shipping: { amount: 8, currency: 'PEN', estimatedDays: 2 },
          shippingSource: 'G2_REAL',
          g2ShippingQuote: g2Quote,
        },
      },
    });
    const created = { ...salesOrder('CREADO'), total: { amount: 87.9, currency: 'PEN' as const } };
    gateway.createOrder.mockResolvedValue(created);
    gateway.getOrder.mockResolvedValue(created);
    Object.assign(gateway, {
      usesRealG2ShippingQuotes: jest.fn().mockReturnValue(true),
      requoteG2Shipping: jest.fn().mockResolvedValue({
        ...g2Quote,
        quotedAt: '2026-12-05T01:05:00.000Z',
      }),
    });

    const updateMany = prisma.checkoutOperation.updateMany.bind(prisma.checkoutOperation);
    let claimAttempts = 0;
    const claimDiagnostics: unknown[] = [];
    const simulateFirstClaimLoss = async (args: Parameters<typeof updateMany>[0]) => {
      if (args.data.state === CheckoutOperationState.SUBMITTED) {
        claimAttempts += 1;
        if (claimAttempts === 1) {
          claimDiagnostics.push({ where: args.where, simulatedCount: 0 });
          return { count: 0 };
        }
        const claimWhere = args.where ?? {};
        const whereWithoutTotal = { ...claimWhere };
        delete whereWithoutTotal.preparedTotalAmount;
        const [persistedBefore, matchesWithTotalBefore, matchesWithoutTotalBefore] = await Promise.all([
          prisma.checkoutOperation.findUnique({
            where: { id: operation.id },
            select: { id: true, customerId: true, state: true, preparedTotalAmount: true },
          }),
          prisma.checkoutOperation.count({ where: claimWhere }),
          prisma.checkoutOperation.count({ where: whereWithoutTotal }),
        ]);
        const result = await updateMany(args);
        const persistedAfter = await prisma.checkoutOperation.findUnique({
          where: { id: operation.id },
          select: { id: true, customerId: true, state: true, preparedTotalAmount: true },
        });
        claimDiagnostics.push({
          where: claimWhere,
          actualCount: result.count,
          matchesWithTotalBefore,
          matchesWithoutTotalBefore,
          persistedBefore,
          persistedAfter,
        });
        return result;
      }
      return updateMany(args);
    };
    const updateManySpy = jest.spyOn(prisma.checkoutOperation, 'updateMany');
    updateManySpy.mockImplementation(simulateFirstClaimLoss as unknown as typeof updateMany);
    try {
      let result: Awaited<ReturnType<CheckoutService['createOrder']>>;
      try {
        result = await service.createOrder(
          customerA,
          { checkoutOperationId: operation.id, contact },
          orderKey,
          undefined,
          'synthetic-customer-token',
        );
      } catch {
        throw new Error(`order claim diagnostics: ${JSON.stringify({ claimAttempts, claimDiagnostics })}`);
      }

      expect(result.status).toBe(202);
      expect(claimAttempts).toBe(2);
      expect(claimDiagnostics[1]).toMatchObject({
        where: {
        id: operation.id,
        customerId: customerA,
        state: CheckoutOperationState.PREPARED,
        preparedTotalAmount: 87.9,
        },
        actualCount: 1,
        matchesWithTotalBefore: 1,
        matchesWithoutTotalBefore: 1,
        persistedBefore: expect.objectContaining({ state: CheckoutOperationState.PREPARED }),
        persistedAfter: expect.objectContaining({ state: CheckoutOperationState.SUBMITTED }),
      });
      expect(gateway.createOrder).toHaveBeenCalledTimes(1);
      expect(await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operation.id } }))
        .toMatchObject({ state: CheckoutOperationState.SUBMITTED, externalOrderId: created.pedidoId });
    } finally {
      updateManySpy.mockRestore();
    }
  });

  it('returns 409 for a persisted terminal failure when createdAt is ahead of the JS clock', async () => {
    const operation = await seedPreparedOperation();
    const createdAt = new Date(Date.now() + 1_000);
    await prisma.checkoutOperation.update({
      where: { id: operation.id },
      data: { createdAt },
    });
    gateway.getOrder.mockResolvedValue(salesOrder('ANULADO'));

    const result = await submit(customerA, operation.id);
    expect(result.data).toMatchObject({ state: 'FAILED', failureCode: 'PAGO_NO_COMPLETADO' });
    const persisted = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operation.id } });
    expect(persisted.completedAt!.getTime()).toBeGreaterThanOrEqual(createdAt.getTime());
    await expect(service.getOperation(customerA, operation.id)).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'PAGO_NO_COMPLETADO' } },
    });
  });

  it('keeps an uncertain Sales creation recoverable with the same key after a service restart', async () => {
    const operation = await seedPreparedOperation();
    gateway.createOrder
      .mockRejectedValueOnce({ status: 503, code: 'SALES_UNAVAILABLE' })
      .mockResolvedValueOnce(salesOrder('CREADO'));

    await expect(submit(customerA, operation.id)).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'ORDER_CREATION_PENDING' } },
    });
    const pending = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operation.id } });
    expect(pending.state).toBe(CheckoutOperationState.SUBMITTED);
    expect(pending.orderIdempotencyKey).toBe(orderKey);
    expect(pending.externalOrderId).toBeNull();

    service = new CheckoutService(prisma, gateway as unknown as MarketplaceGateway, quotes);
    const recovered = await submit(customerA, operation.id);
    expect(recovered.status).toBe(202);
    expect(gateway.createOrder).toHaveBeenNthCalledWith(1, expect.objectContaining({ idempotencyKey: orderKey }));
    expect(gateway.createOrder).toHaveBeenNthCalledWith(2, expect.objectContaining({ idempotencyKey: orderKey }));
    expect(await prisma.checkoutOperation.count({ where: { customerId: customerA } })).toBe(1);
    expect(await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operation.id } })).toMatchObject({
      state: CheckoutOperationState.SUBMITTED,
      orderIdempotencyKey: orderKey,
      externalOrderId,
    });
    await expect(submit(customerA, operation.id)).resolves.toMatchObject({ status: 202 });
    expect(gateway.createOrder).toHaveBeenCalledTimes(2);
  });

  it('does not expose another owner operation and does not call Sales on unauthorized access', async () => {
    const operation = await seedPreparedOperation(customerA, cartA);
    await expect(service.getOperation(customerB, operation.id)).rejects.toMatchObject({
      response: { error: { code: 'OPERATION_NOT_FOUND' } },
    });
    await expect(submit(customerB, operation.id)).rejects.toMatchObject({
      response: { error: { code: 'OPERATION_NOT_FOUND' } },
    });
    expect(gateway.getOrder).not.toHaveBeenCalled();
    expect(gateway.getOrderByIdempotencyKey).not.toHaveBeenCalled();
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it('rejects a second operation claiming the same owner-scoped Sales idempotency key', async () => {
    const first = await seedPreparedOperation();
    const second = await seedPreparedOperation(customerA, cartA, '77777777-7777-4777-8777-777777777777');

    await submit(customerA, first.id);
    await expect(submit(customerA, second.id)).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'IDEMPOTENCY_KEY_REUSED' } },
    });
    expect((await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: second.id } })).state)
      .toBe(CheckoutOperationState.PREPARED);
  });

  it('serializes concurrent submissions to one persisted state and uses the same provider key', async () => {
    const operation = await seedPreparedOperation();
    const results = await Promise.all(Array.from({ length: 6 }, () => submit(customerA, operation.id)));

    expect(results.every((result) => result.status === 202 && result.data.state === 'SUBMITTED')).toBe(true);
    expect(await prisma.checkoutOperation.count({ where: { customerId: customerA } })).toBe(1);
    expect(gateway.createOrder).toHaveBeenCalled();
    expect(gateway.createOrder.mock.calls.every(([input]) => input.idempotencyKey === orderKey)).toBe(true);
    const row = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operation.id } });
    expect(row).toMatchObject({
      state: CheckoutOperationState.SUBMITTED,
      orderIdempotencyKey: orderKey,
      externalOrderId,
    });
  });

  it('rolls back an interrupted database transaction without changing the order state', async () => {
    const operation = await seedPreparedOperation();
    await expect(prisma.$transaction(async (tx) => {
      await tx.checkoutOperation.update({
        where: { id: operation.id },
        data: { state: CheckoutOperationState.SUBMITTED, orderIdempotencyKey: orderKey },
      });
      throw new Error('CHECKOUT_ORDER_FORCE_ROLLBACK');
    })).rejects.toThrow('CHECKOUT_ORDER_FORCE_ROLLBACK');

    const persisted = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operation.id } });
    expect(persisted.state).toBe(CheckoutOperationState.PREPARED);
    expect(persisted.orderIdempotencyKey).toBeNull();
  });
});
