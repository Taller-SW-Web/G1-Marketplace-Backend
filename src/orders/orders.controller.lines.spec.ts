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
    const line = { sku: 'SKU-A', quantity: 2 };
    const salesLine = { ...line, productId: '32a4172c-81b2-b643-1d0f-ae66f627f2ef' };
    orders.getOrderForReorder.mockResolvedValue({ orderId: 'PED-2026-00981', lines: [salesLine], email: 'private@example.test' });
    catalog.enrich.mockResolvedValueOnce([line]);
    expect(await controller.getOrderLines(request as never, 'PED-2026-00981', response)).toEqual({ data: [line] });
    expect(orders.getOrderForReorder).toHaveBeenCalledWith(customerId, 'PED-2026-00981', 'buyer-token');
    expect(catalog.enrich).toHaveBeenCalledWith(customerId, 'PED-2026-00981', [salesLine]);
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it('does not expose another buyer’s order', async () => {
    orders.getOrderForReorder.mockRejectedValue(new NotFoundException());
    await expect(controller.getOrderLines(request as never, 'PED-2026-00981', response)).rejects.toMatchObject({ status: 404 });
    expect(catalog.enrich).not.toHaveBeenCalled();
  });
});
