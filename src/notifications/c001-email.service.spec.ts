import { CheckoutOperationState } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  C001_DELIVERY_VERSION,
  completeC001EmailOperation,
  encryptC001OperationRecipient,
  processC001EmailDelivery,
  readC001EmailSettings,
  type C001EmailSettings,
} from './c001-email.service';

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
      update: jest.fn().mockResolvedValue(row),
    };
    const transport = { send: jest.fn().mockResolvedValue({ messageId: 'brevo-message-1', httpStatus: 201 }) };
    await expect(processC001EmailDelivery(queue as never, settings, transport))
      .resolves.toMatchObject({ status: 'sent', httpStatus: 201 });
    expect(transport.send).toHaveBeenCalledWith(expect.objectContaining({ to: email }));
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
