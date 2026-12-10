import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { CheckoutOperationState, NotificationDeliveryState, NotificationDeliveryType } from '@prisma/client';
import {
  C001_DELIVERY_VERSION, openC001DeliveryRecipient, readCheckoutEmailSettings, type C001EmailSettings,
} from '../../notifications/c001-email.service';
import { deliverCommercialMail, type CommercialMailTransport } from '../../notifications/commercial-mail-delivery';
import { createConfiguredCommercialMailTransport } from '../../notifications/commercial-mail-transport';
import { PrismaService } from '../../prisma/prisma.service';
import { parseShipmentStatusUpdatedEvent } from './shipment-event';

const POLL_MS = 5000;
const DELIVERY_VERSION = 'C-002/1.0.0';
const { ORDER_CONFIRMATION, SHIPMENT_UPDATE } = NotificationDeliveryType;

interface C002EmailSettings extends C001EmailSettings {
  eventAfter: Date;
}

type Store = Pick<PrismaService, 'shipmentMailNotice' | 'notificationDelivery' | 'checkoutOperation' | '$transaction'>;

export function readC002EmailSettings(env: NodeJS.ProcessEnv): C002EmailSettings | null {
  if (env.C002_EMAIL_ENABLED !== 'true') return null;
  const after = env.C002_EMAIL_EVENT_AFTER;
  const eventAfter = new Date(after ?? '');
  if (env.C002_QA_ENABLED === 'true' || !after || !Number.isFinite(eventAfter.valueOf()) ||
      ![eventAfter.toISOString(), eventAfter.toISOString().replace('.000Z', 'Z')].includes(after)) {
    throw new Error('C002_EMAIL_CONFIG_INVALID');
  }
  return { ...readCheckoutEmailSettings(env), eventAfter };
}

export async function processC002EmailNotice(
  store: Store,
  settings: C002EmailSettings,
  transport: CommercialMailTransport,
) {
  const pending = { attemptedAt: null, sentAt: null, event: { receivedAt: { gte: settings.eventAfter } } };
  const notice = await store.shipmentMailNotice.findFirst({
    where: pending,
    orderBy: [{ event: { receivedAt: 'asc' } }, { eventId: 'asc' }],
    select: { eventId: true, event: { select: { orderId: true, receivedAt: true, payload: true } } },
  });
  if (!notice) return { status: 'idle' } as const;

  const { eventId } = notice;
  const { orderId, receivedAt, payload } = notice.event;
  const claimWhere = { ...pending, eventId };
  const suppress = async (reason: 'invalid_event' | 'before_activation' | 'previous_dispatch' | 'missing_recipient') => {
    const claim = await store.shipmentMailNotice.updateMany({ where: claimWhere, data: { attemptedAt: new Date() } });
    return claim.count === 1 ? { status: 'suppressed', reason, eventId } as const : { status: 'contended' } as const;
  };

  const event = parseShipmentStatusUpdatedEvent(payload);
  if (!event || event.eventId !== eventId || event.data.orderId !== orderId ||
      event.data.publicStatus !== 'DESPACHADO') return suppress('invalid_event');
  // A delayed replay must fall after the cutoff both at the source and on receipt.
  if (Date.parse(event.timestamp) < settings.eventAfter.getTime()) return suppress('before_activation');

  const previousDispatch = await store.shipmentMailNotice.findFirst({
    where: {
      event: { orderId },
      OR: [
        { event: { receivedAt: { lt: receivedAt } } },
        { event: { receivedAt }, eventId: { lt: eventId } },
      ],
    },
    select: { eventId: true },
  });
  if (previousDispatch) return suppress('previous_dispatch');

  const confirmation = await store.notificationDelivery.findUnique({
    where: { type_eventKey: { type: ORDER_CONFIRMATION, eventKey: `c001:${orderId}` } },
    select: { externalOrderId: true, customerId: true, recipientEmailEncrypted: true,
      payloadVersion: true, confirmationSnapshot: true },
  });
  const snapshot = confirmation?.confirmationSnapshot;
  const operationId = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) && snapshot.checkoutOperationId;
  if (!confirmation || confirmation.externalOrderId !== orderId || confirmation.payloadVersion !== C001_DELIVERY_VERSION ||
      typeof operationId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(operationId)) {
    return suppress('missing_recipient');
  }
  const checkout = await store.checkoutOperation.findFirst({
    where: { id: operationId, externalOrderId: orderId, customerId: confirmation.customerId,
      state: CheckoutOperationState.SUCCEEDED },
    select: { id: true },
  });
  const to = checkout && openC001DeliveryRecipient(settings, confirmation);
  if (!to) return suppress('missing_recipient');

  const eventKey = `c002:${orderId}`;
  const attemptedAt = new Date();
  // Persist both claims before contacting Brevo. The type/eventKey constraint
  // also prevents a second send for the same order with a different event ID.
  const claim = await store.$transaction(async tx => {
    const noticeClaim = await tx.shipmentMailNotice.updateMany({ where: claimWhere, data: { attemptedAt } });
    if (noticeClaim.count !== 1) return 'contended';
    const delivery = await tx.notificationDelivery.createMany({
      skipDuplicates: true,
      data: { type: SHIPMENT_UPDATE, eventKey, externalOrderId: orderId, customerId: confirmation.customerId,
        recipientEmailEncrypted: confirmation.recipientEmailEncrypted, payloadVersion: DELIVERY_VERSION,
        attemptCount: 1, createdAt: attemptedAt, lastAttemptAt: attemptedAt },
    });
    return delivery.count === 1 ? 'claimed' : 'duplicate';
  });
  if (claim !== 'claimed') return { status: claim } as const;

  const webOrigin = settings.webOrigin;
  const orderUrl = new URL(`/mis-pedidos/${orderId}`, webOrigin).href;
  const trackingUrl = `${orderUrl}/seguimiento`;
  const receipt = await deliverCommercialMail({
    type: SHIPMENT_UPDATE,
    orderId,
    state: 'DESPACHADO',
    occurredAt: event.timestamp,
    ...(event.data.estimatedDeliveryDate ? { estimatedDelivery: event.data.estimatedDeliveryDate } : {}),
  }, to, { marketplaceOrigin: webOrigin, orderUrl, trackingUrl, supportUrl: orderUrl },
    transport, `c002-${eventId}`).catch(() => null);

  // If acceptance is uncertain, retain the claim for reconciliation.
  if (receipt?.status !== 'accepted') return { status: 'unconfirmed', eventId } as const;
  const sentAt = new Date(Math.max(Date.now(), attemptedAt.valueOf()));
  await store.$transaction(async tx => {
    await tx.notificationDelivery.update({
      where: { type_eventKey: { type: SHIPMENT_UPDATE, eventKey } },
      data: { state: NotificationDeliveryState.SENT, sentAt, providerMessageId: receipt.messageId },
    });
    await tx.shipmentMailNotice.update({ where: { eventId }, data: { sentAt, providerMessageId: receipt.messageId } });
  });
  return { status: 'sent', eventId, httpStatus: receipt.httpStatus } as const;
}

@Injectable()
export class C002EmailWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(C002EmailWorker.name);
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    try {
      const settings = readC002EmailSettings(process.env);
      if (!settings) return;
      const transport = createConfiguredCommercialMailTransport(process.env);
      this.timer = setInterval(() => {
        if (this.pending) return;
        this.pending = this.poll(settings, transport).finally(() => { this.pending = undefined; });
      }, POLL_MS);
      this.timer.unref();
    } catch {
      this.logger.error('C002_EMAIL_CONFIG_INVALID');
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.pending;
  }

  private async poll(settings: C002EmailSettings, transport: CommercialMailTransport): Promise<void> {
    try {
      const result = await processC002EmailNotice(this.prisma, settings, transport);
      if (result.status === 'sent') this.logger.log(result);
      if (result.status === 'unconfirmed' || result.status === 'suppressed') this.logger.warn(result);
    } catch {
      this.logger.error('C002_EMAIL_QUEUE_UNAVAILABLE');
    }
  }
}
