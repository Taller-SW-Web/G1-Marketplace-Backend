import { ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersService } from './orders.service';
import type { OrderSummary, OrdersProvider } from './orders.types';

describe('orders shipment tracking on the Ventas summary', () => {
  const orderId = 'PED-2026-00001';
  const buyer = 'customer-a';
  const token = 'session-user-a';
  const summary: OrderSummary = {
    orderId, state: 'PAGADO', total: { amount: 50, currency: 'PEN' }, createdAt: '2026-11-26T12:00:00Z',
  };
  const event = {
    eventId: '9d7bae6f-a590-4c3d-8d52-4ee4e0fcdb40',
    eventType: 'ShipmentStatusUpdated', version: '1.0.0', emitter: 'modulo-ventas',
    timestamp: '2026-11-26T13:00:00Z',
    data: { orderId, publicStatus: 'DESPACHADO', trackingNumber: 'QA-123', estimatedDeliveryDate: null },
  };
  const getForCustomer = jest.fn();
  const findMany = jest.fn();
  const getG2Tracking = jest.fn();
  const orders = new OrdersService(
    new ConfigService({ ORDERS_SOURCE: 'real', NODE_ENV: 'development' }),
    { getForCustomer } as unknown as OrdersProvider,
    { shipmentEventInbox: { findMany } } as unknown as PrismaService,
    { getTracking: getG2Tracking } as never,
  );

  beforeEach(() => {
    getForCustomer.mockReset().mockResolvedValue(summary);
    findMany.mockReset().mockResolvedValue([]);
    getG2Tracking.mockReset().mockResolvedValue({ state: 'DESPACHADO', milestones: [] });
  });

  it.each([new ForbiddenException(), new NotFoundException()])('propagates Ventas denial before reading the inbox', async (denial) => {
    getForCustomer.mockRejectedValue(denial);
    await expect(orders.getMyOrderTracking(buyer, orderId, token)).rejects.toBe(denial);
    expect(getForCustomer).toHaveBeenCalledWith(orderId, token, buyer, true);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('ignores a mismatched order returned by an upstream integration', async () => {
    getForCustomer.mockResolvedValue({ ...summary, orderId: 'PED-2026-00002' });
    await expect(orders.getMyOrderTracking(buyer, orderId, token)).rejects.toMatchObject({ status: 404 });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('returns pending before dispatch and shows the event timeline afterwards', async () => {
    await expect(orders.getMyOrderTracking(buyer, orderId, token)).resolves.toBeNull();
    findMany.mockResolvedValue([{ payload: event }, { payload: event }, {
      payload: { ...event, data: { ...event.data, publicStatus: 'OTRO' } },
    }]);
    await expect(orders.getMyOrderTracking(buyer, orderId, token)).resolves.toEqual({
      state: 'DESPACHADO', trackingNumber: 'QA-123',
      milestones: [{ state: 'DESPACHADO', at: '2026-11-26T13:00:00.000Z' }],
    });
  });

  it('adds the recorded delivery and masked contact only to available tracking', async () => {
    const delivery = { address: 'Av. de prueba 123', district: 'Chorrillos' };
    const maskedContact = { email: 'c***@correo.com', phone: '*** *** 888' };
    const orderMilestones = [{ state: 'PAGADO', at: '2026-11-26T12:00:00Z' }];
    getForCustomer.mockResolvedValue({ ...summary, delivery, maskedContact, history: [
      ...orderMilestones, { state: 'CREADO', at: '2026-11-26T11:00:00Z' },
    ] });
    await expect(orders.getMyOrderTracking(buyer, orderId, token)).resolves.toBeNull();

    findMany.mockResolvedValue([{ payload: event }]);
    await expect(orders.getMyOrderTracking(buyer, orderId, token)).resolves.toMatchObject({
      delivery, maskedContact, orderMilestones,
    });
  });

  it('does not regress a delivered order on a late dispatch notification', async () => {
    getForCustomer.mockResolvedValue({ ...summary, state: 'ENTREGADO' });
    findMany.mockResolvedValue([{ payload: event }]);
    await expect(orders.getMyOrderTracking(buyer, orderId, token)).resolves.toMatchObject({ state: 'ENTREGADO' });
  });

  it('authorizes ownership with G5 before asking selected G2, and never falls back to inbox', async () => {
    const selected = new OrdersService(
      new ConfigService({ ORDERS_SOURCE: 'real', ORDERS_TRACKING_SOURCE: 'g2', NODE_ENV: 'development' }),
      { getForCustomer } as unknown as OrdersProvider,
      { shipmentEventInbox: { findMany } } as unknown as PrismaService,
      { getTracking: getG2Tracking } as never,
    );
    await expect(selected.getMyOrderTracking(buyer, orderId, token)).resolves.toEqual({ state: 'DESPACHADO', milestones: [] });
    expect(getForCustomer).toHaveBeenCalledWith(orderId, token, buyer, true);
    expect(getG2Tracking).toHaveBeenCalledWith(orderId);
    expect(getG2Tracking.mock.calls[0]).not.toContain(token);
    expect(findMany).not.toHaveBeenCalled();

    getForCustomer.mockResolvedValue({ ...summary, state: 'EN_PREPARACION' });
    getG2Tracking.mockResolvedValueOnce(null);
    await expect(selected.getMyOrderTracking(buyer, orderId, token)).resolves.toEqual({ orderState: 'EN_PREPARACION' });

    for (const state of ['PENDIENTE_ASIGNACION', 'ASIGNADO', 'FALLIDO', 'DEVUELTO_A_ORIGEN']) {
      const tracking = { state, milestones: [{ state, at: '2026-11-26T12:00:00Z' }] };
      getG2Tracking.mockResolvedValueOnce(tracking);
      await expect(selected.getMyOrderTracking(buyer, orderId, token)).resolves.toEqual(tracking);
    }

    getForCustomer.mockRejectedValueOnce(new ForbiddenException());
    await expect(selected.getMyOrderTracking('customer-other', orderId, token)).rejects.toBeInstanceOf(ForbiddenException);
    expect(getG2Tracking).toHaveBeenCalledTimes(6);

    getForCustomer.mockResolvedValue(summary);
    getG2Tracking.mockRejectedValueOnce(new ServiceUnavailableException());
    await expect(selected.getMyOrderTracking(buyer, orderId, token)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('keeps the default source on the existing G5/inbox path', async () => {
    await orders.getMyOrderTracking(buyer, orderId, token);
    expect(getG2Tracking).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { orderId } }));
  });

  it('fails closed for an unsupported tracking source', async () => {
    const invalid = new OrdersService(
      new ConfigService({ ORDERS_SOURCE: 'real', ORDERS_TRACKING_SOURCE: 'unknown', NODE_ENV: 'development' }),
      { getForCustomer } as unknown as OrdersProvider,
      { shipmentEventInbox: { findMany } } as unknown as PrismaService,
      { getTracking: getG2Tracking } as never,
    );
    await expect(invalid.getMyOrderTracking(buyer, orderId, token)).rejects.toMatchObject({ status: 503 });
    expect(getG2Tracking).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });
});
