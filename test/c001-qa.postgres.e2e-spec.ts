import { CheckoutOperationState, NotificationDeliveryState, NotificationDeliveryType, Prisma } from '@prisma/client';
import { CheckoutService } from '../src/checkout/checkout.service';
import type { SalesOrder } from '../src/checkout/checkout.types';
import type { MarketplaceGateway } from '../src/checkout/external/marketplace.gateway';
import { QuotesService } from '../src/checkout/quotes.service';
import { C001EmailService, C001_DELIVERY_VERSION, completeC001EmailOperation, encryptC001OperationRecipient, processC001EmailDelivery, reconcileC001EmailDelivery } from '../src/notifications/c001-email.service';
import { createBrevoAcceptanceLookup, createConfiguredCommercialMailTransport } from '../src/notifications/commercial-mail-transport';
import { PrismaService } from '../src/prisma/prisma.service';
import { processC002EmailNotice } from '../src/webhooks/ventas/c002-email.worker';
import { PrismaShipmentEventSink } from '../src/webhooks/ventas/prisma-shipment-event.sink';
import type { ShipmentStatusUpdatedEvent } from '../src/webhooks/ventas/shipment-event';

const C001 = NotificationDeliveryType.ORDER_CONFIRMATION;
const customerId = 'c0010000-0000-4000-8000-000000000001';
const operationId = 'c0010000-0000-4000-8000-000000000002';
const orderId = 'PED-2026-00001';
const contactEmail = 'buyer-selected@example.org';
const shipmentEventIds = ['c0020000-0000-4000-8000-000000000001', 'c0020000-0000-4000-8000-000000000002'];
const order: SalesOrder = {
  pedidoId: orderId, estado: 'PAGADO', total: { amount: 139.90, currency: 'PEN' },
  createdAt: '2026-11-26T15:00:00.000Z',
};
const settings = {
  key: Buffer.alloc(32, 1),
  webOrigin: 'https://marketplace.example.org',
};
const brevoEnv = {
  MAIL_PROVIDER: 'brevo', BREVO_ENABLED: 'true', BREVO_API_KEY: 'unit-test-only',
  BREVO_SENDER_EMAIL: 'marketplace-qa@example.org',
};

const postgresSuite = process.env.RUN_H5_WEBHOOK_POSTGRES === 'true' ? describe : describe.skip;

postgresSuite('C-001 QA — checkout and delivery in disposable PostgreSQL', () => {
  const prisma = new PrismaService();
  let cartId: string;
  beforeEach(async () => {
    const cart = await prisma.cart.create({ data: { customerId } });
    cartId = cart.id;
    await prisma.checkoutOperation.create({
      data: {
        id: operationId, cartId, customerId, requestFingerprint: 'a'.repeat(64),
        idempotencyKey: 'test-c001', orderIdempotencyKey: 'test-c001-submit',
        externalOrderId: orderId, state: CheckoutOperationState.SUBMITTED,
        confirmationEmailEncrypted: encryptC001OperationRecipient(settings, operationId, customerId, contactEmail),
      },
    });
  });

  afterEach(async () => {
    await prisma.shipmentMailNotice.deleteMany({ where: { eventId: { in: shipmentEventIds } } });
    await prisma.shipmentEventInbox.deleteMany({ where: { eventId: { in: shipmentEventIds } } });
    await prisma.notificationDelivery.deleteMany({ where: { customerId } });
    await prisma.checkoutOperation.deleteMany({ where: { id: operationId } });
    if (cartId) await prisma.cart.delete({ where: { id: cartId } });
    jest.restoreAllMocks();
  });
  afterAll(async () => prisma.$disconnect());

  function stubBrevo(response: () => Response) {
    const fetchImpl = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockImplementation(async () => response());
    const transport = createConfiguredCommercialMailTransport(brevoEnv, fetchImpl);
    return { fetchImpl, transport };
  }

  it('sends C-002 once from the checkout contact across concurrent workers and later dispatch events', async () => {
    const operation = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operationId } });
    await completeC001EmailOperation(prisma, settings, operation, order, new Date());
    const occurredAt = new Date();
    const shipmentSettings = { ...settings, eventAfter: new Date(occurredAt.valueOf() - 1000) };
    const event: ShipmentStatusUpdatedEvent = {
      eventId: shipmentEventIds[0], eventType: 'ShipmentStatusUpdated', version: '1.0.0',
      timestamp: occurredAt.toISOString(), emitter: 'modulo-ventas',
      data: { orderId, publicStatus: 'DESPACHADO', trackingNumber: 'shipment-test', estimatedDeliveryDate: null },
    };
    const sink = new PrismaShipmentEventSink(prisma);
    await expect(sink.accept(event)).resolves.toBe('accepted');
    await expect(sink.accept(event)).resolves.toBe('duplicate');
    const send = jest.fn().mockResolvedValue({ messageId: 'c002-provider-receipt', httpStatus: 201 });
    const poll = () => processC002EmailNotice(prisma, shipmentSettings, { send });

    const results = await Promise.all([poll(), poll()]);
    expect(results.filter(result => result.status === 'sent')).toHaveLength(1);
    await sink.accept({ ...event, eventId: shipmentEventIds[1] });
    await expect(poll()).resolves.toMatchObject({ status: 'suppressed', reason: 'previous_dispatch' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: contactEmail }));
    await expect(prisma.notificationDelivery.findUnique({
      where: { type_eventKey: { type: 'SHIPMENT_UPDATE', eventKey: `c002:${orderId}` } },
    })).resolves.toMatchObject({ state: 'SENT', attemptCount: 1, providerMessageId: 'c002-provider-receipt' });
  });

  it('processes two simultaneous checkout confirmations as one delivery and one provider call', async () => {
    let requests = 0;
    let open: () => void = () => {};
    const barrier = new Promise<void>(resolve => { open = resolve; });
    const getOrder = jest.fn(async (_orderId: string, _bearer?: string, _timeoutMs?: number) => {
      requests += 1;
      if (requests === 2) open();
      await barrier;
      return order;
    });
    const gateway = { usesG5Sales: () => true, getOrder } as unknown as MarketplaceGateway;
    const mail = Object.assign(new C001EmailService(prisma), { settings });
    const checkout = new CheckoutService(prisma, gateway, new QuotesService(), mail);

    const results = await Promise.all([
      checkout.getOperation(customerId, operationId, undefined, 'qa-bearer-placeholder'),
      checkout.getOperation(customerId, operationId, undefined, 'qa-bearer-placeholder'),
    ]);
    expect(results.map(result => result.status)).toEqual([200, 200]);
    expect(getOrder.mock.calls).toEqual([
      [orderId, 'qa-bearer-placeholder', expect.any(Number), operationId],
      [orderId, 'qa-bearer-placeholder', expect.any(Number), operationId],
    ]);
    const persisted = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operationId } });
    expect(persisted).toMatchObject({ state: 'SUCCEEDED', confirmationEmailEncrypted: null });
    const rows = await prisma.notificationDelivery.findMany({ where: { type: C001, customerId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: C001, eventKey: `c001:${orderId}`, externalOrderId: orderId, attemptCount: 0,
      payloadVersion: C001_DELIVERY_VERSION,
      confirmationSnapshot: {
        checkoutOperationId: operationId, completedAt: persisted.completedAt?.toISOString(), totalCents: 13990,
      },
    });
    expect(Buffer.from(rows[0].recipientEmailEncrypted).includes(Buffer.from(contactEmail))).toBe(false);

    const providerId = '<qa-c001@provider.example.org>';
    const { fetchImpl, transport } = stubBrevo(() => Response.json({ messageId: providerId }, { status: 201 }));
    const queue = prisma.notificationDelivery;
    const processed = await Promise.all([
      processC001EmailDelivery(queue, settings, transport),
      processC001EmailDelivery(queue, settings, transport),
    ]);
    expect(processed.filter(result => result.status === 'sent')).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
    expect(payload).toMatchObject({
      to: [{ email: contactEmail }],
      textContent: expect.stringContaining('Fecha de confirmación'),
    });
    expect(payload.textContent).toContain('139.90');
    expect(payload.textContent).not.toContain('1 ×');
    await expect(queue.findUnique({ where: { id: rows[0].id } })).resolves.toMatchObject({
      state: NotificationDeliveryState.SENT,
      attemptCount: 1,
      providerMessageId: providerId,
      sentAt: expect.any(Date),
    });
  });

  it('quarantines an invalid oldest delivery and then processes the next valid one', async () => {
    const invalid = await prisma.notificationDelivery.create({
      data: {
        externalOrderId: 'PED-2026-00002',
        customerId,
        type: C001,
        eventKey: 'c001:PED-2026-00002',
        recipientEmailEncrypted: Buffer.from('invalid-ciphertext'),
        payloadVersion: C001_DELIVERY_VERSION,
        confirmationSnapshot: Prisma.DbNull,
        createdAt: new Date(Date.now() - 60_000),
      },
    });
    const operation = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operationId } });
    await completeC001EmailOperation(prisma, settings, operation, order, new Date());
    const { fetchImpl, transport } = stubBrevo(() =>
      Response.json({ messageId: '<qa-after-invalid@provider.example.org>' }, { status: 201 }));

    await expect(processC001EmailDelivery(prisma.notificationDelivery, settings, transport))
      .resolves.toMatchObject({ status: 'invalid_snapshot', deliveryId: invalid.id });
    await expect(prisma.notificationDelivery.findUniqueOrThrow({ where: { id: invalid.id } }))
      .resolves.toMatchObject({ state: NotificationDeliveryState.SUPPRESSED, attemptCount: 0 });
    await expect(processC001EmailDelivery(prisma.notificationDelivery, settings, transport))
      .resolves.toMatchObject({ status: 'sent' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
    expect(payload).toMatchObject({ to: [{ email: contactEmail }] });
  });

  it('keeps external order IDs forbidden before submission', async () => {
    await expect(prisma.checkoutOperation.update({
      where: { id: operationId },
      data: { state: CheckoutOperationState.PREPARED },
    })).rejects.toThrow('checkout_operations_result_chk');
  });

  it('recovers a paid order through status reads after the outbox insert fails', async () => {
    const getOrder = jest.fn(async (_orderId: string, _bearer?: string, _timeoutMs?: number) => order);
    const createOrder = jest.fn();
    const gateway = { usesG5Sales: () => true, getOrder, createOrder } as unknown as MarketplaceGateway;
    // Exercise the real confirmation transaction without starting the background Brevo worker.
    const mail = Object.assign(new C001EmailService(prisma), { settings });
    const checkout = new CheckoutService(prisma, gateway, new QuotesService(), mail);
    const readStatus = () => checkout.getOperation(customerId, operationId, undefined, 'qa-bearer-placeholder');
    const queue = prisma.notificationDelivery;
    const { fetchImpl, transport } = stubBrevo(() =>
      Response.json({ messageId: '<qa-retry-c001@provider.example.org>' }, { status: 201 }));

    await prisma.$executeRaw`
      ALTER TABLE "notification_deliveries"
      ADD CONSTRAINT "c001_test_reject_outbox" CHECK ("type" <> 'ORDER_CONFIRMATION') NOT VALID
    `;
    try {
      await expect(readStatus()).rejects.toMatchObject({
        status: 503,
        response: { error: { code: 'C001_CONFIRMATION_UNAVAILABLE' } },
      });
      await expect(prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operationId } })).resolves.toMatchObject({
        state: CheckoutOperationState.SUBMITTED,
        externalOrderId: orderId,
        completedAt: null,
      });
      await expect(queue.count({ where: { type: C001, customerId } })).resolves.toBe(0);
      await expect(processC001EmailDelivery(queue, settings, transport)).resolves.toEqual({ status: 'idle' });
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally {
      await prisma.$executeRaw`ALTER TABLE "notification_deliveries" DROP CONSTRAINT "c001_test_reject_outbox"`;
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(readStatus()).resolves.toMatchObject({
        status: 200,
        data: { state: CheckoutOperationState.SUCCEEDED, order: { orderId, state: 'PAGADO' } },
      });
    }
    expect(createOrder).not.toHaveBeenCalled();
    expect(getOrder.mock.calls).toEqual([
      [orderId, 'qa-bearer-placeholder', expect.any(Number), operationId],
      [orderId, 'qa-bearer-placeholder', expect.any(Number), operationId],
      [orderId, 'qa-bearer-placeholder', undefined, operationId],
    ]);
    const deliveries = await queue.findMany({ where: { type: C001, customerId } });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({ eventKey: `c001:${orderId}`, attemptCount: 0 });
    await expect(processC001EmailDelivery(queue, settings, transport)).resolves.toMatchObject({ status: 'sent' });
    await expect(processC001EmailDelivery(queue, settings, transport)).resolves.toEqual({ status: 'idle' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await expect(queue.findUniqueOrThrow({ where: { id: deliveries[0].id } })).resolves.toMatchObject({
      state: NotificationDeliveryState.SENT,
      attemptCount: 1,
      providerMessageId: '<qa-retry-c001@provider.example.org>',
    });
  });

  it('rejects unpaid or mismatched Sales orders and does not queue them', async () => {
    const operation = {
      id: operationId, customerId, externalOrderId: orderId,
      confirmationEmailEncrypted: encryptC001OperationRecipient(settings, operationId, customerId, contactEmail),
    };
    for (const other of [
      { ...order, estado: 'CREADO' as const },
      { ...order, pedidoId: 'PED-2026-00002' },
    ]) {
      await expect(completeC001EmailOperation(prisma, settings, operation, other, new Date())).rejects.toThrow();
    }
    expect(await prisma.notificationDelivery.count({ where: { type: C001, customerId } })).toBe(0);
  });

  it('does not enqueue a confirmation when G5 returns ANULADO', async () => {
    const canceledOrder: SalesOrder = {
      ...order,
      estado: 'ANULADO',
      failureCode: 'PAGO_NO_COMPLETADO',
    };
    const gateway = {
      usesG5Sales: () => true,
      getOrder: jest.fn().mockResolvedValue(canceledOrder),
    } as unknown as MarketplaceGateway;
    const mail = Object.assign(new C001EmailService(prisma), { settings });
    const checkout = new CheckoutService(prisma, gateway, new QuotesService(), mail);

    await expect(checkout.getOperation(customerId, operationId, undefined, 'qa-bearer-placeholder'))
      .resolves.toMatchObject({ data: { state: 'FAILED', order: { orderId, state: 'ANULADO' } } });
    await expect(prisma.notificationDelivery.count({ where: { type: C001, customerId } })).resolves.toBe(0);
    await expect(prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operationId } }))
      .resolves.toMatchObject({ confirmationEmailEncrypted: null });
  });

  it('keeps an uncertain attempt unsent and avoids a second request', async () => {
    const operation = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operationId } });
    await completeC001EmailOperation(prisma, settings, operation, order, new Date());
    const { fetchImpl, transport } = stubBrevo(() => Response.json({}, { status: 503 }));
    const queue = prisma.notificationDelivery;
    await expect(processC001EmailDelivery(queue, settings, transport)).resolves.toMatchObject({ status: 'unconfirmed' });
    await expect(processC001EmailDelivery(queue, settings, transport)).resolves.toEqual({ status: 'idle' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await expect(queue.findFirst({ where: { type: C001, customerId } })).resolves.toMatchObject({
      state: NotificationDeliveryState.PENDING, attemptCount: 1, sentAt: null, providerMessageId: null,
    });
  });

  it('reconciles only the original claimed delivery after losing the provider receipt', async () => {
    const operation = await prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operationId } });
    await completeC001EmailOperation(prisma, settings, operation, order, new Date());
    const queue = prisma.notificationDelivery;
    const { id } = await queue.findFirstOrThrow({ where: { type: C001, customerId } });
    const messageId = 'qa-reconciled-receipt';
    const { fetchImpl, transport } = stubBrevo(() => Response.json({ events: [] }));
    let activity: { event: string; date: string; tag: string; messageId: string } | undefined;
    fetchImpl.mockImplementation(async (_url, request) => {
      if (request?.method === 'POST') {
        const { tags } = JSON.parse(String(request.body));
        activity = { event: 'requests', date: new Date().toISOString(), tag: tags[0], messageId };
        throw new Error('provider accepted but response was lost');
      }
      return Response.json({ events: activity ? [activity] : [] });
    });

    await expect(processC001EmailDelivery(queue, settings, transport)).resolves.toEqual({ status: 'unconfirmed', deliveryId: id });
    const lookup = createBrevoAcceptanceLookup(brevoEnv, fetchImpl);
    await expect(reconcileC001EmailDelivery(queue, id, lookup)).resolves.toBe('reconciled');
    await expect(reconcileC001EmailDelivery(queue, id, lookup)).resolves.toBe('not_pending');
    await expect(processC001EmailDelivery(queue, settings, transport)).resolves.toEqual({ status: 'idle' });
    await expect(queue.findUniqueOrThrow({ where: { id } })).resolves.toMatchObject({
      state: NotificationDeliveryState.SENT, attemptCount: 1, providerMessageId: messageId, sentAt: expect.any(Date),
    });
    await expect(prisma.checkoutOperation.findUniqueOrThrow({ where: { id: operationId } }))
      .resolves.toMatchObject({ state: CheckoutOperationState.SUCCEEDED, externalOrderId: orderId });
    expect(fetchImpl.mock.calls.map(([, request]) => request?.method)).toEqual(['POST', 'GET']);
  });
});
