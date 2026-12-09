import { ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CartService } from './cart.service';
import type { PrismaService } from '../prisma/prisma.service';

/** El carrito solo guarda precios confirmados: no existe un precio de respaldo. */
describe('CartService - alta de ítems con precio confirmado', () => {
  const cart = { id: 'cart-1', version: 1, currency: 'PEN', state: 'ACTIVE', customerId: null, anonymousSessionHash: 'sess-1' };
  const quote = async () => ({ amount: 259, currency: 'PEN' as const, version: 7 });
  let tx: any;
  let service: CartService;

  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      cart: {
        findFirst: jest.fn().mockResolvedValue({ ...cart, items: [] }),
        update: jest.fn().mockImplementation(async () => ({
          ...cart,
          version: 2,
          items: [{ sku: 'ADI-IG7760-42', quantity: 1, unitPriceSnapshot: new Prisma.Decimal(259), priceVersion: '7' }],
        })),
      },
      cartItem: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    service = new CartService({} as PrismaService);
  });

  it('crea la línea con el precio y la versión confirmados', async () => {
    const result = await service.addItemInTransaction(tx, { sessionHash: 'sess-1', sku: 'ADI-IG7760-42', quantity: 1 }, quote);

    const data = tx.cartItem.create.mock.calls[0][0].data;
    expect(Number(data.unitPriceSnapshot)).toBe(259);
    expect(data.priceVersion).toBe('7');
    expect(result.code).toBe('ITEM_CREATED');
    expect(result.data.items[0].unitPrice).toEqual({ amount: 259, currency: 'PEN', version: 7 });
  });

  it('NO crea la línea si no hay precio confirmado (sin precio de respaldo)', async () => {
    const attempt = service.addItemInTransaction(tx, { sessionHash: 'sess-1', sku: 'ADI-IG7760-42', quantity: 1 });

    await expect(attempt).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(attempt).rejects.toMatchObject({ response: { code: 'COMMERCE_DATA_UNAVAILABLE' } });
    expect(tx.cartItem.create).not.toHaveBeenCalled();
  });

  it('al incrementar una línea existente actualiza el precio si hay cotización', async () => {
    tx.cartItem.findUnique.mockResolvedValue({ id: 'item-1', quantity: 1 });

    await service.addItemInTransaction(tx, { sessionHash: 'sess-1', sku: 'ADI-IG7760-42', quantity: 1 }, quote);

    const data = tx.cartItem.update.mock.calls[0][0].data;
    expect(data.quantity).toBe(2);
    expect(Number(data.unitPriceSnapshot)).toBe(259);
  });

  it('al incrementar una línea existente sin cotización conserva el último precio confirmado', async () => {
    tx.cartItem.findUnique.mockResolvedValue({ id: 'item-1', quantity: 1 });

    await service.addItemInTransaction(tx, { sessionHash: 'sess-1', sku: 'ADI-IG7760-42', quantity: 1 });

    const data = tx.cartItem.update.mock.calls[0][0].data;
    expect(data.quantity).toBe(2);
    expect(data.unitPriceSnapshot).toBeUndefined();
  });

  it('persiste productId real al crear la línea y lo completa al incrementar si faltaba', async () => {
    const productId = '32a4172c-81b2-b643-1d0f-ae66f627f2ef';
    await service.addItemInTransaction(
      tx,
      { sessionHash: 'sess-1', sku: 'ADI-IG7760-42', productId, quantity: 1 },
      quote,
    );

    expect(tx.cartItem.create.mock.calls[0][0].data).toMatchObject({
      sku: 'ADI-IG7760-42',
      productId,
    });

    tx.cartItem.findUnique.mockResolvedValue({ id: 'item-1', quantity: 1, productId: null });
    await service.addItemInTransaction(
      tx,
      { sessionHash: 'sess-1', sku: 'ADI-IG7760-42', productId, quantity: 1 },
      quote,
    );

    expect(tx.cartItem.update.mock.calls[0][0].data).toMatchObject({
      quantity: 2,
      productId,
    });
  });
});
