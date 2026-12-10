import { Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { CheckoutOperationState, NotificationDeliveryState, NotificationDeliveryType, Prisma } from '@prisma/client';
import { isEmail } from 'class-validator';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { SalesOrder } from '../checkout/checkout.types';
import { removePurchasedCartItems } from '../checkout/purchased-cart-items';
import { PrismaService } from '../prisma/prisma.service';
import { deliverCommercialMail, type CommercialMailTransport } from './commercial-mail-delivery';
import { createConfiguredCommercialMailTransport } from './commercial-mail-transport';
import { qaDiagnostic } from '../observability/qa-diagnostic-log';

const ORDER_CONFIRMATION = NotificationDeliveryType.ORDER_CONFIRMATION;
const ORDER_ID = /^PED-\d{4}-\d{5}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const POLL_MS = 5000;

export interface C001EmailSettings {
  key: Buffer;
  webOrigin: string;
}

type Operation = Prisma.CheckoutOperationGetPayload<object>;
type Queue = Pick<PrismaService['notificationDelivery'], 'findFirst' | 'updateMany'>;
export const C001_DELIVERY_VERSION = 'C-001/2.0.0';
const unconfirmed = {
  type: ORDER_CONFIRMATION, state: NotificationDeliveryState.PENDING, payloadVersion: C001_DELIVERY_VERSION,
  attemptCount: 1, sentAt: null, providerMessageId: null,
};

function deliveryTag(id: string): string {
  return `c001-${id}`;
}

export function readC001EmailSettings(env: NodeJS.ProcessEnv): C001EmailSettings | null {
  if (env.C001_EMAIL_ENABLED !== 'true') return null;
  return readCheckoutEmailSettings(env);
}

export function readCheckoutEmailSettings(env: NodeJS.ProcessEnv): C001EmailSettings {
  const encodedKey = env.C001_EMAIL_ENCRYPTION_KEY ?? '';
  const key = Buffer.from(encodedKey, 'base64');
  const origin = URL.parse(env.G1_WEB_ORIGIN ?? '');
  if (env.BREVO_ENABLED !== 'true' || env.MAIL_PROVIDER !== 'brevo' ||
      key.length !== 32 || key.toString('base64') !== encodedKey ||
      !origin || origin.protocol !== 'https:' || origin.origin !== env.G1_WEB_ORIGIN) {
    throw new Error('C001_EMAIL_CONFIG_INVALID');
  }
  return { key, webOrigin: origin.origin };
}

function operationRecipientContext(operationId: string, customerId: string): Buffer {
  return Buffer.from(`c001-operation:${operationId}:${customerId}`, 'utf8');
}

function deliveryRecipientContext(orderId: string, customerId: string): Buffer {
  return Buffer.from(`c001:${orderId}:${customerId}`, 'utf8');
}

function seal(settings: C001EmailSettings, email: string, context: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', settings.key, iv, { authTagLength: 16 });
  cipher.setAAD(context);
  const encrypted = Buffer.concat([cipher.update(email, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

function open(settings: C001EmailSettings, sealedValue: Uint8Array, context: Buffer): string | null {
  try {
    const sealed = Buffer.from(sealedValue);
    const decipher = createDecipheriv('aes-256-gcm', settings.key, sealed.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(context);
    decipher.setAuthTag(sealed.subarray(12, 28));
    const email = Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8');
    return isEmail(email) ? email : null;
  } catch {
    return null;
  }
}

export function encryptC001OperationRecipient(
  settings: C001EmailSettings,
  operationId: string,
  customerId: string,
  email: string,
): Buffer {
  if (!isEmail(email)) throw new Error('C001_EMAIL_RECIPIENT_INVALID');
  return seal(settings, email, operationRecipientContext(operationId, customerId));
}

function decryptOperationRecipient(
  settings: C001EmailSettings,
  operation: Pick<Operation, 'id' | 'customerId' | 'confirmationEmailEncrypted'>,
): string | null {
  if (!operation.confirmationEmailEncrypted) return null;
  return open(settings, operation.confirmationEmailEncrypted,
    operationRecipientContext(operation.id, operation.customerId));
}

function sealDeliveryRecipient(settings: C001EmailSettings, email: string, orderId: string, customerId: string): Buffer {
  return seal(settings, email, deliveryRecipientContext(orderId, customerId));
}

export function openC001DeliveryRecipient(
  settings: C001EmailSettings,
  row: { recipientEmailEncrypted: Uint8Array; externalOrderId: string; customerId: string },
): string | null {
  return open(settings, row.recipientEmailEncrypted, deliveryRecipientContext(row.externalOrderId, row.customerId));
}

function unavailable() {
  return new ServiceUnavailableException({ error: { code: 'C001_CONFIRMATION_UNAVAILABLE' } });
}

export async function completeC001EmailOperation(
  prisma: Pick<PrismaService, '$transaction'>,
  settings: C001EmailSettings,
  operation: Pick<Operation, 'id' | 'customerId' | 'externalOrderId' | 'confirmationEmailEncrypted'>,
  order: SalesOrder,
  completedAt: Date,
): Promise<Operation> {
  const totalCents = Math.round(order.total.amount * 100);
  const recipient = decryptOperationRecipient(settings, operation);
  if (!recipient || operation.externalOrderId !== order.pedidoId ||
      order.estado !== 'PAGADO' || !ORDER_ID.test(order.pedidoId) || order.total.currency !== 'PEN' ||
      !Number.isSafeInteger(totalCents) || totalCents < 0) throw unavailable();

  return prisma.$transaction(async tx => {
    const where = { id: operation.id, customerId: operation.customerId, externalOrderId: order.pedidoId };
    const transition = await tx.checkoutOperation.updateMany({
      where: { ...where, state: CheckoutOperationState.SUBMITTED },
      data: {
        state: CheckoutOperationState.SUCCEEDED,
        failureCode: null,
        completedAt,
        confirmationEmailEncrypted: null,
      },
    });
    const confirmed = await tx.checkoutOperation.findFirst({ where });
    if (confirmed?.state !== CheckoutOperationState.SUCCEEDED || !confirmed.completedAt) throw unavailable();

    if (transition.count === 1) {
      await removePurchasedCartItems(tx, confirmed);
      await tx.notificationDelivery.createMany({
        skipDuplicates: true,
        data: {
          type: ORDER_CONFIRMATION,
          eventKey: `c001:${order.pedidoId}`,
          externalOrderId: order.pedidoId,
          customerId: operation.customerId,
          recipientEmailEncrypted: sealDeliveryRecipient(settings, recipient, order.pedidoId, operation.customerId),
          payloadVersion: C001_DELIVERY_VERSION,
          confirmationSnapshot: {
            checkoutOperationId: confirmed.id,
            completedAt: confirmed.completedAt.toISOString(),
            totalCents,
          },
        },
      });
    }
    return confirmed;
  });
}

export async function processC001EmailDelivery(queue: Queue, settings: C001EmailSettings, transport: CommercialMailTransport) {
  const pending = {
    type: ORDER_CONFIRMATION,
    state: NotificationDeliveryState.PENDING,
    attemptCount: 0,
    payloadVersion: C001_DELIVERY_VERSION,
  };
  const row = await queue.findFirst({ where: pending, orderBy: { createdAt: 'asc' } });
  if (!row) return { status: 'idle' } as const;
  const correlationId = deliveryTag(row.id);

  const snapshot = row.confirmationSnapshot;
  const to = openC001DeliveryRecipient(settings, row);
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) ||
      typeof snapshot.checkoutOperationId !== 'string' || !UUID.test(snapshot.checkoutOperationId) ||
      typeof snapshot.completedAt !== 'string' || Number.isNaN(Date.parse(snapshot.completedAt)) ||
      typeof snapshot.totalCents !== 'number' || !Number.isSafeInteger(snapshot.totalCents) || snapshot.totalCents < 0 ||
      !to || !ORDER_ID.test(row.externalOrderId) || row.eventKey !== `c001:${row.externalOrderId}` ||
      row.payloadVersion !== C001_DELIVERY_VERSION) {
    const quarantine = await queue.updateMany({
      where: { id: row.id, ...pending },
      data: { state: NotificationDeliveryState.SUPPRESSED },
    });
    if (quarantine.count === 1) {
      qaDiagnostic('c001_delivery_state', { flow: 'C-001', correlationId, state: 'SUPPRESSED', outcome: 'invalid_snapshot' });
      return { status: 'invalid_snapshot', deliveryId: row.id } as const;
    }
    return { status: 'contended' } as const;
  }
  const lastAttemptAt = new Date(Math.max(Date.now(), row.createdAt.getTime() + 1));
  // The claim commits before the provider call. An uncertain attempt is never sent again automatically.
  const claim = await queue.updateMany({
    where: { id: row.id, ...pending },
    data: { attemptCount: 1, lastAttemptAt },
  });
  if (claim.count !== 1) {
    qaDiagnostic('c001_delivery_state', { flow: 'C-001', correlationId, state: 'PENDING', outcome: 'claim_contended' });
    return { status: 'contended' } as const;
  }
  qaDiagnostic('c001_delivery_state', { flow: 'C-001', correlationId, state: 'PENDING', outcome: 'attempt_claimed', attemptCount: 1 });

  const webOrigin = settings.webOrigin;
  const orderUrl = new URL(`/mis-pedidos/${row.externalOrderId}`, webOrigin).href;
  const receipt = await deliverCommercialMail({
    type: ORDER_CONFIRMATION,
    orderId: row.externalOrderId,
    state: 'PAGADO',
    occurredAt: snapshot.completedAt,
    totalCents: snapshot.totalCents,
  }, to, { marketplaceOrigin: webOrigin, orderUrl, trackingUrl: orderUrl, supportUrl: orderUrl }, transport, deliveryTag(row.id))
    .catch(() => null);

  if (receipt?.status !== 'accepted') {
    qaDiagnostic('c001_delivery_state', { flow: 'C-001', correlationId, state: 'PENDING', outcome: 'unconfirmed' });
    return { status: 'unconfirmed', deliveryId: row.id } as const;
  }
  if (!await recordAcceptance(queue, row.id, lastAttemptAt, receipt.messageId)) {
    qaDiagnostic('c001_delivery_state', { flow: 'C-001', correlationId, state: 'PENDING', outcome: 'acceptance_write_contended' });
    return { status: 'contended' } as const;
  }
  qaDiagnostic('c001_delivery_state', { flow: 'C-001', correlationId, state: 'SENT', outcome: 'provider_accepted', httpStatus: receipt.httpStatus });
  return { status: 'sent', deliveryId: row.id, httpStatus: receipt.httpStatus } as const;
}

async function recordAcceptance(queue: Queue, id: string, lastAttemptAt: Date, messageId: string): Promise<boolean> {
  const { count } = await queue.updateMany({
    where: { ...unconfirmed, id, lastAttemptAt },
    data: {
      state: NotificationDeliveryState.SENT,
      sentAt: new Date(Math.max(Date.now(), lastAttemptAt.getTime())),
      providerMessageId: messageId,
    },
  });
  return count === 1;
}

export async function reconcileC001EmailDelivery(
  queue: Queue,
  id: string,
  lookup: (tag: string, attemptedAt: Date) => Promise<string | null>,
) {
  if (!UUID.test(id)) return 'invalid_delivery';
  const correlationId = deliveryTag(id);
  const row = await queue.findFirst({ where: { ...unconfirmed, id }, select: { lastAttemptAt: true } });
  if (!row?.lastAttemptAt) {
    qaDiagnostic('c001_reconciliation_finished', { flow: 'C-001', correlationId, outcome: 'not_pending' });
    return 'not_pending';
  }
  let messageId: string | null;
  try {
    messageId = await lookup(deliveryTag(id), row.lastAttemptAt);
  } catch {
    qaDiagnostic('c001_reconciliation_finished', { flow: 'C-001', correlationId, outcome: 'lookup_unavailable' });
    return 'lookup_unavailable';
  }
  if (!messageId) {
    qaDiagnostic('c001_reconciliation_finished', { flow: 'C-001', correlationId, outcome: 'unconfirmed' });
    return 'unconfirmed';
  }
  const reconciled = await recordAcceptance(queue, id, row.lastAttemptAt, messageId);
  qaDiagnostic('c001_reconciliation_finished', { flow: 'C-001', correlationId, state: reconciled ? 'SENT' : 'PENDING',
    outcome: reconciled ? 'reconciled' : 'contended' });
  return reconciled ? 'reconciled' : 'contended';
}

@Injectable()
export class C001EmailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(C001EmailService.name);
  private settings?: C001EmailSettings;
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    try {
      const settings = readC001EmailSettings(process.env);
      if (!settings) return;
      const transport = createConfiguredCommercialMailTransport(process.env);
      this.settings = settings;
      this.timer = setInterval(() => {
        if (this.pending) return;
        this.pending = this.poll(settings, transport).finally(() => { this.pending = undefined; });
      }, POLL_MS);
      this.timer.unref();
    } catch {
      this.logger.error('C001_EMAIL_CONFIG_INVALID');
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.pending;
  }

  encryptRecipient(operationId: string, customerId: string, email: string): Buffer | undefined {
    if (!this.settings) return undefined;
    return encryptC001OperationRecipient(this.settings, operationId, customerId, email);
  }

  isEnabledFor(operation: Pick<Operation, 'id' | 'customerId' | 'confirmationEmailEncrypted'>): boolean {
    if (!this.settings || !operation.confirmationEmailEncrypted) return false;
    if (!decryptOperationRecipient(this.settings, operation)) throw unavailable();
    return true;
  }

  async completePaidOperation(operation: Operation, order: SalesOrder, completedAt: Date): Promise<Operation> {
    if (!this.settings) throw unavailable();
    try {
      return await completeC001EmailOperation(this.prisma, this.settings, operation, order, completedAt);
    } catch {
      this.logger.warn('C001_EMAIL_CONFIRMATION_UNAVAILABLE');
      throw unavailable();
    }
  }

  private async poll(settings: C001EmailSettings, transport: CommercialMailTransport): Promise<void> {
    try {
      const result = await processC001EmailDelivery(this.prisma.notificationDelivery, settings, transport);
      if (result.status === 'sent') this.logger.log(result);
      if (result.status === 'unconfirmed' || result.status === 'invalid_snapshot') this.logger.warn(result);
    } catch {
      this.logger.error('C001_EMAIL_QUEUE_UNAVAILABLE');
    }
  }
}
