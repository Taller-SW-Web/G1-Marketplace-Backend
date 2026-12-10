import { NotFoundException } from '@nestjs/common';
import { OrdersController } from './orders.controller';

describe('OrdersController historical lines', () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const request = { user: { sub: customerId }, headers: { authorization: 'Bearer buyer-token' } };
  const response = { setHeader: jest.fn() };
  const orders = { getOrderForReorder: jest.fn() };
  const catalog = { enrich: jest.fn((_customerId, _orderId, lines: unknown) => Promise.resolve(lines)) };
  const controller = new OrdersController(orders as never, {} as never, {} as never, catalog as never);

  beforeEach(() => { orders.getOrderForReorder.mockReset(); response.setHeader.mockClear(); catalog.enrich.mockClear(); });

  it('returns only lines after the buyer-authorized detail read', async () => {
    orders.getOrderForReorder.mockResolvedValue({ orderId: 'PED-2026-00981', lines: [{ sku: 'SKU-A', quantity: 2 }], email: 'private@example.test' });
    expect(await controller.getOrderLines(request as never, 'PED-2026-00981', response)).toEqual({ data: [{ sku: 'SKU-A', quantity: 2 }] });
    expect(orders.getOrderForReorder).toHaveBeenCalledWith(customerId, 'PED-2026-00981', 'buyer-token');
    expect(catalog.enrich).toHaveBeenCalledWith(customerId, 'PED-2026-00981', [{ sku: 'SKU-A', quantity: 2 }]);
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it('does not expose another buyer’s order', async () => {
    orders.getOrderForReorder.mockRejectedValue(new NotFoundException());
    await expect(controller.getOrderLines(request as never, 'PED-2026-00981', response)).rejects.toMatchObject({ status: 404 });
    expect(catalog.enrich).not.toHaveBeenCalled();
  });
});
