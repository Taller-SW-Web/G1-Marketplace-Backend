import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CheckoutOperationState } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersService } from './orders.service';
import type { OrderDetail, OrdersProvider } from './orders.types';

describe('buyer-authorized order detail', () => {
  const orderId = 'PED-2026-00001';
  const customerId = 'customer-a';
  const token = 'buyer-session';
  const summary: OrderDetail = {
    orderId, state: 'PAGADO', total: { amount: 91.9, currency: 'PEN' }, createdAt: '2026-12-08T12:00:00Z',
  };
  const subtotal = { amount: 89.9, currency: 'PEN' };
  const discount = { amount: 10, currency: 'PEN' };
  const shipping = { amount: 12, currency: 'PEN' };
  const getForCustomer = jest.fn();
  const findFirst = jest.fn();
  const orders = new OrdersService(
    new ConfigService({ ORDERS_SOURCE: 'real', NODE_ENV: 'development' }),
    { getForCustomer } as unknown as OrdersProvider,
    { checkoutOperation: { findFirst } } as unknown as PrismaService,
  );

  beforeEach(() => {
    getForCustomer.mockReset().mockResolvedValue(summary);
    findFirst.mockReset().mockResolvedValue({ preparedQuoteSnapshot: { subtotal, discount, shipping } });
  });

  it('uses only a reconciled successful checkout for the authorized customer and order', async () => {
    await expect(orders.getOrderDetail(customerId, orderId, token)).resolves.toEqual({
      ...summary, payment: { subtotal: 89.9, discount: 10, shipping: 12 },
    });
    expect(getForCustomer).toHaveBeenCalledWith(orderId, token, customerId);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { customerId, externalOrderId: orderId, state: CheckoutOperationState.SUCCEEDED },
    }));
  });

  it('prefers the historical payment returned by Ventas', async () => {
    const order = { ...summary, payment: { subtotal: 79.9, discount: 0, shipping: 12 } };
    getForCustomer.mockResolvedValue(order);
    await expect(orders.getOrderDetail(customerId, orderId, token)).resolves.toEqual(order);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it.each([null, { preparedQuoteSnapshot: { subtotal, discount, shipping: { ...shipping, amount: 15 } } },
    { preparedQuoteSnapshot: { subtotal, discount, shipping: { ...shipping, currency: 'USD' } } }])(
    'retains the total for an older order with unusable checkout data', async (checkout) => {
      findFirst.mockResolvedValue(checkout);
      await expect(orders.getOrderDetail(customerId, orderId, token)).resolves.toEqual(summary);
    },
  );

  it('does not expose a stored checkout snapshot to another customer', async () => {
    await expect(orders.getOrderDetail(customerId, orderId, token)).resolves.toMatchObject({
      payment: { subtotal: 89.9, discount: 10, shipping: 12 },
    });
    findFirst.mockClear();
    getForCustomer.mockRejectedValueOnce(new ForbiddenException());
    await expect(orders.getOrderDetail('customer-b', orderId, 'other-buyer-session'))
      .rejects.toHaveProperty('status', 403);
    expect(getForCustomer).toHaveBeenLastCalledWith(orderId, 'other-buyer-session', 'customer-b');
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('does not read checkout if Ventas denies the buyer or returns a different order', async () => {
    getForCustomer.mockRejectedValueOnce(new ForbiddenException());
    getForCustomer.mockResolvedValueOnce({ ...summary, orderId: 'PED-2026-00002' });
    await expect(orders.getOrderDetail(customerId, orderId, token)).rejects.toHaveProperty('status', 403);
    await expect(orders.getOrderDetail(customerId, orderId, token)).rejects.toHaveProperty('status', 404);
    expect(findFirst).not.toHaveBeenCalled();
  });
});
