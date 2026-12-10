import { CheckoutOperationState } from '@prisma/client';
import {
  completeC001EmailOperation, encryptC001OperationRecipient, C001_DELIVERY_VERSION,
} from '../../notifications/c001-email.service';
import { processC002EmailNotice, readC002EmailSettings } from './c002-email.worker';

const orderId = 'PED-2026-00134';
const customerId = '11111111-1111-4111-8111-111111111111';
const operationId = '22222222-2222-4222-8222-222222222222';
const eventId = '33333333-3333-4333-8333-333333333333';
const to = 'buyer-selected@example.net';
const eventAfter = new Date('2026-12-09T19:00:00.000Z');
const settings = { key: Buffer.alloc(32, 1), webOrigin: 'https://marketplace.example.org', eventAfter };
const env = {
  C002_EMAIL_ENABLED: 'true', C002_EMAIL_EVENT_AFTER: eventAfter.toISOString(),
  BREVO_ENABLED: 'true', MAIL_PROVIDER: 'brevo', G1_WEB_ORIGIN: settings.webOrigin,
  C001_EMAIL_ENCRYPTION_KEY: settings.key.toString('base64'),
};

function fixture(timestamp = '2026-12-09T19:20:00Z', date: string | null = '2026-12-10', publicStatus = 'DESPACHADO') {
  const event = {
    orderId, receivedAt: new Date('2026-12-09T19:21:00Z'),
    payload: {
      eventId, timestamp, eventType: 'ShipmentStatusUpdated', version: '1.0.0', emitter: 'modulo-ventas',
      data: { orderId, publicStatus, trackingNumber: 'dispatch-reference', estimatedDeliveryDate: date },
    },
  };
  const shipmentMailNotice = {
    findFirst: jest.fn().mockResolvedValueOnce({ eventId, event }).mockResolvedValue(null),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    update: jest.fn().mockResolvedValue(undefined),
  };
  const notificationDelivery = {
    findUnique: jest.fn(),
    createMany: jest.fn().mockResolvedValue({ count: 1 }),
    update: jest.fn().mockResolvedValue(undefined),
  };
  const checkoutOperation = { findFirst: jest.fn().mockResolvedValue({ id: operationId }) };
  const tx = { shipmentMailNotice, notificationDelivery };
  const store = { ...tx, checkoutOperation, $transaction: jest.fn(async action => action(tx)) };
  const transport = { send: jest.fn().mockResolvedValue({ messageId: 'brevo-fixture', httpStatus: 201 }) };
  return { store, transport, event, process: () => processC002EmailNotice(store as never, settings, transport) };
}

async function writeConfirmation() {
  const operation = {
    id: operationId, customerId, externalOrderId: orderId,
    confirmationEmailEncrypted: encryptC001OperationRecipient(settings, operationId, customerId, to),
  };
  const completedAt = new Date('2026-12-07T19:00:00Z');
  const createMany = jest.fn();
  const tx = {
    checkoutOperation: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue({ ...operation, state: CheckoutOperationState.SUCCEEDED, completedAt }),
    },
    notificationDelivery: { createMany },
  };
  await completeC001EmailOperation(
    { $transaction: jest.fn(async action => action(tx)) } as never, settings, operation,
    { pedidoId: orderId, estado: 'PAGADO', total: { amount: 79.9, currency: 'PEN' },
      createdAt: completedAt.toISOString() }, completedAt,
  );
  return createMany.mock.calls[0][0].data;
}

describe('C-002 buyer delivery', () => {
  it('defaults to off and requires an explicit UTC cutoff with QA off', () => {
    expect(readC002EmailSettings({})).toBeNull();
    expect(readC002EmailSettings(env)).toEqual(settings);
    expect(() => readC002EmailSettings({ ...env, C002_EMAIL_EVENT_AFTER: undefined })).toThrow('C002_EMAIL_CONFIG_INVALID');
    expect(() => readC002EmailSettings({ ...env, C002_QA_ENABLED: 'true' })).toThrow('C002_EMAIL_CONFIG_INVALID');
  });

  it.each(['2026-12-10', null])('uses the encrypted checkout contact and renders the estimate %s when supplied', async date => {
    const { store, transport, process } = fixture(undefined, date);
    store.notificationDelivery.findUnique.mockResolvedValue(await writeConfirmation());

    await expect(process()).resolves.toEqual({ status: 'sent', eventId, httpStatus: 201 });

    expect(store.checkoutOperation.findFirst).toHaveBeenCalledWith({ where: {
      id: operationId, externalOrderId: orderId, customerId, state: 'SUCCEEDED',
    }, select: { id: true } });
    expect(store.notificationDelivery.createMany).toHaveBeenCalledWith({
      skipDuplicates: true, data: expect.objectContaining({
        eventKey: `c002:${orderId}`, type: 'SHIPMENT_UPDATE', customerId, attemptCount: 1,
      }),
    });
    expect(store.notificationDelivery.createMany.mock.invocationCallOrder[0])
      .toBeLessThan(transport.send.mock.invocationCallOrder[0]);
    expect(transport.send).toHaveBeenCalledWith(expect.objectContaining({
      to, subject: `Actualización de tu pedido ${orderId}: Despachado`, correlationTag: `c002-${eventId}`,
      html: expect.stringContaining(`${settings.webOrigin}/mis-pedidos/${orderId}/seguimiento`),
      text: expect.stringContaining('Ver seguimiento'),
    }));
    const message = transport.send.mock.calls[0][0];
    if (date) expect(message.text).toContain('Entrega estimada: 10 de diciembre de 2026');
    else expect(message.text).not.toContain('Entrega estimada');
    expect(store.shipmentMailNotice.update).toHaveBeenCalledWith({
      where: { eventId }, data: { sentAt: expect.any(Date), providerMessageId: 'brevo-fixture' },
    });
  });

  it('filters the pending queue by receipt date and suppresses a pre-activation event received late', async () => {
    const { store, transport, process } = fixture('2026-12-09T18:59:59Z');
    await expect(process()).resolves.toMatchObject({ status: 'suppressed', reason: 'before_activation' });
    expect(store.shipmentMailNotice.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { attemptedAt: null, sentAt: null, event: { receivedAt: { gte: eventAfter } } },
    }));
    expect(store.notificationDelivery.findUnique).not.toHaveBeenCalled();
    expect(transport.send).not.toHaveBeenCalled();
  });

  it.each(['ENTREGADO', 'REPROGRAMADO'])('suppresses %s even if a notice is present', async status => {
    const { transport, process } = fixture(undefined, null, status);
    await expect(process()).resolves.toMatchObject({ status: 'suppressed', reason: 'invalid_event' });
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('suppresses a second dispatch of an order that already had a dispatch recorded', async () => {
    const { store, transport, process, event } = fixture();
    store.shipmentMailNotice.findFirst.mockReset().mockResolvedValueOnce({ eventId, event }).mockResolvedValueOnce({
      eventId: '44444444-4444-4444-8444-444444444444',
    });
    await expect(process()).resolves.toMatchObject({ status: 'suppressed', reason: 'previous_dispatch' });
    expect(store.shipmentMailNotice.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ event: { orderId } }),
    }));
    expect(transport.send).not.toHaveBeenCalled();
  });

  it.each(['missing', 'different owner', 'bad ciphertext'])('skips a %s checkout contact', async scenario => {
    const { store, transport, process } = fixture();
    const confirmation = await writeConfirmation();
    if (scenario === 'different owner') store.checkoutOperation.findFirst.mockResolvedValue(null);
    if (scenario === 'bad ciphertext') confirmation.recipientEmailEncrypted = Buffer.alloc(32);
    store.notificationDelivery.findUnique.mockResolvedValue(scenario === 'missing' ? null : confirmation);
    await expect(process()).resolves.toMatchObject({ status: 'suppressed', reason: 'missing_recipient' });
    expect(store.notificationDelivery.createMany).not.toHaveBeenCalled();
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('keeps the attempt claimed after a provider timeout and sends neither the replay nor another event', async () => {
    const { store, transport, process, event } = fixture();
    store.notificationDelivery.findUnique.mockResolvedValue(await writeConfirmation());
    transport.send.mockRejectedValueOnce(new Error('BREVO_TIMEOUT'));
    await expect(process()).resolves.toEqual({ status: 'unconfirmed', eventId });
    expect(store.notificationDelivery.update).not.toHaveBeenCalled();
    await expect(process()).resolves.toEqual({ status: 'idle' });

    const nextEventId = '44444444-4444-4444-8444-444444444444';
    const nextEvent = { ...event, payload: { ...event.payload, eventId: nextEventId } };
    store.shipmentMailNotice.findFirst.mockResolvedValueOnce({ eventId: nextEventId, event: nextEvent });
    store.notificationDelivery.createMany.mockResolvedValueOnce({ count: 0 });
    await expect(process()).resolves.toEqual({ status: 'duplicate' });
    expect(transport.send).toHaveBeenCalledTimes(1);
  });
});
