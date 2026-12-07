import 'reflect-metadata';
import { PrismaService } from '../src/prisma/prisma.service';
import { validateTestDatabase } from '../scripts/test-database';
import { SANDBOX_CUSTOMERS } from '../src/identity/sandbox-token';

if (process.env.H3_ALLOW_TEST_DATABASE_WRITES !== 'true' || process.env.NODE_ENV !== 'test'
  || process.env.DATABASE_URL !== validateTestDatabase({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL })) {
  throw new Error('Use the isolated PostgreSQL runner');
}

describe('NotificationDelivery shared persistence (PostgreSQL 16)', () => {
  const prisma = new PrismaService();
  const customerId = SANDBOX_CUSTOMERS.A;
  const eventKey = 'be171-' + process.pid + '-' + Date.now();
  const shipmentEventKey = eventKey + '-shipment';
  const orderId = 'PED-2026-' + String(Date.now()).slice(-5);
  const encryptedRecipient = Buffer.from([0x01, 0x7f, 0xa5, 0xff]);

  const delivery = (key: string, type: 'ORDER_CONFIRMATION' | 'SHIPMENT_UPDATE' = 'ORDER_CONFIRMATION') => ({
    externalOrderId: orderId,
    customerId,
    type,
    eventKey: key,
    recipientEmailEncrypted: encryptedRecipient,
    payloadVersion: 'C-001/1.0.0',
  });

  beforeAll(async () => prisma.$connect());
  beforeEach(async () => {
    await prisma.notificationDelivery.deleteMany({ where: { eventKey: { in: [eventKey, shipmentEventKey] } } });
  });
  afterAll(async () => {
    await prisma.notificationDelivery.deleteMany({ where: { eventKey: { in: [eventKey, shipmentEventKey] } } });
    await prisma.$disconnect();
  });

  it('persists encrypted recipient, customer ownership, state and retry metadata', async () => {
    const created = await prisma.notificationDelivery.create({ data: delivery(eventKey) });
    expect(created).toMatchObject({
      externalOrderId: orderId,
      customerId,
      type: 'ORDER_CONFIRMATION',
      eventKey,
      recipientEmailEncrypted: encryptedRecipient,
      payloadVersion: 'C-001/1.0.0',
      state: 'PENDING',
      attemptCount: 0,
      providerMessageId: null,
      sentAt: null,
    });

    const attemptedAt = new Date();
    const sentAt = new Date(attemptedAt.getTime() + 1);
    await prisma.notificationDelivery.update({
      where: { id: created.id },
      data: { state: 'SENT', attemptCount: 1, lastAttemptAt: attemptedAt,
        sentAt, providerMessageId: 'provider-message-fixture' },
    });
    expect(await prisma.notificationDelivery.findFirst({ where: { type: 'ORDER_CONFIRMATION', eventKey, customerId } }))
      .toMatchObject({ state: 'SENT', attemptCount: 1, providerMessageId: 'provider-message-fixture' });
    expect(await prisma.notificationDelivery.findFirst({
      where: { type: 'ORDER_CONFIRMATION', eventKey, customerId: SANDBOX_CUSTOMERS.B },
    })).toBeNull();
  });

  it('enforces required values, valid audit state and unique type/event while allowing the same key for another type', async () => {
    await prisma.notificationDelivery.create({ data: delivery(eventKey) });
    await expect(prisma.notificationDelivery.create({ data: delivery(eventKey) })).rejects.toMatchObject({ code: 'P2002' });
    await expect(prisma.notificationDelivery.create({ data: delivery(eventKey, 'SHIPMENT_UPDATE') })).resolves.toMatchObject({
      type: 'SHIPMENT_UPDATE', eventKey,
    });
    await expect(prisma.notificationDelivery.create({ data: { ...delivery(eventKey + '-invalid'), attemptCount: -1 } }))
      .rejects.toThrow('notification_deliveries_attempt_count_chk');
    await expect(prisma.notificationDelivery.create({ data: { ...delivery(eventKey + '-invalid-sent'), state: 'SENT' } }))
      .rejects.toThrow('notification_deliveries_sent_state_chk');
  });

  it('rolls back a failed transaction without leaving a delivery', async () => {
    await expect(prisma.$transaction(async tx => {
      await tx.notificationDelivery.create({ data: delivery(shipmentEventKey, 'SHIPMENT_UPDATE') });
      throw new Error('be171-rollback-fixture');
    })).rejects.toThrow('be171-rollback-fixture');
    expect(await prisma.notificationDelivery.findUnique({
      where: { type_eventKey: { type: 'SHIPMENT_UPDATE', eventKey: shipmentEventKey } },
    })).toBeNull();
  });

  it('serializes concurrent duplicate deliveries through the shared unique constraint', async () => {
    const results = await Promise.allSettled([
      prisma.notificationDelivery.create({ data: delivery(shipmentEventKey, 'SHIPMENT_UPDATE') }),
      prisma.notificationDelivery.create({ data: delivery(shipmentEventKey, 'SHIPMENT_UPDATE') }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'P2002' } });
    expect(await prisma.notificationDelivery.count({ where: { type: 'SHIPMENT_UPDATE', eventKey: shipmentEventKey } })).toBe(1);
  });
});
