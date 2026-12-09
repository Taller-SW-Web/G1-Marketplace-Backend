import { BadRequestException, HttpException } from '@nestjs/common';
import { OrdersController } from './orders.controller';

describe('OrdersController reorder contract', () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const key = '33333333-3333-4333-8333-333333333333';
  const reorder = { reorder: jest.fn(), preview: jest.fn() };
  let controller: OrdersController;

  beforeEach(() => {
    reorder.reorder.mockReset().mockResolvedValue({ data: { cartId: 'cart-1', version: 2, added: [], adjustments: [] } });
    controller = new OrdersController({} as never, {} as never, reorder as never);
  });

  it('preserves the rate limit status and Retry-After on preview', async () => {
    const error = new HttpException({ error: { code: 'SALES_RATE_LIMITED', retryAfterSeconds: 18 } }, 429);
    reorder.preview.mockRejectedValueOnce(error);
    const response = { setHeader: jest.fn() };
    const request = { user: { sub: customerId }, headers: { authorization: 'Bearer test-token' } };

    await expect(controller.previewReorder(request as never, 'PED-2026-00981', response)).rejects.toBe(error);
    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', '18');
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it('requires the authenticated customer, empty body, and UUIDv4 idempotency key', async () => {
    const request = {
      user: { sub: customerId },
      headers: { authorization: 'Bearer test-token', 'idempotency-key': key },
    };
    await controller.reorder(request as never, 'PED-2026-00981', {});
    expect(reorder.reorder).toHaveBeenCalledWith(customerId, 'PED-2026-00981', key, 'test-token');
    await expect(controller.reorder(request as never, 'PED-2026-00981', { sku: 'A' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.reorder({ ...request, headers: { ...request.headers, 'idempotency-key': 'bad' } } as never,
      'PED-2026-00981', undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.reorder({ ...request, headers: { authorization: 'Bearer test-token' } } as never,
      'PED-2026-00981', undefined)).rejects.toBeInstanceOf(BadRequestException);
  });
});
