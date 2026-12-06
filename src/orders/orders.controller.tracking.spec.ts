import { ConfigService } from '@nestjs/config';
import { OrdersController } from './orders.controller';

describe('OrdersController tracking pending response', () => {
  it('maps no dispatched G2 record to 202 TRACKING_NOT_READY without caching', async () => {
    const controller = new OrdersController(
      { getMyOrderTracking: jest.fn().mockResolvedValue(null) } as never,
      new ConfigService({}),
      {} as never,
    );
    const response = { setHeader: jest.fn(), status: jest.fn() };
    const request = { headers: { authorization: 'Bearer user-session-fixture' }, user: { sub: 'buyer-fixture' } };
    await expect(controller.getTracking(request as never, 'PED-FIXTURE-1', response)).resolves.toEqual({
      error: { code: 'TRACKING_NOT_READY' },
    });
    expect(response.status).toHaveBeenCalledWith(202);
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });
});
