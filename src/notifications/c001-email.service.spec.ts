import { CheckoutOperationState, NotificationDeliveryState, type NotificationDelivery } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  C001_DELIVERY_VERSION,
  completeC001EmailOperation,
  encryptC001OperationRecipient,
  processC001EmailDelivery,
  readC001EmailSettings,
  reconcileC001EmailDelivery,
  type C001EmailSettings,
} from './c001-email.service';
import { createBrevoAcceptanceLookup, createConfiguredCommercialMailTransport } from './commercial-mail-transport';

describe('C-001 email configuration', () => {
  const env = {
    C001_EMAIL_ENABLED: 'true',
    BREVO_ENABLED: 'true',
    MAIL_PROVIDER: 'brevo',
    C001_EMAIL_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    G1_WEB_ORIGIN: 'https://marketplace.example.org',
  };

  it('stays disabled by default and accepts a valid production configuration', () => {
    expect(readC001EmailSettings({})).toBeNull();
    expect(readC001EmailSettings({ ...env, C001_EMAIL_ENABLED: 'false' })).toBeNull();
    expect(readC001EmailSettings(env)).toMatchObject({ webOrigin: env.G1_WEB_ORIGIN });
  });

  it.each([
    { BREVO_ENABLED: 'false' },
    { MAIL_PROVIDER: 'mailpit' },
    { C001_EMAIL_ENCRYPTION_KEY: '' },
    { C001_EMAIL_ENCRYPTION_KEY: Buffer.alloc(31, 1).toString('base64') },
    { G1_WEB_ORIGIN: 'http://marketplace.example.org' },
  ])('rejects an invalid enabled configuration: %j', overrides => {
    expect(() => readC001EmailSettings({ ...env, ...overrides })).toThrow('C001_EMAIL_CONFIG_INVALID');
  });
});

describe('C-001 delivery to the checkout contact email', () => {
  const settings: C001EmailSettings = {
    key: Buffer.alloc(32, 1),
    webOrigin: 'https://marketplace.example.org',
  };
  const customerId = '11111111-1111-4111-8111-111111111111';
  const operationId = '22222222-2222-4222-8222-222222222222';
  const email = 'buyer-selected@example.net';
  const order = {
    pedidoId: 'PED-2026-90001',
    estado: 'PAGADO' as const,
    total: { amount: 79.9, currency: 'PEN' as const },
    createdAt: '2026-12-03T12:00:00.000Z',
  };

  it('queues the exact encrypted checkout email once and sends it after the paid transition', async () => {
    const completedAt = new Date('2026-12-03T12:01:00.000Z');
    const operation = {
      id: operationId,
      customerId,
      externalOrderId: order.pedidoId,
      confirmationEmailEncrypted: encryptC001OperationRecipient(settings, operationId, customerId, email),
    };
    const cartId = '33333333-3333-4333-8333-333333333333';
    const itemId = '44444444-4444-4444-8444-444444444444';
    const confirmed = { ...operation, cartId, state: CheckoutOperationState.SUCCEEDED, completedAt,
      preparedQuoteSnapshot: { purchasedCartItems: [{ id: itemId, quantity: 2 }] } };
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      $queryRaw: jest.fn(),
      cart: { findFirst: jest.fn().mockResolvedValue({ items: [{ id: itemId, quantity: 2 }] }), update: jest.fn() },
      cartItem: { delete: jest.fn() },
      checkoutOperation: {
        updateMany: jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }),
        findFirst: jest.fn().mockResolvedValue(confirmed),
      },
      notificationDelivery: { createMany },
    };
    const prisma = {
      $transaction: jest.fn(async (action: (transaction: typeof tx) => Promise<unknown>) => action(tx)),
    } as unknown as Pick<PrismaService, '$transaction'>;

    await completeC001EmailOperation(prisma, settings, operation, order, completedAt);
    await completeC001EmailOperation(prisma, settings, operation, order, completedAt);

    expect(createMany).toHaveBeenCalledTimes(1);
    expect(tx.cartItem.delete).toHaveBeenCalledTimes(1);
    expect(tx.cartItem.delete).toHaveBeenCalledWith({ where: { id: itemId } });
    expect(tx.cart.update).toHaveBeenCalledWith({ where: { id: cartId }, data: { version: { increment: 1 } } });
    const delivery = createMany.mock.calls[0][0].data;
    expect(delivery).toMatchObject({
      type: 'ORDER_CONFIRMATION',
      eventKey: `c001:${order.pedidoId}`,
      externalOrderId: order.pedidoId,
      customerId,
      payloadVersion: C001_DELIVERY_VERSION,
      confirmationSnapshot: { checkoutOperationId: operationId, totalCents: 7990 },
    });
    expect(Buffer.from(delivery.recipientEmailEncrypted).includes(Buffer.from(email))).toBe(false);

    const row = { ...delivery, id: 'delivery-1', createdAt: new Date() };
    const queue = {
      findFirst: jest.fn().mockResolvedValue(row),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const transport = { send: jest.fn().mockResolvedValue({ messageId: 'brevo-message-1', httpStatus: 201 }) };
    await expect(processC001EmailDelivery(queue as never, settings, transport))
      .resolves.toMatchObject({ status: 'sent', httpStatus: 201 });
    expect(transport.send).toHaveBeenCalledWith(expect.objectContaining({ to: email }));
    expect(queue.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({ id: row.id, state: 'PENDING', attemptCount: 1, providerMessageId: null }),
      data: { state: 'SENT', sentAt: expect.any(Date), providerMessageId: 'brevo-message-1' },
    });
  });

  it('reconciles a Brevo acceptance after the POST response is lost without sending again', async () => {
    const deliveryId = '33333333-3333-4333-8333-333333333333';
    const completedAt = new Date(Date.now() - 60_000);
    const operation = {
      id: operationId, customerId, externalOrderId: order.pedidoId,
      confirmationEmailEncrypted: encryptC001OperationRecipient(settings, operationId, customerId, email),
    };
    const row: Partial<NotificationDelivery> = {
      id: deliveryId, createdAt: completedAt, state: NotificationDeliveryState.PENDING,
      attemptCount: 0, lastAttemptAt: null, sentAt: null, providerMessageId: null,
    };
    const matches = (where: Partial<NotificationDelivery>) => Object.entries(where)
      .every(([column, value]) => row[column as keyof NotificationDelivery] === value);
    const queue = {
      createMany: jest.fn(async ({ data }: { data: Partial<NotificationDelivery> }) => {
        Object.assign(row, data);
        return { count: 1 };
      }),
      findFirst: jest.fn(async ({ where }: { where: Partial<NotificationDelivery> }) => matches(where) ? { ...row } : null),
      updateMany: jest.fn(async ({ where, data }: { where: Partial<NotificationDelivery>; data: Partial<NotificationDelivery> }) => {
        if (!matches(where)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    };
    const tx = {
      checkoutOperation: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirst: jest.fn().mockResolvedValue({ ...operation, state: CheckoutOperationState.SUCCEEDED, completedAt }),
      }, notificationDelivery: queue,
    };
    const prisma = {
      $transaction: async (action: (db: typeof tx) => unknown) => action(tx),
    } as unknown as Pick<PrismaService, '$transaction'>;
    const confirmed = await completeC001EmailOperation(prisma, settings, operation, order, completedAt);
    expect(confirmed.state).toBe('SUCCEEDED');

    const env = { MAIL_PROVIDER: 'brevo', BREVO_ENABLED: 'true', BREVO_API_KEY: 'unit-test-only', BREVO_SENDER_EMAIL: 'sender@example.test' };
    const messageId = 'qa-provider-receipt';
    const accepted: Array<{ event: string; tag: string; messageId: string; date: string }> = [];
    const fetchImpl = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>().mockImplementation(async (input, request) => {
      if (request?.method === 'POST') {
        const { tags } = JSON.parse(String(request.body));
        accepted.push({ event: 'requests', tag: tags[0], messageId, date: new Date().toISOString() });
        throw new Error('connection lost after acceptance');
      }
      const url = new URL(String(input));
      expect(url.pathname).toBe('/v3/smtp/statistics/events');
      expect(url.searchParams.get('event')).toBe('requests');
      expect(url.searchParams.has('email')).toBe(false);
      return Response.json({ events: accepted.filter(({ tag }) => url.searchParams.get('tags') === JSON.stringify([tag])) });
    });
    const transport = createConfiguredCommercialMailTransport(env, fetchImpl);
    const lookup = createBrevoAcceptanceLookup(env, fetchImpl);
    const poll = () => processC001EmailDelivery(queue as never, settings, transport);
    await expect(reconcileC001EmailDelivery(queue as never, deliveryId, lookup)).resolves.toBe('not_pending');
    await expect(poll()).resolves.toEqual({ status: 'unconfirmed', deliveryId });
    expect(row).toMatchObject({ state: 'PENDING', attemptCount: 1, sentAt: null, providerMessageId: null });
    await expect(poll()).resolves.toEqual({ status: 'idle' });

    await expect(reconcileC001EmailDelivery(queue as never, deliveryId, lookup)).resolves.toBe('reconciled');
    await expect(reconcileC001EmailDelivery(queue as never, deliveryId, lookup)).resolves.toBe('not_pending');
    await expect(poll()).resolves.toEqual({ status: 'idle' });
    expect(row).toMatchObject({ state: 'SENT', attemptCount: 1, providerMessageId: messageId, sentAt: expect.any(Date) });
    expect(accepted).toHaveLength(1);
    expect(accepted[0].tag).toBe(`c001-${deliveryId}`);
    expect(fetchImpl.mock.calls.map(([, request]) => request?.method)).toEqual(['POST', 'GET']);
    expect(tx.checkoutOperation.updateMany).toHaveBeenCalledTimes(1);
  });

  it('does not update an attempt without evidence or overwrite a concurrent finalization', async () => {
    const id = '33333333-3333-4333-8333-333333333333';
    const lastAttemptAt = new Date();
    const queue = {
      findFirst: jest.fn().mockResolvedValue({ lastAttemptAt }),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    };
    const lookup = jest.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('activity unavailable'))
      .mockResolvedValueOnce('qa-provider-receipt');
    await expect(reconcileC001EmailDelivery(queue as never, 'invalid', lookup)).resolves.toBe('invalid_delivery');
    expect(queue.findFirst).not.toHaveBeenCalled();
    await expect(reconcileC001EmailDelivery(queue as never, id, lookup)).resolves.toBe('unconfirmed');
    await expect(reconcileC001EmailDelivery(queue as never, id, lookup)).resolves.toBe('lookup_unavailable');
    expect(queue.updateMany).not.toHaveBeenCalled();
    await expect(reconcileC001EmailDelivery(queue as never, id, lookup)).resolves.toBe('contended');
    expect(queue.updateMany).toHaveBeenCalledWith({
      where: {
        id, type: 'ORDER_CONFIRMATION', payloadVersion: C001_DELIVERY_VERSION,
        state: 'PENDING', attemptCount: 1, lastAttemptAt, sentAt: null, providerMessageId: null,
      },
      data: { state: 'SENT', sentAt: expect.any(Date), providerMessageId: 'qa-provider-receipt' },
    });
  });

  it('rejects a non-paid order, a mismatched Sales ID, and an invalid recipient', async () => {
    const operation = {
      id: operationId,
      customerId,
      externalOrderId: order.pedidoId,
      confirmationEmailEncrypted: encryptC001OperationRecipient(settings, operationId, customerId, email),
    };
    const transaction = { $transaction: jest.fn() } as unknown as Pick<PrismaService, '$transaction'>;
    await expect(completeC001EmailOperation(transaction, settings, operation, { ...order, estado: 'CREADO' }, new Date()))
      .rejects.toMatchObject({ response: { error: { code: 'C001_CONFIRMATION_UNAVAILABLE' } } });
    await expect(completeC001EmailOperation(transaction, settings, operation, { ...order, pedidoId: 'PED-2026-90002' }, new Date()))
      .rejects.toMatchObject({ response: { error: { code: 'C001_CONFIRMATION_UNAVAILABLE' } } });
    expect(() => encryptC001OperationRecipient(settings, operationId, customerId, 'not-an-email'))
      .toThrow('C001_EMAIL_RECIPIENT_INVALID');
    expect(transaction.$transaction).not.toHaveBeenCalled();
  });
});
