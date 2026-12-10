import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ReorderService } from './reorder.service';
import { CHECKOUT_G6_PIN } from '../checkout/external/g6-checkout.provider';

describe('ReorderService', () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const orderId = 'PED-2026-00981';
  const key = '22222222-2222-4222-8222-222222222222';
  const sourceOrder = {
    orderId, state: 'PAGADO', total: { amount: 10, currency: 'PEN' }, createdAt: '2026-01-01T00:00:00Z',
    lines: [
      { sku: 'SKU-A', description: 'A', quantity: 2 },
      { sku: 'SKU-B', description: 'B', quantity: 1 },
    ],
  };
  const receipt = {
    customerId,
    result: { cartId: 'cart-1', version: 2, added: [{ sku: 'SKU-A', quantity: 1 }], adjustments: [] },
  };
  const g6Config = {
    REORDER_ENABLED: 'true', REORDER_SOURCE: 'g6', NODE_ENV: 'development', ORDERS_SOURCE: 'real',
    USE_MOCKS: false, AUTH_ENABLED: 'true', G5_SALES_INTEGRATION_APPROVED: 'true',
    REORDER_G6_INTEGRATION_APPROVED: 'true', REORDER_G6_PRICE_APPROVED: 'true',
    REORDER_G6_QUANTITY_APPROVED: 'true', REORDER_G6_CONTRACT_VERSION: CHECKOUT_G6_PIN.version,
    REORDER_G6_CONTRACT_BLOB: CHECKOUT_G6_PIN.gitBlob,
  };
  let config: { get: jest.Mock };
  let prisma: {
    cartReorderOperation: { findUnique: jest.Mock };
    checkoutOperation: { findFirst: jest.Mock };
    $transaction: jest.Mock;
  };
  let orders: { getOrderForReorder: jest.Mock };
  let cart: {
    getCurrentCart: jest.Mock;
    lockOwner: jest.Mock;
    getOrCreateCart: jest.Mock;
    addItemInTransaction: jest.Mock;
  };
  let commerce: { checkSku: jest.Mock };
  let service: ReorderService;
  let saveReceipt: jest.Mock;

  beforeEach(() => {
    saveReceipt = jest.fn();
    const tx = {
      cartReorderOperation: { findUnique: jest.fn().mockResolvedValue(null), create: saveReceipt },
      cart: { findUnique: jest.fn().mockResolvedValue({ id: 'cart-1', version: 2 }) },
    };
    config = { get: jest.fn((name: string, fallback?: unknown) => ({
      REORDER_ENABLED: true,
      REORDER_SOURCE: 'mock',
      NODE_ENV: 'test',
      ORDERS_SOURCE: 'mock',
    } as Record<string, unknown>)[name] ?? fallback) };
    prisma = {
      cartReorderOperation: { findUnique: jest.fn().mockResolvedValue(null) },
      checkoutOperation: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((callback: (transaction: unknown) => unknown) => callback(tx)),
    };
    orders = { getOrderForReorder: jest.fn().mockResolvedValue(sourceOrder) };
    cart = {
      getCurrentCart: jest.fn().mockResolvedValue({ cartId: 'cart-1', version: 1, items: [{ sku: 'SKU-A', quantity: 1 }] }),
      lockOwner: jest.fn().mockResolvedValue(undefined),
      getOrCreateCart: jest.fn().mockResolvedValue({ id: 'cart-1', version: 1, items: [] }),
      addItemInTransaction: jest.fn().mockResolvedValue(undefined),
    };
    commerce = { checkSku: jest.fn(async ({ sku }: { sku: string }) => sku === 'SKU-A'
      ? { status: 'AVAILABLE', maxAdditionalQuantity: 3, quote: { amount: 25, currency: 'PEN', version: 7 } }
      : { status: 'OUT_OF_STOCK' }) };
    service = new ReorderService(prisma as never, orders as never, cart as never, config as never, commerce as never);
  });

  it.each(['PAGADO', 'ANULADO'])('previews live availability for a %s order without writing', async (state) => {
    orders.getOrderForReorder.mockResolvedValueOnce({ ...sourceOrder, state });
    const { data } = await service.preview(customerId, orderId, 'fixture-token');
    expect(data).toEqual([
      expect.objectContaining({ sku: 'SKU-A', status: 'AVAILABLE', maxQuantity: 98, unitPrice: { amount: 25, currency: 'PEN' } }),
      expect.objectContaining({ sku: 'SKU-B', status: 'OUT_OF_STOCK' }),
    ]);
    expect(commerce.checkSku).toHaveBeenCalledWith({ sku: 'SKU-A', requestedQuantity: 1, currentQuantity: 1 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('sums repeated SKU quantities and checks their availability once', async () => {
    orders.getOrderForReorder.mockResolvedValueOnce({
      orderId, state: 'PAGADO', lines: [
        { sku: 'SKU-A', quantity: 3, description: 'Polo' },
        { sku: 'SKU-B', quantity: 1 },
        { sku: 'SKU-A', quantity: 2 },
      ],
    });
    const { data } = await service.preview(customerId, orderId, 'fixture-token');
    expect(data).toEqual([
      expect.objectContaining({ sku: 'SKU-A', quantity: 5, description: 'Polo' }),
      expect.objectContaining({ sku: 'SKU-B', quantity: 1 }),
    ]);
    expect(commerce.checkSku).toHaveBeenCalledTimes(2);
  });

  it.each(['PAGADO', 'ANULADO'])('adds only the selected SKU from a %s order and safely replays it', async (state) => {
    orders.getOrderForReorder.mockResolvedValueOnce({ ...sourceOrder, state });
    const selection = [{ sku: 'SKU-A', quantity: 3, unitPrice: { amount: 25, currency: 'PEN' } }];
    const first = await service.reorder(customerId, orderId, key, 'fixture-token', selection);
    expect(first.data.added).toEqual([{ sku: 'SKU-A', quantity: 3 }]);
    expect(commerce.checkSku).toHaveBeenCalledTimes(1);
    prisma.cartReorderOperation.findUnique.mockResolvedValue(saveReceipt.mock.calls[0][0].data);
    await expect(service.reorder(customerId, orderId, key, 'fixture-token', selection)).resolves.toEqual(first);
    await expect(service.reorder(customerId, orderId, key, 'fixture-token', [{ ...selection[0], quantity: 1 }]))
      .rejects.toMatchObject({ response: { error: { code: 'REORDER_SELECTION_CONFLICT' } } });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each(['PAGADO', 'ANULADO'])('rejects a foreign SKU or changed price for a %s order', async (state) => {
    orders.getOrderForReorder.mockResolvedValue({ ...sourceOrder, state });
    const unitPrice = { amount: 20, currency: 'PEN' };
    await expect(service.reorder(customerId, orderId, key, 'fixture-token', [{ sku: 'OTHER', quantity: 1, unitPrice }]))
      .rejects.toMatchObject({ response: { error: { code: 'INVALID_REORDER_SELECTION' } } });
    await expect(service.reorder(customerId, orderId, key, 'fixture-token', [{ sku: 'SKU-A', quantity: 1, unitPrice }]))
      .rejects.toMatchObject({ response: { error: { code: 'REORDER_PRICE_CHANGED' } } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('authorizes the source order first and adds only available quantities at a current quote', async () => {
    const result = await service.reorder(customerId, orderId, key, 'fixture-token');
    expect(orders.getOrderForReorder).toHaveBeenCalledWith(customerId, orderId, 'fixture-token');
    expect(commerce.checkSku).toHaveBeenCalledWith({ sku: 'SKU-A', requestedQuantity: 2, currentQuantity: 1 });
    expect(commerce.checkSku).toHaveBeenCalledWith({ sku: 'SKU-B', requestedQuantity: 1, currentQuantity: 0 });
    expect(cart.addItemInTransaction).toHaveBeenCalledWith(
      expect.any(Object), { customerId, sku: 'SKU-A', quantity: 2 }, expect.any(Function), 3,
    );
    expect(result.data.added).toEqual([{ sku: 'SKU-A', quantity: 2 }]);
    expect(result.data.adjustments).toEqual([{ sku: 'SKU-B', reason: 'OUT_OF_STOCK' }]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each(['sales', 'checkout'] as const)('writes the product ID needed by checkout from %s', async (source) => {
    const productId = '12345678-1234-1234-1234-123456789abc';
    config.get.mockImplementation((name: string, fallback?: unknown) => (
      (g6Config as Record<string, unknown>)[name] ?? fallback
    ));
    orders.getOrderForReorder.mockResolvedValueOnce({
      orderId, state: 'PAGADO',
      lines: [{ sku: 'SKU-A', quantity: 2, ...(source === 'sales' ? { productId } : {}) }],
    });
    prisma.checkoutOperation.findFirst.mockResolvedValueOnce({ preparedLines: [{ sku: 'SKU-A', productId }] });

    await service.reorder(customerId, orderId, key, 'fixture-token', [
      { sku: 'SKU-A', quantity: 1, unitPrice: { amount: 25, currency: 'PEN' } },
    ]);

    expect(cart.addItemInTransaction).toHaveBeenCalledWith(
      expect.any(Object), { customerId, sku: 'SKU-A', productId, quantity: 1 }, expect.any(Function), 2,
    );
    if (source === 'sales') expect(prisma.checkoutOperation.findFirst).not.toHaveBeenCalled();
    else expect(prisma.checkoutOperation.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { customerId, externalOrderId: orderId, state: 'SUCCEEDED' },
    }));
  });

  it('does not inspect the cart when the source order is not owned', async () => {
    orders.getOrderForReorder.mockRejectedValueOnce(new NotFoundException());
    await expect(service.reorder(customerId, orderId, key, 'fixture-token')).rejects.toBeInstanceOf(NotFoundException);
    expect(cart.getCurrentCart).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('replays the owner-scoped receipt before checking providers or mutating the cart again', async () => {
    prisma.cartReorderOperation.findUnique.mockResolvedValueOnce(receipt);
    orders.getOrderForReorder.mockRejectedValueOnce(new ServiceUnavailableException({ error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } }));

    await expect(service.reorder(customerId, orderId, key, 'fixture-token')).resolves.toEqual({ data: receipt.result });
    expect(orders.getOrderForReorder).not.toHaveBeenCalled();
    expect(prisma.cartReorderOperation.findUnique).toHaveBeenCalledWith({ where: {
      customerId_externalOrderId_idempotencyKey: { customerId, externalOrderId: orderId, idempotencyKey: key },
    } });
    expect(commerce.checkSku).not.toHaveBeenCalled();
    expect(cart.getCurrentCart).not.toHaveBeenCalled();
    expect(cart.lockOwner).not.toHaveBeenCalled();
    expect(cart.addItemInTransaction).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects an empty source order before reading or mutating the cart or creating a receipt', async () => {
    orders.getOrderForReorder.mockResolvedValueOnce({
      orderId, state: 'PAGADO', total: { amount: 0, currency: 'PEN' }, createdAt: '2026-01-01T00:00:00Z', lines: [],
    });

    await expect(service.reorder(customerId, orderId, key, 'fixture-token')).rejects.toMatchObject({
      status: 503,
      response: { error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } },
    });
    expect(prisma.cartReorderOperation.findUnique).toHaveBeenCalledTimes(1);
    expect(cart.getCurrentCart).not.toHaveBeenCalled();
    expect(cart.lockOwner).not.toHaveBeenCalled();
    expect(cart.addItemInTransaction).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not call Ventas or commerce when the local mock gate is disabled', async () => {
    config.get.mockImplementation((name: string, fallback?: unknown) => name === 'REORDER_ENABLED' ? false : fallback);
    await expect(service.reorder(customerId, orderId, key, 'fixture-token')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(orders.getOrderForReorder).not.toHaveBeenCalled();
    expect(commerce.checkSku).not.toHaveBeenCalled();
  });

  it('uses separately approved G6 commerce after G5 authorizes the source order', async () => {
    config.get.mockImplementation((name: string, fallback?: unknown) => (g6Config as Record<string, unknown>)[name] ?? fallback);
    const result = await service.reorder(customerId, orderId, key, 'fixture-user-token');
    expect(orders.getOrderForReorder).toHaveBeenCalledWith(customerId, orderId, 'fixture-user-token');
    expect(commerce.checkSku).toHaveBeenCalledWith({ sku: 'SKU-A', requestedQuantity: 2, currentQuantity: 1 });
    expect(result.data.added).toEqual([{ sku: 'SKU-A', quantity: 2 }]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('does not mutate the cart when G6 is uncertain or returns malformed current price data', async () => {
    config.get.mockImplementation((name: string, fallback?: unknown) => (g6Config as Record<string, unknown>)[name] ?? fallback);
    commerce.checkSku.mockRejectedValueOnce(new Error('synthetic G6 timeout'));
    await expect(service.reorder(customerId, orderId, key, 'fixture-user-token')).rejects.toMatchObject({
      status: 503, response: { error: { code: 'COMMERCE_DATA_UNAVAILABLE' } },
    });
    expect(cart.addItemInTransaction).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();

    commerce.checkSku.mockReset().mockResolvedValueOnce({
      status: 'AVAILABLE', maxAdditionalQuantity: 1, quote: { amount: 0, currency: 'PEN', version: 2 },
    }).mockResolvedValue({ status: 'OUT_OF_STOCK' });
    await expect(service.reorder(customerId, orderId, key, 'fixture-user-token')).rejects.toMatchObject({
      status: 503, response: { error: { code: 'COMMERCE_DATA_UNAVAILABLE' } },
    });
    expect(cart.addItemInTransaction).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not let checkout gates alone authorize G6 recompra', async () => {
    config.get.mockImplementation((name: string, fallback?: unknown) => ({
      ...g6Config, REORDER_G6_INTEGRATION_APPROVED: 'false', CHECKOUT_G6_INTEGRATION_APPROVED: 'true',
      CHECKOUT_G6_PRICE_APPROVED: 'true', CHECKOUT_G6_QUANTITY_APPROVED: 'true',
    } as Record<string, unknown>)[name] ?? fallback);
    await expect(service.reorder(customerId, orderId, key, 'fixture-user-token')).rejects.toMatchObject({ status: 503 });
    expect(orders.getOrderForReorder).not.toHaveBeenCalled();
    expect(commerce.checkSku).not.toHaveBeenCalled();
  });
});
