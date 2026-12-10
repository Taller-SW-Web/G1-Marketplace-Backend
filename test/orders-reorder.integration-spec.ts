import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { CartState, Prisma } from '@prisma/client';
import { validateTestDatabase } from '../scripts/test-database';
import { CartService } from '../src/cart/cart.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { OrdersService } from '../src/orders/orders.service';
import { ReorderService } from '../src/orders/reorder.service';
import { ReorderCommerceProvider } from '../src/orders/reorder.types';

if (process.env.H3_ALLOW_TEST_DATABASE_WRITES !== 'true') throw new Error('Database writes are disabled');
const databaseUrl = validateTestDatabase({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL });
if (process.env.NODE_ENV !== 'test' || process.env.DATABASE_URL !== databaseUrl) {
  throw new Error('Use an isolated integration database');
}

describe('F-031 reorder PostgreSQL integration (synthetic order/catalog providers)', () => {
  let prisma: PrismaService;
  let cart: CartService;
  let service: ReorderService;
  let customerId: string;
  let orderId: string;
  let idempotencyKey: string;
  let orderProvider: { getOrderForReorder: jest.Mock };
  let commerce: { checkSku: jest.Mock };
  const skuA = 'REORDER-IT-A';
  const productId = '12345678-1234-1234-1234-123456789abc';
  const skuB = 'REORDER-IT-B';
  const order = () => ({
    orderId,
    state: 'PAGADO',
    total: { amount: 90, currency: 'PEN' },
    createdAt: '2026-11-01T10:00:00.000Z',
    lines: [
      { sku: skuA, productId, description: 'synthetic A', quantity: 2, unitPrice: { amount: 20, currency: 'PEN' } },
      { sku: skuB, description: 'synthetic B', quantity: 1, unitPrice: { amount: 10, currency: 'PEN' } },
    ],
  });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    cart = new CartService(prisma);
  });

  beforeEach(async () => {
    customerId = randomUUID();
    orderId = `PED-IT-${randomUUID()}`;
    idempotencyKey = randomUUID();
    await prisma.cart.create({ data: { customerId, state: CartState.ACTIVE, version: 1 } });
    orderProvider = { getOrderForReorder: jest.fn().mockResolvedValue(order()) };
    commerce = { checkSku: jest.fn(async ({ sku }: { sku: string }) => sku === skuA
      ? { status: 'AVAILABLE', maxAdditionalQuantity: 10, quote: { amount: 42.5, currency: 'PEN', version: 7 } }
      : { status: 'OUT_OF_STOCK' }) };
    const config = { get: jest.fn((name: string, fallback?: unknown) => ({
      REORDER_ENABLED: true, REORDER_SOURCE: 'mock', NODE_ENV: 'test', ORDERS_SOURCE: 'mock',
    } as Record<string, unknown>)[name] ?? fallback) };
    service = new ReorderService(prisma, orderProvider as unknown as OrdersService, cart, config as never,
      commerce as unknown as ReorderCommerceProvider);
  });

  afterEach(async () => {
    await prisma.cartReorderOperation.deleteMany({ where: { customerId } });
    await prisma.cartItem.deleteMany({ where: { cart: { customerId } } });
    await prisma.cart.deleteMany({ where: { customerId } });
  });

  afterAll(async () => prisma.$disconnect());

  it('writes only the selected quantity at the current price and persists a replayable receipt', async () => {
    const selection = [{ sku: skuA, quantity: 3, unitPrice: { amount: 42.5, currency: 'PEN' } }];
    const [result, retry] = await Promise.all([
      service.reorder(customerId, orderId, idempotencyKey, 'synthetic-token', selection),
      service.reorder(customerId, orderId, idempotencyKey, 'synthetic-token', selection),
    ]);

    expect(retry).toEqual(result);
    const items = await prisma.cartItem.findMany({ where: { cartId: result.data.cartId } });
    expect(items.map(item => [item.sku, item.productId, item.quantity, Number(item.unitPriceSnapshot)]))
      .toEqual([[skuA, productId, 3, 42.5]]);
    expect(await prisma.cartReorderOperation.count({ where: { customerId, externalOrderId: orderId } })).toBe(1);
  });

  it('serializes same-key retries and preserves a durable owner-scoped receipt', async () => {
    const [first, retry] = await Promise.all([
      service.reorder(customerId, orderId, idempotencyKey, 'synthetic-token'),
      service.reorder(customerId, orderId, idempotencyKey, 'synthetic-token'),
    ]);
    expect(retry).toEqual(first);
    expect(first.data.added).toEqual([{ sku: skuA, quantity: 2 }]);
    expect(first.data.adjustments).toEqual([{ sku: skuB, reason: 'OUT_OF_STOCK' }]);
    expect(first.data.version).toBe(2);
    const item = await prisma.cartItem.findUnique({ where: { cartId_sku: { cartId: first.data.cartId, sku: skuA } } });
    expect(item?.quantity).toBe(2);
    expect(Number(item?.unitPriceSnapshot)).toBe(42.5);
    expect(item?.priceVersion).toBe('7');
    expect(await prisma.cartReorderOperation.count({ where: { customerId, externalOrderId: orderId } })).toBe(1);
    expect(await prisma.cartReorderOperation.findUnique({ where: {
      customerId_externalOrderId_idempotencyKey: { customerId: randomUUID(), externalOrderId: orderId, idempotencyKey },
    } })).toBeNull();

    await expect(prisma.cartReorderOperation.create({ data: {
      externalOrderId: orderId, customerId, idempotencyKey, cartId: first.data.cartId,
      result: first.data as unknown as Prisma.InputJsonValue,
    } })).rejects.toBeDefined();
    await expect(prisma.cartReorderOperation.create({ data: {
      externalOrderId: `${orderId}-invalid-key`, customerId, idempotencyKey: 'not-a-v4-key',
      cartId: first.data.cartId, result: first.data as unknown as Prisma.InputJsonValue,
    } })).rejects.toBeDefined();
    await expect(prisma.cart.delete({ where: { id: first.data.cartId } })).rejects.toBeDefined();

    const nextIntent = await service.reorder(customerId, orderId, randomUUID(), 'synthetic-token');
    expect(nextIntent.data.added).toEqual([{ sku: skuA, quantity: 2 }]);
    expect(await prisma.cartItem.findUnique({ where: { cartId_sku: { cartId: first.data.cartId, sku: skuA } } }))
      .toMatchObject({ quantity: 4 });
    expect(await prisma.cartReorderOperation.count({ where: { customerId, externalOrderId: orderId } })).toBe(2);
  });

  it('replays a committed receipt when the order provider is unavailable on retry', async () => {
    const first = await service.reorder(customerId, orderId, idempotencyKey, 'synthetic-token');
    orderProvider.getOrderForReorder.mockRejectedValueOnce(new Error('synthetic provider outage'));

    const retry = await service.reorder(customerId, orderId, idempotencyKey, 'synthetic-token');

    expect(retry).toEqual(first);
    expect(orderProvider.getOrderForReorder).toHaveBeenCalledTimes(1);
    expect(commerce.checkSku).toHaveBeenCalledTimes(2);
    expect(await prisma.cartReorderOperation.count({ where: { customerId, externalOrderId: orderId } })).toBe(1);
    const item = await prisma.cartItem.findUnique({ where: { cartId_sku: { cartId: first.data.cartId, sku: skuA } } });
    expect(item?.quantity).toBe(2);
  });

  it('performs no cart mutation when the authorized order provider rejects a foreign order', async () => {
    orderProvider.getOrderForReorder.mockRejectedValueOnce(new Error('ORDER_NOT_AVAILABLE'));
    await expect(service.reorder(customerId, orderId, idempotencyKey, 'synthetic-token')).rejects.toThrow('ORDER_NOT_AVAILABLE');
    expect(await prisma.cartItem.count({ where: { cart: { customerId } } })).toBe(0);
    expect(await prisma.cartReorderOperation.count({ where: { customerId } })).toBe(0);
    expect(await prisma.cart.findFirst({ where: { customerId, state: CartState.ACTIVE } })).toMatchObject({ version: 1 });
  });

  it('rolls back earlier item writes and the receipt if a later cart item write fails', async () => {
    commerce.checkSku.mockResolvedValue({
      status: 'AVAILABLE', maxAdditionalQuantity: 10, quote: { amount: 20, currency: 'PEN', version: 7 },
    });
    const original = cart.addItemInTransaction.bind(cart);
    let calls = 0;
    jest.spyOn(cart, 'addItemInTransaction').mockImplementation(async (...args) => {
      calls += 1;
      if (calls === 2) throw new Error('synthetic transaction abort');
      return original(...args);
    });
    await expect(service.reorder(customerId, orderId, idempotencyKey, 'synthetic-token')).rejects.toThrow('synthetic transaction abort');
    expect(await prisma.cartItem.count({ where: { cart: { customerId } } })).toBe(0);
    expect(await prisma.cartReorderOperation.count({ where: { customerId } })).toBe(0);
    expect(await prisma.cart.findFirst({ where: { customerId, state: CartState.ACTIVE } })).toMatchObject({ version: 1 });
  });
});
