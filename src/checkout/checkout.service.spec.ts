import { Logger, NotFoundException } from '@nestjs/common';
import { CheckoutOperationState } from '@prisma/client';
import { createHash } from 'node:crypto';
import { C001EmailService } from '../notifications/c001-email.service';
import { PrismaService } from '../prisma/prisma.service';
import { CheckoutService } from './checkout.service';
import { CheckoutContactDto } from './dto/contact.dto';
import { MarketplaceGateway } from './external/marketplace.gateway';
import { ProviderError } from './external/provider-error';
import { QuotesService } from './quotes.service';

describe('CheckoutService', () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const operationId = '44444444-4444-4444-8444-444444444444';
  const quote = {
    quoteId: 'Q-1',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    subtotal: { amount: 340, currency: 'PEN' },
    discount: { amount: 0, currency: 'PEN' },
    shipping: { amount: 15, currency: 'PEN', estimatedDays: 2 },
    total: { amount: 355, currency: 'PEN' },
    lines: [{ sku: 'AERO-42-BLK', quantity: 2 }],
    addressId: 'ADR-1',
    cartVersion: 8,
    sources: { pricing: 'MOCK' as const, shipping: 'MOCK' as const, benefits: 'MOCK' as const, inventoryRevalidation: 'MOCK' as const },
  };
  const cart = {
    id: '55555555-5555-4555-8555-555555555555',
    version: 8,
    state: 'ACTIVE',
    items: [{ sku: 'AERO-42-BLK', quantity: 2 }],
  };

  let prisma: {
    cart: {
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      delete: jest.Mock;
    };
    checkoutOperation: {
      create: jest.Mock;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
  };
  let gateway: jest.Mocked<Pick<
    MarketplaceGateway,
    | 'listAddresses'
    | 'createAddress'
    | 'createQuote'
    | 'applyBenefit'
    | 'revalidate'
    | 'createOrder'
    | 'getOrder'
    | 'getOrderByIdempotencyKey'
    | 'isG6ReadOnlyMode'
    | 'usesG5Sales'
    | 'usesG5ContractProductFallback'
  >>;
  let service: CheckoutService;
  let quotes: QuotesService;

  const baseOperation = () => ({
    id: operationId,
    customerId,
    cartId: cart.id,
    idempotencyKey: 'prep-key',
    requestFingerprint: 'fingerprint',
    state: CheckoutOperationState.PREPARED,
    preparedQuoteId: quote.quoteId,
    preparedCartVersion: quote.cartVersion,
    preparedAddressId: quote.addressId,
    preparedExpiresAt: new Date(quote.expiresAt),
    preparedTotalAmount: quote.total.amount,
    preparedTotalCurrency: quote.total.currency,
    preparedLines: quote.lines,
    revalidatedAt: new Date(),
    orderIdempotencyKey: null as string | null,
    externalOrderId: null as string | null,
    confirmationEmailEncrypted: null as Uint8Array | null,
    failureCode: null as string | null,
    createdAt: new Date(),
    completedAt: null as Date | null,
  });

  beforeEach(() => {
    prisma = {
      cart: {
        findFirst: jest.fn().mockResolvedValue(cart),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn(),
      },
      checkoutOperation: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    gateway = {
      listAddresses: jest.fn().mockResolvedValue([
        {
          addressId: 'ADR-1',
          street: 'Av. Lima 123',
          district: 'Miraflores',
          province: 'Lima',
          department: 'Lima',
          phone: '999999999',
        },
      ]),
      createAddress: jest.fn(),
      createQuote: jest.fn().mockResolvedValue(quote),
      applyBenefit: jest.fn(),
    revalidate: jest.fn().mockResolvedValue({ available: true, revalidatedAt: new Date().toISOString(), source: 'MOCK' }),
      createOrder: jest.fn(),
      getOrder: jest.fn(),
      getOrderByIdempotencyKey: jest.fn().mockResolvedValue({
        pedidoId: 'PED-2026-00001',
        estado: 'CREADO',
        total: { amount: 355, currency: 'PEN' },
        createdAt: new Date().toISOString(),
      }),
      isG6ReadOnlyMode: jest.fn().mockReturnValue(false),
      usesG5Sales: jest.fn().mockReturnValue(false),
      usesG5ContractProductFallback: jest.fn().mockReturnValue(false),
    };
    quotes = new QuotesService();
    service = new CheckoutService(
      prisma as unknown as PrismaService,
      gateway as unknown as MarketplaceGateway,
      quotes,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it('keeps an existing PREPARED operation unchanged if read-only mode is enabled before order creation', async () => {
    const prepared = baseOperation();
    prisma.checkoutOperation.findFirst.mockResolvedValue(prepared);
    gateway.isG6ReadOnlyMode.mockReturnValue(true);

    await expect(service.createOrder(
      customerId,
      { checkoutOperationId: operationId, contact: {} as CheckoutContactDto },
      'order-key',
    )).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'CHECKOUT_READ_ONLY_MODE' } },
    });

    expect(prepared.state).toBe(CheckoutOperationState.PREPARED);
    expect(prisma.checkoutOperation.findFirst).not.toHaveBeenCalled();
    expect(prisma.checkoutOperation.updateMany).not.toHaveBeenCalled();
    expect(prisma.checkoutOperation.update).not.toHaveBeenCalled();
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it('creates a quote only for an address returned to the owner and their current cart version', async () => {
    const created = await service.createQuote(
      customerId,
      'valid-test-token',
      { addressId: 'ADR-1', cartVersion: 8 },
    );
    expect(created).toEqual(quote);
    expect(prisma.cart.findFirst).toHaveBeenCalledWith({
      where: { customerId, state: 'ACTIVE' },
      include: { items: true },
      orderBy: { updatedAt: 'desc' },
    });
    expect(gateway.createQuote).toHaveBeenCalledWith({
      address: expect.objectContaining({ addressId: 'ADR-1' }),
      addressId: 'ADR-1',
      cartVersion: cart.version,
      lines: cart.items.map(({ sku, quantity }) => ({ sku, quantity })),
    }, customerId);
    expect(gateway.listAddresses).toHaveBeenCalledWith(customerId, 'valid-test-token');
    expect(quotes.get(customerId, 'Q-1')).toEqual(quote);

    await expect(
      service.createQuote(customerId, 'valid-test-token', { addressId: 'ADR-OTHER', cartVersion: 8 }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns a stock conflict when the quoting provider reports insufficient stock', async () => {
    gateway.createQuote.mockRejectedValue(new ProviderError(409, 'STOCK_NOT_AVAILABLE'));

    await expect(service.createQuote(
      customerId,
      'valid-test-token',
      { addressId: 'ADR-1', cartVersion: 8 },
    )).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'STOCK_NOT_AVAILABLE' } },
    });

    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it('passes all persisted SKU, quantity and product IDs to the quoting gateway', async () => {
    const lines = [
      { sku: 'SKU-A', quantity: 2, productId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      { sku: 'SKU-B', quantity: 3, productId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    ];
    prisma.cart.findFirst.mockResolvedValue({ ...cart, items: lines.map((line) => ({ ...line, unitPrice: 1 })) });
    gateway.createQuote.mockResolvedValue({ ...quote, lines });

    await service.createQuote(customerId, 'valid-test-token', { addressId: 'ADR-1', cartVersion: 8 });

    expect(gateway.createQuote).toHaveBeenCalledWith(expect.objectContaining({ lines }), customerId);
  });

  it('rejects B using A synthetic address before quoting and preserves A cart and quote context', async () => {
    const customerA = '11111111-1111-4111-8111-111111111111';
    const customerB = '22222222-2222-4222-8222-222222222222';
    const addressA = {
      addressId: 'ADR-A01-A',
      street: 'Synthetic A street',
      district: 'Synthetic district A',
      province: 'Lima',
      department: 'Lima',
      phone: '900000001',
    };
    const addressB = {
      addressId: 'ADR-A01-B',
      street: 'Synthetic B street',
      district: 'Synthetic district B',
      province: 'Lima',
      department: 'Lima',
      phone: '900000002',
    };
    const quoteA = { ...quote, quoteId: 'Q-A01-A', addressId: addressA.addressId };
    const quoteABefore = structuredClone(quoteA);
    const cartA = {
      ...cart,
      id: 'cart-a01-a',
      items: [{ sku: 'SKU-A01-A', quantity: 1 }],
    };
    const cartB = {
      ...cart,
      id: 'cart-a01-b',
      items: [{ sku: 'SKU-A01-B', quantity: 2 }],
    };
    const cartsByOwner = new Map([[customerA, cartA], [customerB, cartB]]);
    const cartsReturned: typeof cart[] = [];
    const cartABefore = structuredClone(cartA);
    const cartBBefore = structuredClone(cartB);
    prisma.cart.findFirst.mockImplementation(async ({ where }: { where: { customerId: string } }) => {
      const found = cartsByOwner.get(where.customerId);
      if (found) cartsReturned.push(found);
      return found ?? null;
    });
    quotes.replace(customerA, quoteA);
    gateway.listAddresses.mockImplementation(async (requestedCustomerId) =>
      requestedCustomerId === customerA ? [addressA] : [addressB]);

    await expect(service.createQuote(
      customerB,
      'synthetic-token-B',
      { addressId: addressA.addressId, cartVersion: 8 },
    )).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.cart.findFirst).toHaveBeenCalledWith({
      where: { customerId: customerB, state: 'ACTIVE' },
      include: { items: true },
      orderBy: { updatedAt: 'desc' },
    });
    expect(cartsReturned).toEqual([cartB]);
    expect(gateway.listAddresses).toHaveBeenCalledWith(customerB, 'synthetic-token-B');
    expect(gateway.createQuote).not.toHaveBeenCalled();
    expect(prisma.cart.create).not.toHaveBeenCalled();
    expect(prisma.cart.update).not.toHaveBeenCalled();
    expect(prisma.cart.updateMany).not.toHaveBeenCalled();
    expect(prisma.cart.delete).not.toHaveBeenCalled();
    expect(prisma.checkoutOperation.updateMany).not.toHaveBeenCalled();
    expect(cartA).toEqual(cartABefore);
    expect(cartB).toEqual(cartBBefore);
    expect(quotes.get(customerA, quoteA.quoteId)).toBe(quoteA);
    expect(quotes.get(customerA, quoteA.quoteId)).toEqual(quoteABefore);
    expect(quotes.get(customerB, quoteA.quoteId)).toBeUndefined();
  });

  it('preserves an existing PREPARED operation when a G6 read-only quote is refreshed', async () => {
    const prepared = baseOperation();
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ data }) => {
      Object.assign(prepared, data);
      return { count: 1 };
    });
    gateway.isG6ReadOnlyMode.mockReturnValue(true);

    await service.createQuote(
      customerId,
      'valid-test-token',
      { addressId: 'ADR-1', cartVersion: 8 },
    );

    expect(gateway.createQuote).toHaveBeenCalled();
    expect(prepared.state).toBe(CheckoutOperationState.PREPARED);
    expect(prisma.checkoutOperation.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a quote provider response bound to a different cart snapshot and preserves the active quote', async () => {
    const previousQuote = { ...quote, quoteId: 'Q-PREVIOUS' };
    quotes.replace(customerId, previousQuote);
    gateway.createQuote.mockResolvedValue({ ...quote, quoteId: 'Q-UNRELATED', cartVersion: 7 });

    await expect(service.createQuote(
      customerId,
      'valid-test-token',
      { addressId: 'ADR-1', cartVersion: 8 },
    )).rejects.toMatchObject({
      status: 503,
      response: { error: { code: 'QUOTE_UNAVAILABLE' } },
    });

    expect(quotes.get(customerId, 'Q-PREVIOUS')).toBe(previousQuote);
    expect(quotes.get(customerId, 'Q-UNRELATED')).toBeUndefined();
  });

  it('rejects a quote request with a stale cart version before calling providers', async () => {
    await expect(service.createQuote(
      customerId,
      'valid-test-token',
      { addressId: 'ADR-1', cartVersion: 7 },
    )).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'CART_CHANGED' } },
    });

    expect(gateway.listAddresses).not.toHaveBeenCalled();
    expect(gateway.createQuote).not.toHaveBeenCalled();
  });

  it('rejects benefit provider output for a different quote context without replacing the active quote', async () => {
    quotes.replace(customerId, quote);
    gateway.applyBenefit.mockResolvedValue({ ...quote, quoteId: 'Q-WRONG', addressId: 'ADR-OTHER' });

    await expect(service.applyBenefit(customerId, { quoteId: 'Q-1', couponCode: 'SAVE20' }))
      .rejects.toMatchObject({
        status: 503,
        response: { error: { code: 'BENEFITS_UNAVAILABLE' } },
      });

    expect(quotes.get(customerId, 'Q-1')).toBe(quote);
    expect(quotes.get(customerId, 'Q-WRONG')).toBeUndefined();
  });

  it('replaces the active quote after a valid benefit response without accumulating a client discount', async () => {
    quotes.replace(customerId, quote);
    const discountedQuote = {
      ...quote,
      quoteId: 'Q-DISCOUNTED',
      discount: { amount: 20, currency: 'PEN' },
      total: { amount: 335, currency: 'PEN' },
      selectedBenefit: {
        type: 'COUPON' as const,
        id: 'COUPON-1',
        discount: { amount: 20, currency: 'PEN' },
      },
    };
    gateway.applyBenefit.mockResolvedValue(discountedQuote);

    const result = await service.applyBenefit(customerId, { quoteId: 'Q-1', couponCode: 'SAVE20' });

    expect(gateway.applyBenefit).toHaveBeenCalledWith(quote, 'SAVE20', customerId);
    expect(result).toBe(discountedQuote);
    expect(quotes.get(customerId, 'Q-1')).toBeUndefined();
    expect(quotes.get(customerId, 'Q-DISCOUNTED')).toBe(discountedQuote);
  });

  it('returns coupon rejection details while retaining a valid automatic promotion', async () => {
    quotes.replace(customerId, quote);
    const automaticPromotionQuote = {
      ...quote,
      quoteId: 'Q-AUTO-PROMO',
      discount: { amount: 5, currency: 'PEN' },
      total: { amount: 350, currency: 'PEN' },
      selectedBenefit: { type: 'PROMOTION' as const, id: 'AUTO-1', discount: { amount: 5, currency: 'PEN' } },
      couponValidation: { valid: false, reason: 'COUPON_NOT_APPLICABLE' },
    };
    gateway.applyBenefit.mockResolvedValue(automaticPromotionQuote);

    const result = await service.applyBenefit(customerId, { quoteId: 'Q-1', couponCode: 'BADCODE' });

    expect(result).toBe(automaticPromotionQuote);
    expect(result.couponValidation).toEqual({ valid: false, reason: 'COUPON_NOT_APPLICABLE' });
    expect(result.selectedBenefit?.type).toBe('PROMOTION');
  });

  it('preserves the active quote when a coupon is rejected by the benefits provider', async () => {
    quotes.replace(customerId, quote);
    gateway.applyBenefit.mockRejectedValue(new ProviderError(422, 'COUPON_NOT_APPLICABLE'));

    await expect(service.applyBenefit(customerId, { quoteId: 'Q-1', couponCode: 'NOPE' }))
      .rejects.toMatchObject({
        status: 422,
        response: { error: { code: 'COUPON_NOT_APPLICABLE' } },
      });

    expect(quotes.get(customerId, 'Q-1')).toBe(quote);
  });

  it('preserves the active quote when the benefits provider times out', async () => {
    quotes.replace(customerId, quote);
    gateway.applyBenefit.mockRejectedValue(new ProviderError(504, 'BENEFITS_TIMEOUT'));

    await expect(service.applyBenefit(customerId, { quoteId: 'Q-1', couponCode: 'SAVE20' }))
      .rejects.toMatchObject({
        status: 503,
        response: { error: { code: 'BENEFITS_UNAVAILABLE' } },
      });

    expect(quotes.get(customerId, 'Q-1')).toBe(quote);
  });

  it('rejects a quote owned by another customer before requesting a benefit', async () => {
    const otherCustomerId = '99999999-9999-4999-8999-999999999999';
    const foreignQuote = { ...quote, quoteId: 'Q-FOREIGN' };
    quotes.replace(otherCustomerId, foreignQuote);

    await expect(service.applyBenefit(customerId, {
      quoteId: 'Q-FOREIGN',
      couponCode: 'SAVE20',
    })).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'QUOTE_EXPIRED' } },
    });

    expect(gateway.applyBenefit).not.toHaveBeenCalled();
    expect(quotes.get(otherCustomerId, 'Q-FOREIGN')).toBe(foreignQuote);
  });

  it('rejects an expired quote before requesting a benefit', async () => {
    const expiredQuote = { ...quote, expiresAt: new Date(Date.now() - 1_000).toISOString() };
    quotes.replace(customerId, expiredQuote);

    await expect(service.applyBenefit(customerId, {
      quoteId: 'Q-1',
      couponCode: 'SAVE20',
    })).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'QUOTE_EXPIRED' } },
    });

    expect(gateway.applyBenefit).not.toHaveBeenCalled();
  });

  it('removes a benefit by requesting a fresh base quote without consuming a coupon', async () => {
    const baseQuote = { ...quote, quoteId: 'Q-BASE' };
    const discountedQuote = {
      ...quote,
      quoteId: 'Q-DISCOUNTED',
      discount: { amount: 20, currency: 'PEN' },
      total: { amount: 335, currency: 'PEN' },
      selectedBenefit: { type: 'COUPON' as const, id: 'COUPON-1', discount: { amount: 20, currency: 'PEN' } },
    };
    quotes.replace(customerId, discountedQuote);
    gateway.applyBenefit.mockResolvedValue(baseQuote);

    const result = await service.applyBenefit(customerId, { quoteId: 'Q-DISCOUNTED' });

    expect(gateway.applyBenefit).toHaveBeenCalledWith(discountedQuote, undefined, customerId);
    expect(result).toBe(baseQuote);
    expect(result.discount.amount).toBe(0);
    expect(result.selectedBenefit).toBeUndefined();
    expect(quotes.get(customerId, 'Q-DISCOUNTED')).toBeUndefined();
    expect(quotes.get(customerId, 'Q-BASE')).toBe(baseQuote);
  });

  it('keeps the same quote object as the active context when a delayed benefit response races a same-ID replacement', async () => {
    quotes.replace(customerId, quote);
    let resolveBenefit!: (value: typeof quote) => void;
    let markBenefitStarted!: () => void;
    const benefitStarted = new Promise<void>((resolve) => { markBenefitStarted = resolve; });
    gateway.applyBenefit.mockImplementation(() => {
      markBenefitStarted();
      return new Promise((resolve) => { resolveBenefit = resolve; });
    });

    const delayedRequest = service.applyBenefit(customerId, { quoteId: 'Q-1', couponCode: 'SAVE20' });
    await benefitStarted;
    const newerSameIdQuote = { ...quote, subtotal: { amount: 500, currency: 'PEN' } };
    quotes.replace(customerId, newerSameIdQuote);
    resolveBenefit({ ...quote, quoteId: 'Q-BENEFIT' });

    await expect(delayedRequest).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'QUOTE_EXPIRED' } },
    });
    expect(quotes.get(customerId, 'Q-1')).toBe(newerSameIdQuote);
    expect(quotes.get(customerId, 'Q-BENEFIT')).toBeUndefined();
  });

  it('maps a provider address 4xx response to ADDRESS_VALIDATION_ERROR', async () => {
    gateway.createAddress.mockRejectedValue(new ProviderError(400, 'ADDRESS_VALIDATION_ERROR'));

    await expect(service.createAddress(customerId, 'valid-test-token', {
      street: 'Av. Lima 123',
      district: 'Miraflores',
      province: 'Lima',
      department: 'Lima',
      phone: '999999999',
    })).rejects.toMatchObject({
      status: 400,
      response: { error: { code: 'ADDRESS_VALIDATION_ERROR' } },
    });
  });

  it('invalidates the owner quote and pending preparation after creating an address', async () => {
    quotes.replace(customerId, quote);
    gateway.createAddress.mockResolvedValue({
      addressId: 'ADR-NEW',
      street: 'Av. Lima 456',
      district: 'San Isidro',
      province: 'Lima',
      department: 'Lima',
      phone: '999999999',
    });

    await service.createAddress(customerId, 'valid-test-token', {
      street: 'Av. Lima 456',
      district: 'San Isidro',
      province: 'Lima',
      department: 'Lima',
      phone: '999999999',
    });

    expect(gateway.createAddress).toHaveBeenCalledWith(customerId, 'valid-test-token', expect.objectContaining({
      street: 'Av. Lima 456',
    }));
    expect(quotes.get(customerId, 'Q-1')).toBeUndefined();
    expect(prisma.checkoutOperation.updateMany).toHaveBeenCalledWith({
      where: {
        customerId,
        state: { in: [CheckoutOperationState.PREPARING, CheckoutOperationState.PREPARED] },
      },
      data: { state: CheckoutOperationState.FAILED, failureCode: 'CHECKOUT_CONTEXT_CHANGED', completedAt: expect.any(Date) },
    });
  });

  it.each([
    ['addressId', { ...quote, addressId: 'ADR-OTHER' }],
    ['cart lines', { ...quote, lines: [{ sku: 'OTHER-SKU', quantity: 2 }] }],
  ])('rejects a quote response with mismatched %s', async (_context, providerQuote) => {
    gateway.createQuote.mockResolvedValue({ ...providerQuote, quoteId: 'Q-MISMATCH' });

    await expect(service.createQuote(
      customerId,
      'valid-test-token',
      { addressId: 'ADR-1', cartVersion: 8 },
    )).rejects.toMatchObject({
      status: 503,
      response: { error: { code: 'QUOTE_UNAVAILABLE' } },
    });

    expect(quotes.get(customerId, 'Q-MISMATCH')).toBeUndefined();
  });

  it('rejects preparation without explicit simulation consent before database or provider work', async () => {
    await expect(service.prepare(
      customerId,
      { quoteId: 'Q-1', cartVersion: 8, simulationConfirmed: false },
      '33333333-3333-4333-8333-333333333333',
    )).rejects.toMatchObject({
      status: 400,
      response: { error: { code: 'SIMULATION_NOT_CONFIRMED' } },
    });

    expect(prisma.checkoutOperation.findUnique).not.toHaveBeenCalled();
    expect(prisma.checkoutOperation.create).not.toHaveBeenCalled();
    expect(gateway.revalidate).not.toHaveBeenCalled();
  });

  it.each([undefined, 'not-an-idempotency-key'])('rejects an invalid preparation key before database or provider work', async key => {
    await expect(service.prepare(
      customerId,
      { quoteId: 'Q-1', cartVersion: 8, simulationConfirmed: true },
      key,
    )).rejects.toMatchObject({
      status: 400,
      response: { error: { code: 'IDEMPOTENCY_KEY_REQUIRED' } },
    });

    expect(prisma.checkoutOperation.findUnique).not.toHaveBeenCalled();
    expect(prisma.checkoutOperation.create).not.toHaveBeenCalled();
    expect(gateway.revalidate).not.toHaveBeenCalled();
  });

  it('records a PREPARED operation only after quantity revalidation', async () => {
    quotes.replace(customerId, quote);
    const prepared = { ...baseOperation(), state: CheckoutOperationState.PREPARING };
    prisma.checkoutOperation.findUnique.mockImplementation(async ({ where }) =>
      where.id ? prepared : null,
    );
    prisma.checkoutOperation.create.mockResolvedValue(prepared);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ where, data }) => {
      if (where.id === operationId && prepared.state === CheckoutOperationState.PREPARING) {
        Object.assign(prepared, data);
        return { count: 1 };
      }
      return { count: 0 };
    });

    const result = await service.prepare(
      customerId,
      { quoteId: 'Q-1', cartVersion: 8, simulationConfirmed: true },
      '33333333-3333-7333-8333-333333333333',
    );

    expect(gateway.revalidate).toHaveBeenCalledWith(quote.lines, customerId, quote.quoteId);
    expect(result).toMatchObject({
      checkoutOperationId: operationId,
      state: 'PREPARED',
      simulationConsent: 'RECORDED',
    });
    expect(prisma.checkoutOperation.create.mock.calls[0][0].data).toHaveProperty(
      'preparedTotalAmount',
    );
    expect(prisma.checkoutOperation.create.mock.calls[0][0].data.preparedQuoteSnapshot).toMatchObject({
      subtotal: quote.subtotal,
      discount: quote.discount,
      shipping: quote.shipping,
      shippingSource: 'MOCK',
    });
  });

  it('claims the anonymous session cart for the authenticated MOCK checkout before quoting', async () => {
    const anonymousCart = {
      ...cart,
      id: '66666666-6666-4666-8666-666666666666',
      anonymousSessionHash: 'session-capability-123456',
    };
    prisma.cart.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(anonymousCart);

    const created = await service.createQuote(
      customerId,
      'valid-test-token',
      { addressId: 'ADR-1', cartVersion: 8 },
      'session-capability-123456',
    );

    expect(created).toEqual(quote);
    expect(prisma.cart.findFirst).toHaveBeenNthCalledWith(2, {
      where: { anonymousSessionHash: 'session-capability-123456', state: 'ACTIVE' },
      include: { items: true },
    });
    expect(prisma.cart.findFirst).toHaveBeenCalledTimes(2);
    expect(gateway.createQuote).toHaveBeenCalledWith(expect.objectContaining({
      lines: [{ sku: 'AERO-42-BLK', quantity: 2 }],
      cartVersion: 8,
    }), customerId);
  });

  it('does not finish preparation against a quote replaced during revalidation', async () => {
    quotes.replace(customerId, quote);
    const preparing = { ...baseOperation(), state: CheckoutOperationState.PREPARING };
    let releaseRevalidation!: (value: { available: boolean; revalidatedAt: string; source: 'G6_REAL' | 'G5_FIXTURE' | 'MOCK' }) => void;
    let markRevalidationStarted!: () => void;
    const revalidationStarted = new Promise<void>((resolve) => { markRevalidationStarted = resolve; });
    const delayedRevalidation = new Promise<{ available: boolean; revalidatedAt: string; source: 'G6_REAL' | 'G5_FIXTURE' | 'MOCK' }>((resolve) => {
      releaseRevalidation = resolve;
    });
    gateway.revalidate.mockImplementation(() => {
      markRevalidationStarted();
      return delayedRevalidation;
    });
    prisma.checkoutOperation.findUnique.mockImplementation(async ({ where }) =>
      where.id ? preparing : null,
    );
    prisma.checkoutOperation.create.mockResolvedValue(preparing);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ where, data }) => {
      if (where.state?.in?.includes(preparing.state) || where.state === preparing.state) {
        Object.assign(preparing, data);
        return { count: 1 };
      }
      return { count: 0 };
    });
    gateway.listAddresses.mockResolvedValue([
      { addressId: 'ADR-1', street: 'Av. Lima 123', district: 'Miraflores', province: 'Lima', department: 'Lima', phone: '999999999' },
      { addressId: 'ADR-2', street: 'Av. Lima 456', district: 'San Isidro', province: 'Lima', department: 'Lima', phone: '999999999' },
    ]);
    gateway.createQuote.mockResolvedValue({ ...quote, quoteId: 'Q-2', addressId: 'ADR-2' });

    const preparingRequest = service.prepare(
      customerId,
      { quoteId: 'Q-1', cartVersion: 8, simulationConfirmed: true },
      '33333333-3333-7333-8333-333333333333',
    );
    await revalidationStarted;

    await service.createQuote(customerId, 'valid-test-token', { addressId: 'ADR-2', cartVersion: 8 });
    releaseRevalidation({ available: true, revalidatedAt: new Date().toISOString(), source: 'MOCK' });

    await expect(preparingRequest).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'REVALIDATION_CHANGED' } },
    });
    expect(preparing.state).toBe(CheckoutOperationState.FAILED);
    expect(preparing.failureCode).toBe('CHECKOUT_CONTEXT_CHANGED');
    expect(gateway.revalidate).toHaveBeenCalledTimes(1);
  });

  it('does not replace a newer prepared quote with a delayed benefit result', async () => {
    quotes.replace(customerId, quote);
    const staleBenefitQuote = {
      ...quote,
      quoteId: 'Q-1-BENEFIT',
      discount: { amount: 20, currency: 'PEN' },
      total: { amount: 335, currency: 'PEN' },
      selectedBenefit: { type: 'COUPON' as const, id: 'SAVE20', discount: { amount: 20, currency: 'PEN' } },
    };
    let releaseBenefit!: (value: typeof staleBenefitQuote) => void;
    let markBenefitStarted!: () => void;
    const benefitStarted = new Promise<void>((resolve) => { markBenefitStarted = resolve; });
    const delayedBenefit = new Promise<typeof staleBenefitQuote>((resolve) => { releaseBenefit = resolve; });
    gateway.applyBenefit.mockImplementation(() => {
      markBenefitStarted();
      return delayedBenefit;
    });
    gateway.listAddresses.mockResolvedValue([
      { addressId: 'ADR-1', street: 'Av. Lima 123', district: 'Miraflores', province: 'Lima', department: 'Lima', phone: '999999999' },
      { addressId: 'ADR-2', street: 'Av. Lima 456', district: 'San Isidro', province: 'Lima', department: 'Lima', phone: '999999999' },
    ]);
    const currentQuote = { ...quote, quoteId: 'Q-2', addressId: 'ADR-2' };
    gateway.createQuote.mockResolvedValue(currentQuote);

    let preparedOperation: (Omit<ReturnType<typeof baseOperation>, 'state'> & { state: CheckoutOperationState }) | null = null;
    prisma.checkoutOperation.findUnique.mockImplementation(async ({ where }) =>
      where.id ? preparedOperation : null,
    );
    prisma.checkoutOperation.create.mockImplementation(async ({ data }) => {
      preparedOperation = { ...baseOperation(), ...data };
      return preparedOperation;
    });
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ where, data }) => {
      if (where.state?.in) {
        if (preparedOperation && where.state.in.includes(preparedOperation.state)) {
          Object.assign(preparedOperation, data);
          return { count: 1 };
        }
        return { count: 0 };
      }
      if (where.state === CheckoutOperationState.PREPARING && preparedOperation?.state === CheckoutOperationState.PREPARING) {
        Object.assign(preparedOperation, data);
        return { count: 1 };
      }
      return { count: 0 };
    });

    const staleBenefitRequest = service.applyBenefit(customerId, { quoteId: 'Q-1', couponCode: 'SAVE20' });
    await benefitStarted;

    await service.createQuote(customerId, 'valid-test-token', { addressId: 'ADR-2', cartVersion: 8 });
    await service.prepare(
      customerId,
      { quoteId: 'Q-2', cartVersion: 8, simulationConfirmed: true },
      '33333333-3333-7333-8333-333333333333',
    );
    expect(preparedOperation).toMatchObject({
      state: CheckoutOperationState.PREPARED,
      preparedQuoteId: 'Q-2',
      preparedAddressId: 'ADR-2',
    });

    releaseBenefit(staleBenefitQuote);
    await expect(staleBenefitRequest).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'QUOTE_EXPIRED' } },
    });

    expect(quotes.get(customerId, 'Q-2')).toEqual(currentQuote);
    expect(quotes.get(customerId, 'Q-1-BENEFIT')).toBeUndefined();
    expect(preparedOperation).toMatchObject({
      state: CheckoutOperationState.PREPARED,
      preparedQuoteId: 'Q-2',
      preparedAddressId: 'ADR-2',
      failureCode: null,
    });
  });

  it('retries a persisted PREPARING operation with its original context after a transient revalidation error', async () => {
    const operation = {
      ...baseOperation(),
      state: CheckoutOperationState.PREPARING,
      requestFingerprint: createHash('sha256')
        .update(JSON.stringify({
          quoteId: quote.quoteId,
          cartId: cart.id,
          cartVersion: quote.cartVersion,
          addressId: quote.addressId,
          simulationConfirmed: true,
          requestedQuoteId: quote.quoteId,
          requestedCartVersion: quote.cartVersion,
        }))
        .digest('hex'),
    };
    prisma.checkoutOperation.findUnique.mockResolvedValue(operation);
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => {
      Object.assign(operation, data);
      return operation;
    });
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ where, data }) => {
      if (where.state === CheckoutOperationState.PREPARING && operation.state === CheckoutOperationState.PREPARING) {
        Object.assign(operation, data);
        return { count: 1 };
      }
      return { count: 0 };
    });
    gateway.revalidate.mockRejectedValueOnce(new ProviderError(504, 'REVALIDATION_TIMEOUT'));

    const key = '33333333-3333-4333-8333-333333333333';
    const input = { quoteId: quote.quoteId, cartVersion: quote.cartVersion, simulationConfirmed: true };
    await expect(service.prepare(customerId, input, key)).rejects.toMatchObject({
      status: 503,
      response: { error: { code: 'REVALIDATION_UNAVAILABLE' } },
    });
    expect(operation.state).toBe(CheckoutOperationState.PREPARING);
    expect(prisma.checkoutOperation.update).not.toHaveBeenCalled();

    const retried = await service.prepare(customerId, input, key);
    expect(gateway.revalidate).toHaveBeenCalledTimes(2);
    expect(retried.state).toBe('PREPARED');
    expect(retried.revalidatedAt).toEqual(expect.any(String));
    expect(retried.revalidationSource).toBe('MOCK');
  });

  it('snapshots the owned cart row IDs and keeps them through preparation', async () => {
    const itemId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const operation = { ...baseOperation(), state: CheckoutOperationState.PREPARING };
    prisma.cart.findFirst.mockResolvedValue({ ...cart, customerId, items: cart.items.map(item => ({ ...item, id: itemId })) });
    gateway.usesG5Sales.mockReturnValue(true);
    quotes.replace(customerId, quote);
    prisma.checkoutOperation.create.mockImplementation(async ({ data }) => Object.assign(operation, data));
    prisma.checkoutOperation.findUnique.mockResolvedValueOnce(null).mockResolvedValue(operation);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ data }) => {
      Object.assign(operation, data);
      return { count: 1 };
    });
    await service.prepare(customerId, { quoteId: quote.quoteId, cartVersion: quote.cartVersion, simulationConfirmed: true },
      '33333333-3333-4333-8333-333333333333');
    const data = expect.objectContaining({ preparedQuoteSnapshot: expect.objectContaining({
      purchasedCartItems: [{ id: itemId, quantity: quote.lines[0].quantity }],
    }) });
    expect(prisma.checkoutOperation.create).toHaveBeenCalledWith({ data });
    expect(prisma.checkoutOperation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data }));
  });

  it('cleans only the original purchased lines when a paid order is checked twice without email', async () => {
    const orderId = 'PED-2026-00001';
    const itemA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const itemB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const removedItem = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const operation = { ...baseOperation(), state: CheckoutOperationState.SUBMITTED, externalOrderId: orderId,
      preparedQuoteSnapshot: { purchasedCartItems: [
        { id: itemA, quantity: 2 }, { id: itemB, quantity: 1 }, { id: removedItem, quantity: 1 },
      ] } };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    const tx = {
      $queryRaw: jest.fn(),
      checkoutOperation: {
        updateMany: jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }),
        findFirst: jest.fn().mockResolvedValue({ ...operation, state: CheckoutOperationState.SUCCEEDED }),
      },
      cart: { findFirst: jest.fn().mockResolvedValue({ items: [{ id: itemA, quantity: 3 }, { id: itemB, quantity: 1 }] }),
        update: jest.fn() },
      cartItem: { delete: jest.fn(), update: jest.fn() },
    };
    Object.assign(prisma, { $transaction: async (action: (transaction: typeof tx) => Promise<unknown>) => action(tx) });
    gateway.getOrder.mockResolvedValue({ pedidoId: orderId, estado: 'PAGADO', total: quote.total,
      createdAt: new Date().toISOString() });

    await expect(service.getOperation(customerId, operation.id)).resolves.toMatchObject({ status: 200 });
    await expect(service.getOperation(customerId, operation.id)).resolves.toMatchObject({ status: 200 });

    expect(tx.checkoutOperation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: operation.id, customerId, externalOrderId: orderId, state: CheckoutOperationState.SUBMITTED },
    }));
    expect(tx.cart.findFirst).toHaveBeenCalledTimes(1);
    expect(tx.cart.findFirst).toHaveBeenCalledWith({
      where: { id: operation.cartId, customerId, state: 'ACTIVE' },
      select: { items: { where: { id: { in: [itemA, itemB, removedItem] } }, select: { id: true, quantity: true } } },
    });
    expect(tx.cartItem.update.mock.calls).toEqual([[{ where: { id: itemA }, data: { quantity: { decrement: 2 } } }]]);
    expect(tx.cartItem.delete.mock.calls).toEqual([[{ where: { id: itemB } }]]);
    expect(tx.cart.update.mock.calls).toEqual([[{ where: { id: operation.cartId }, data: { version: { increment: 1 } } }]]);
  });

  it('keeps an order SUBMITTED while Sales reports CREADO and persists only the encrypted contact email', async () => {
    const operation = baseOperation();
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) =>
      where.id ? operation : null,
    );
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ where, data }) => {
      if (!where.id) return { count: 0 };
      Object.assign(operation, data);
      return { count: 1 };
    });
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => {
      Object.assign(operation, data);
      return operation;
    });
    gateway.createOrder.mockResolvedValue({
      pedidoId: 'PED-2026-00001',
      estado: 'CREADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: new Date().toISOString(),
    });
    gateway.getOrder.mockResolvedValue({
      pedidoId: 'PED-2026-00001',
      estado: 'CREADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: new Date().toISOString(),
    });
    gateway.getOrderByIdempotencyKey.mockResolvedValue({
      pedidoId: 'PED-2026-00001',
      estado: 'CREADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: new Date().toISOString(),
    });
    const contact: CheckoutContactDto = {
      fullName: 'Ana Perez',
      documentType: 'DNI',
      documentNumber: '12345678',
      phone: '999999999',
      email: 'ana@example.test',
    };
    const encryptedEmail = Buffer.from('encrypted-recipient-fixture');
    const c001Email = {
      encryptRecipient: jest.fn().mockReturnValue(encryptedEmail),
      isEnabledFor: jest.fn().mockReturnValue(false),
      completePaidOperation: jest.fn(),
    };
    service = new CheckoutService(
      prisma as unknown as PrismaService,
      gateway as unknown as MarketplaceGateway,
      quotes,
      c001Email as unknown as C001EmailService,
    );

    const result = await service.createOrder(
      customerId,
      { checkoutOperationId: operationId, contact },
      '66666666-6666-4666-8666-666666666666',
    );

    expect(result.status).toBe(202);
    expect(result.data).toMatchObject({
      state: 'SUBMITTED',
      orderState: 'CREADO',
      orderId: 'PED-2026-00001',
    });
    expect(operation.externalOrderId).toBe('PED-2026-00001');
    expect(operation.confirmationEmailEncrypted).toEqual(encryptedEmail);
    expect(c001Email.encryptRecipient).toHaveBeenCalledWith(operationId, customerId, contact.email);
    expect(gateway.getOrder).toHaveBeenCalledWith('PED-2026-00001', undefined);
    expect(gateway.getOrderByIdempotencyKey).not.toHaveBeenCalled();
    expect(gateway.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: '66666666-6666-4666-8666-666666666666',
    }));
    const persistedOrderRequest = prisma.checkoutOperation.updateMany.mock.calls.find(
      ([call]) => call.data.requestFingerprint !== 'fingerprint',
    )?.[0].data;
    expect(persistedOrderRequest).not.toHaveProperty('contact');
    expect(persistedOrderRequest).toHaveProperty(
      'orderIdempotencyKey',
      '66666666-6666-4666-8666-666666666666',
    );
    expect(persistedOrderRequest).toHaveProperty('confirmationEmailEncrypted', encryptedEmail);
    expect(JSON.stringify(persistedOrderRequest)).not.toContain('ana@example.test');
  });

  it('keeps an automatic promotion through prepared-context validation and submits its discount to G5', async () => {
    const operation = {
      ...baseOperation(),
      preparedTotalAmount: 89.9,
      preparedLines: [{ sku: 'SKU-1', quantity: 1, productId: 'PROD-1', unitPrice: { amount: 79.9, currency: 'PEN' } }],
      preparedQuoteSnapshot: {
        subtotal: { amount: 79.9, currency: 'PEN' },
        discount: { amount: 5, currency: 'PEN' },
        shipping: { amount: 15, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'G2_REAL',
        selectedBenefit: { type: 'PROMOTION', id: 'AUTO-1', discount: { amount: 5, currency: 'PEN' } },
      },
    };
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) => where.id ? operation : null);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ where, data }) => {
      if (!where.id) return { count: 0 };
      Object.assign(operation, data);
      return { count: 1 };
    });
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => { Object.assign(operation, data); return operation; });
    gateway.usesG5Sales.mockReturnValue(true);
    const order = { pedidoId: 'PED-2026-00011', estado: 'PAGADO' as const,
      total: { amount: 89.9, currency: 'PEN' as const }, createdAt: new Date().toISOString() };
    gateway.createOrder.mockResolvedValue(order);
    gateway.getOrder.mockResolvedValue(order);

    const result = await service.createOrder(customerId, {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      paymentMethod: 'SIMULADO',
    }, '66666666-6666-4666-8666-666666666666');

    expect(result.status).toBe(200);
    expect(gateway.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      paymentMethod: 'SIMULADO',
      total: { amount: 89.9, currency: 'PEN' },
      quote: expect.objectContaining({ quoteSnapshot: expect.objectContaining({
        discount: { amount: 5, currency: 'PEN' },
        shippingSource: 'G2_REAL',
        selectedBenefit: { type: 'PROMOTION', id: 'AUTO-1', discount: { amount: 5, currency: 'PEN' } },
      }) }),
    }));
  });

  it('does not submit a prepared G5 order with fixed MOCK shipping', async () => {
    const operation = {
      ...baseOperation(),
      preparedQuoteSnapshot: {
        subtotal: { amount: 79.9, currency: 'PEN' },
        discount: { amount: 0, currency: 'PEN' },
        shipping: { amount: 15, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'MOCK',
      },
    };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    gateway.usesG5Sales.mockReturnValue(true);

    await expect(service.createOrder(customerId, {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      paymentMethod: 'SIMULADO',
    }, '66666666-6666-4666-8666-666666666666')).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'SHIPPING_RATE_NOT_AUTHORIZED' } },
    });

    expect(gateway.createOrder).not.toHaveBeenCalled();
    expect(prisma.checkoutOperation.updateMany).not.toHaveBeenCalled();
  });

  it('persists a changed exact G2 tariff and stops before submitting the order to G5', async () => {
    const oldG2Quote = {
      destination: { street: 'Av. Lima 123', district: 'Miraflores' },
      lines: [{ sku: 'SKU-1', quantity: 1 }],
      amount: 10,
      currency: 'PEN' as const,
      estimatedDays: 2,
      quotedAt: '2026-12-01T15:00:00.000Z',
    };
    const nextG2Quote = { ...oldG2Quote, amount: 12.5, quotedAt: '2026-12-01T15:05:00.000Z' };
    const operation = {
      ...baseOperation(),
      preparedTotalAmount: 89.9,
      preparedLines: [{ sku: 'SKU-1', quantity: 1, productId: 'PROD-1', unitPrice: { amount: 79.9, currency: 'PEN' } }],
      preparedQuoteSnapshot: {
        subtotal: { amount: 79.9, currency: 'PEN' },
        discount: { amount: 0, currency: 'PEN' },
        shipping: { amount: 10, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'G2_REAL',
        g2ShippingQuote: oldG2Quote,
      },
    };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ where, data }) => {
      if (where.state === CheckoutOperationState.PREPARED && Number(where.preparedTotalAmount) === operation.preparedTotalAmount) {
        Object.assign(operation, data);
        return { count: 1 };
      }
      return { count: 0 };
    });
    gateway.usesG5Sales.mockReturnValue(true);
    Object.assign(gateway, {
      usesRealG2ShippingQuotes: jest.fn().mockReturnValue(true),
      requoteG2Shipping: jest.fn().mockResolvedValue(nextG2Quote),
    });

    await expect(service.createOrder(customerId, {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      paymentMethod: 'SIMULADO',
    }, '66666666-6666-4666-8666-666666666666', undefined, 'synthetic-customer-token')).rejects.toMatchObject({
      status: 409,
      response: { error: {
        code: 'SHIPPING_PRICE_CHANGED',
        previousShippingAmount: 10,
        shippingQuote: { amount: 12.5, currency: 'PEN', estimatedDays: 2, quotedAt: nextG2Quote.quotedAt },
        total: { amount: 92.4, currency: 'PEN' },
      } },
    });

    expect(operation.state).toBe(CheckoutOperationState.PREPARED);
    expect(operation.preparedTotalAmount).toBe(92.4);
    expect(operation.preparedQuoteSnapshot).toMatchObject({
      shipping: { amount: 12.5, currency: 'PEN' },
      g2ShippingQuote: nextG2Quote,
      shippingConfirmationRequired: true,
    });
    expect((gateway as unknown as { requoteG2Shipping: jest.Mock }).requoteG2Shipping).toHaveBeenCalledWith(expect.objectContaining({
      addressId: 'ADR-1', lines: operation.preparedLines,
      previousQuote: oldG2Quote,
    }));
    expect(gateway.createOrder).not.toHaveBeenCalled();

    await expect(service.createOrder(customerId, {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      paymentMethod: 'SIMULADO',
    }, '66666666-6666-4666-8666-666666666666', undefined, 'synthetic-customer-token')).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'SHIPPING_PRICE_CHANGED' } },
    });
    expect(gateway.createOrder).not.toHaveBeenCalled();

    const paidOrder = {
      pedidoId: 'PED-2026-00019', estado: 'PAGADO' as const,
      total: { amount: 92.4, currency: 'PEN' as const }, createdAt: new Date().toISOString(),
    };
    gateway.createOrder.mockResolvedValue(paidOrder);
    gateway.getOrder.mockResolvedValue(paidOrder);
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => Object.assign(operation, data));
    const confirmed = await service.createOrder(customerId, {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      paymentMethod: 'SIMULADO',
      shippingQuoteConfirmedAt: nextG2Quote.quotedAt,
    }, '66666666-6666-4666-8666-666666666666', undefined, 'synthetic-customer-token');

    expect(confirmed.data).toMatchObject({ state: 'SUCCEEDED', orderId: 'PED-2026-00019' });
    expect(operation.preparedQuoteSnapshot).toMatchObject({ shippingConfirmationRequired: false });
    expect(gateway.createOrder).toHaveBeenCalledTimes(1);
    expect(gateway.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      total: { amount: 92.4, currency: 'PEN' },
      quote: expect.objectContaining({
        quoteSnapshot: expect.objectContaining({ shipping: { amount: 12.5, currency: 'PEN', estimatedDays: 2 } }),
      }),
    }));
  });

  it('includes the previous shipping amount when a concurrent G2 re-quote wins the update race', async () => {
    const warningSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const oldG2Quote = {
      destination: { street: 'Av. Lima 123', district: 'Miraflores' },
      lines: [{ sku: 'SKU-1', quantity: 1 }],
      amount: 15,
      currency: 'PEN' as const,
      estimatedDays: 2,
      quotedAt: '2026-12-01T15:00:00.000Z',
    };
    const nextG2Quote = { ...oldG2Quote, amount: 8, quotedAt: '2026-12-01T15:05:00.000Z' };
    const operation = {
      ...baseOperation(),
      preparedTotalAmount: 94.9,
      preparedLines: [{ sku: 'SKU-1', quantity: 1, productId: 'PROD-1', unitPrice: { amount: 79.9, currency: 'PEN' } }],
      preparedQuoteSnapshot: {
        subtotal: { amount: 79.9, currency: 'PEN' },
        discount: { amount: 0, currency: 'PEN' },
        shipping: { amount: 15, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'G2_REAL',
        g2ShippingQuote: oldG2Quote,
      },
    };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ where, data }) => {
      if (where.state !== CheckoutOperationState.PREPARED || Number(where.preparedTotalAmount) !== operation.preparedTotalAmount) {
        return { count: 0 };
      }
      Object.assign(operation, data);
      return { count: 1 };
    });
    gateway.usesG5Sales.mockReturnValue(true);

    let requoteCalls = 0;
    let releaseRequotes!: () => void;
    const bothRequotesStarted = new Promise<void>((resolve) => { releaseRequotes = resolve; });
    const requoteG2Shipping = jest.fn(async () => {
      requoteCalls += 1;
      if (requoteCalls === 2) releaseRequotes();
      await bothRequotesStarted;
      return nextG2Quote;
    });
    Object.assign(gateway, {
      usesRealG2ShippingQuotes: jest.fn().mockReturnValue(true),
      requoteG2Shipping,
    });

    const createOrder = async () => {
      try {
        await service.createOrder(customerId, {
          checkoutOperationId: operationId,
          contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
          paymentMethod: 'TARJETA_CREDITO',
        }, '66666666-6666-4666-8666-666666666666', undefined, 'synthetic-customer-token');
        return undefined;
      } catch (error: unknown) {
        return error;
      }
    };

    const errors = (await Promise.all([createOrder(), createOrder()]))
      .filter((error): error is { status: number; response: { error: Record<string, unknown> } } => error !== undefined);
    expect(errors).toHaveLength(2);
    expect(errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 409, response: { error: expect.objectContaining({
        code: 'SHIPPING_PRICE_CHANGED', previousShippingAmount: 15,
        shippingQuote: { amount: 8, currency: 'PEN', estimatedDays: 2, quotedAt: nextG2Quote.quotedAt },
        total: { amount: 87.9, currency: 'PEN' },
      }) } }),
    ]));
    expect(errors.every((error) => error.response.error.previousShippingAmount === 15)).toBe(true);
    expect(gateway.createOrder).not.toHaveBeenCalled();
    expect(requoteG2Shipping).toHaveBeenCalledTimes(2);
    expect(warningSpy.mock.calls.some(([message]) => {
      const diagnostic = JSON.parse(String(message)) as Record<string, unknown>;
      return diagnostic.event === 'checkout_shipping_price_conflict' &&
        diagnostic.code === 'SHIPPING_PRICE_CHANGED' &&
        diagnostic.reason === 'requote_compare_and_set_lost';
    })).toBe(true);
  });

  it('continues when a concurrent G2 re-quote persists the same shipping amount and total', async () => {
    const warningSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const previousQuote = {
      destination: { street: 'Av. Lima 123', district: 'Miraflores' },
      lines: [{ sku: 'SKU-1', quantity: 1 }],
      amount: 8,
      currency: 'PEN' as const,
      estimatedDays: 2,
      quotedAt: '2026-12-01T15:00:00.000Z',
    };
    const nextQuote = { ...previousQuote, quotedAt: '2026-12-01T15:05:00.000Z' };
    const operation = {
      ...baseOperation(),
      preparedTotalAmount: 87.9,
      preparedLines: [{ sku: 'SKU-1', quantity: 1, productId: 'PROD-1', unitPrice: { amount: 79.9, currency: 'PEN' } }],
      preparedQuoteSnapshot: {
        subtotal: { amount: 79.9, currency: 'PEN' },
        discount: { amount: 0, currency: 'PEN' },
        shipping: { amount: 8, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'G2_REAL',
        g2ShippingQuote: previousQuote,
      },
    };
    const paidOrder = {
      pedidoId: 'PED-2026-00020', estado: 'PAGADO' as const,
      total: { amount: 87.9, currency: 'PEN' as const }, createdAt: new Date().toISOString(),
    };
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) => where.id ? operation : null);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ data }) => {
      if (data.state === CheckoutOperationState.SUBMITTED) {
        Object.assign(operation, data);
        return { count: 1 };
      }
      // Simulate another BFF instance winning the same-price compare-and-set.
      Object.assign(operation, data);
      return { count: 0 };
    });
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => Object.assign(operation, data));
    gateway.createOrder.mockResolvedValue(paidOrder);
    gateway.getOrder.mockResolvedValue(paidOrder);
    Object.assign(gateway, {
      usesRealG2ShippingQuotes: jest.fn().mockReturnValue(true),
      requoteG2Shipping: jest.fn().mockResolvedValue(nextQuote),
    });

    const result = await service.createOrder(customerId, {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      paymentMethod: 'TARJETA_CREDITO',
    }, '66666666-6666-4666-8666-666666666666', undefined, 'synthetic-customer-token');

    expect(result).toMatchObject({ status: 200, data: { state: 'SUCCEEDED', orderId: paidOrder.pedidoId } });
    expect(gateway.createOrder).toHaveBeenCalledTimes(1);
    expect(gateway.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      total: { amount: 87.9, currency: 'PEN' },
      quote: expect.objectContaining({
        quoteSnapshot: expect.objectContaining({ g2ShippingQuote: nextQuote }),
      }),
    }));
    expect(warningSpy.mock.calls.some(([message]) =>
      String(message).includes('"reason":"requote_compare_and_set_lost"'))).toBe(false);
  });

  it('retries the order claim when its compare-and-set loses with the same persisted price and total', async () => {
    const warningSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const g2Quote = {
      destination: { street: 'Av. Lima 123', district: 'Miraflores' },
      lines: [{ sku: 'SKU-1', quantity: 1 }],
      amount: 8,
      currency: 'PEN' as const,
      estimatedDays: 2,
      quotedAt: '2026-12-01T15:00:00.000Z',
    };
    const nextQuote = { ...g2Quote, quotedAt: '2026-12-01T15:05:00.000Z' };
    const operation = {
      ...baseOperation(),
      preparedTotalAmount: 87.9,
      preparedLines: [{ sku: 'SKU-1', quantity: 1, productId: 'PROD-1', unitPrice: { amount: 79.9, currency: 'PEN' } }],
      preparedQuoteSnapshot: {
        subtotal: { amount: 79.9, currency: 'PEN' },
        discount: { amount: 0, currency: 'PEN' },
        shipping: { amount: 8, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'G2_REAL',
        g2ShippingQuote: g2Quote,
      },
    };
    const paidOrder = {
      pedidoId: 'PED-2026-00021', estado: 'PAGADO' as const,
      total: { amount: 87.9, currency: 'PEN' as const }, createdAt: new Date().toISOString(),
    };
    let claimAttempts = 0;
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) => where.id ? operation : null);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ data }) => {
      if (data.state === CheckoutOperationState.SUBMITTED && ++claimAttempts === 1) return { count: 0 };
      Object.assign(operation, data);
      return { count: 1 };
    });
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => Object.assign(operation, data));
    gateway.createOrder.mockResolvedValue(paidOrder);
    gateway.getOrder.mockResolvedValue(paidOrder);
    Object.assign(gateway, {
      usesRealG2ShippingQuotes: jest.fn().mockReturnValue(true),
      requoteG2Shipping: jest.fn().mockResolvedValue(nextQuote),
    });

    const result = await service.createOrder(customerId, {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      paymentMethod: 'TARJETA_CREDITO',
    }, '66666666-6666-4666-8666-666666666666', undefined, 'synthetic-customer-token');

    expect(result).toMatchObject({ status: 200, data: { state: 'SUCCEEDED', orderId: paidOrder.pedidoId } });
    expect(claimAttempts).toBe(2);
    expect(gateway.createOrder).toHaveBeenCalledTimes(1);
    expect(warningSpy.mock.calls.some(([message]) =>
      String(message).includes('"reason":"order_claim_compare_and_set_lost"'))).toBe(false);
  });

  it('does not call Sales when the single order-claim retry also loses', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const g2Quote = {
      destination: { street: 'Av. Lima 123', district: 'Miraflores' },
      lines: [{ sku: 'SKU-1', quantity: 1 }],
      amount: 8,
      currency: 'PEN' as const,
      estimatedDays: 2,
      quotedAt: '2026-12-01T15:00:00.000Z',
    };
    const operation = {
      ...baseOperation(),
      preparedTotalAmount: 87.9,
      preparedLines: [{ sku: 'SKU-1', quantity: 1, productId: 'PROD-1', unitPrice: { amount: 79.9, currency: 'PEN' } }],
      preparedQuoteSnapshot: {
        subtotal: { amount: 79.9, currency: 'PEN' },
        discount: { amount: 0, currency: 'PEN' },
        shipping: { amount: 8, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'G2_REAL',
        g2ShippingQuote: g2Quote,
      },
    };
    let claimAttempts = 0;
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) => where.id ? operation : null);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ data }) => {
      if (data.state === CheckoutOperationState.SUBMITTED) {
        claimAttempts += 1;
        return { count: 0 };
      }
      Object.assign(operation, data);
      return { count: 1 };
    });
    Object.assign(gateway, {
      usesRealG2ShippingQuotes: jest.fn().mockReturnValue(true),
      requoteG2Shipping: jest.fn().mockResolvedValue({
        ...g2Quote,
        quotedAt: '2026-12-01T15:05:00.000Z',
      }),
    });

    await expect(service.createOrder(customerId, {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      paymentMethod: 'TARJETA_CREDITO',
    }, '66666666-6666-4666-8666-666666666666', undefined, 'synthetic-customer-token')).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'SHIPPING_PRICE_CHANGED' } },
    });

    expect(claimAttempts).toBe(2);
    expect(operation.state).toBe(CheckoutOperationState.PREPARED);
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it('does not call Sales when another request claims the operation during the retry', async () => {
    const g2Quote = {
      destination: { street: 'Av. Lima 123', district: 'Miraflores' },
      lines: [{ sku: 'SKU-1', quantity: 1 }],
      amount: 8,
      currency: 'PEN' as const,
      estimatedDays: 2,
      quotedAt: '2026-12-01T15:00:00.000Z',
    };
    const operation = {
      ...baseOperation(),
      preparedTotalAmount: 87.9,
      preparedLines: [{ sku: 'SKU-1', quantity: 1, productId: 'PROD-1', unitPrice: { amount: 79.9, currency: 'PEN' } }],
      preparedQuoteSnapshot: {
        subtotal: { amount: 79.9, currency: 'PEN' },
        discount: { amount: 0, currency: 'PEN' },
        shipping: { amount: 8, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'G2_REAL',
        g2ShippingQuote: g2Quote,
      },
    };
    let claimAttempts = 0;
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) => where.id ? operation : null);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ data }) => {
      if (data.state === CheckoutOperationState.SUBMITTED) {
        claimAttempts += 1;
        if (claimAttempts === 2) {
          Object.assign(operation, {
            state: CheckoutOperationState.SUBMITTED,
            requestFingerprint: data.requestFingerprint,
            orderIdempotencyKey: data.orderIdempotencyKey,
          });
        }
        return { count: 0 };
      }
      Object.assign(operation, data);
      return { count: 1 };
    });
    Object.assign(gateway, {
      usesRealG2ShippingQuotes: jest.fn().mockReturnValue(true),
      requoteG2Shipping: jest.fn().mockResolvedValue({
        ...g2Quote,
        quotedAt: '2026-12-01T15:05:00.000Z',
      }),
    });

    await expect(service.createOrder(customerId, {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      paymentMethod: 'TARJETA_CREDITO',
    }, '66666666-6666-4666-8666-666666666666', undefined, 'synthetic-customer-token')).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'ORDER_CREATION_PENDING' } },
    });

    expect(claimAttempts).toBe(2);
    expect(operation.state).toBe(CheckoutOperationState.SUBMITTED);
    expect(operation.externalOrderId).toBeNull();
    expect(gateway.createOrder).not.toHaveBeenCalled();
    expect(gateway.getOrder).not.toHaveBeenCalled();
  });

  it('returns the confirmed order if the retry rereads the operation as SUCCEEDED', async () => {
    const g2Quote = {
      destination: { street: 'Av. Lima 123', district: 'Miraflores' },
      lines: [{ sku: 'SKU-1', quantity: 1 }],
      amount: 8,
      currency: 'PEN' as const,
      estimatedDays: 2,
      quotedAt: '2026-12-01T15:00:00.000Z',
    };
    const operation = {
      ...baseOperation(),
      preparedTotalAmount: 87.9,
      preparedLines: [{ sku: 'SKU-1', quantity: 1, productId: 'PROD-1', unitPrice: { amount: 79.9, currency: 'PEN' } }],
      preparedQuoteSnapshot: {
        subtotal: { amount: 79.9, currency: 'PEN' },
        discount: { amount: 0, currency: 'PEN' },
        shipping: { amount: 8, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'G2_REAL',
        g2ShippingQuote: g2Quote,
      },
    };
    const paidOrder = {
      pedidoId: 'PED-2026-00022', estado: 'PAGADO' as const,
      total: { amount: 87.9, currency: 'PEN' as const }, createdAt: new Date().toISOString(),
    };
    let claimAttempts = 0;
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) => where.id ? operation : null);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ data }) => {
      if (data.state === CheckoutOperationState.SUBMITTED) {
        claimAttempts += 1;
        if (claimAttempts === 2) {
          Object.assign(operation, {
            state: CheckoutOperationState.SUCCEEDED,
            externalOrderId: paidOrder.pedidoId,
          });
        }
        return { count: 0 };
      }
      Object.assign(operation, data);
      return { count: 1 };
    });
    gateway.getOrder.mockResolvedValue(paidOrder);
    Object.assign(gateway, {
      usesRealG2ShippingQuotes: jest.fn().mockReturnValue(true),
      requoteG2Shipping: jest.fn().mockResolvedValue({
        ...g2Quote,
        quotedAt: '2026-12-01T15:05:00.000Z',
      }),
    });

    const result = await service.createOrder(customerId, {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      paymentMethod: 'TARJETA_CREDITO',
    }, '66666666-6666-4666-8666-666666666666', undefined, 'synthetic-customer-token');

    expect(result).toMatchObject({ status: 200, data: {
      state: 'SUCCEEDED', orderId: paidOrder.pedidoId, orderState: 'PAGADO',
      total: paidOrder.total, createdAt: paidOrder.createdAt,
    } });
    expect(claimAttempts).toBe(2);
    expect(gateway.getOrder).toHaveBeenCalledWith(paidOrder.pedidoId, 'synthetic-customer-token');
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it('passes the remaining total budget to Sales creation and keeps the old call shape when no budget is set', async () => {
    const run = async () => {
      const operation = baseOperation();
      prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) => (where.id ? operation : null));
      prisma.checkoutOperation.updateMany.mockImplementation(async ({ where, data }) => {
        if (!where.id) return { count: 0 };
        Object.assign(operation, data);
        return { count: 1 };
      });
      prisma.checkoutOperation.update.mockImplementation(async ({ data }) => { Object.assign(operation, data); return operation; });
      const order = { pedidoId: 'PED-2026-00005', estado: 'CREADO' as const, total: { amount: 355, currency: 'PEN' as const }, createdAt: new Date().toISOString() };
      gateway.createOrder.mockResolvedValue(order);
      gateway.getOrder.mockResolvedValue(order);
      await service.createOrder(customerId, {
        checkoutOperationId: operationId,
        contact: { fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      }, '66666666-6666-4666-8666-666666666666');
    };

    await run();
    expect(gateway.createOrder.mock.calls[0][0]).not.toHaveProperty('deadlineAt');

    jest.clearAllMocks();
    process.env.G5_ORDER_TOTAL_BUDGET_MS = '50000';
    try {
      const before = Date.now();
      await run();
      const { deadlineAt } = gateway.createOrder.mock.calls[0][0] as { deadlineAt: number };
      expect(deadlineAt).toBeGreaterThanOrEqual(before + 50_000);
      expect(deadlineAt).toBeLessThanOrEqual(Date.now() + 50_000);
    } finally {
      delete process.env.G5_ORDER_TOTAL_BUDGET_MS;
    }
  });

  it('lets the same operation and key be recovered after the budget expired before any POST, creating the order once', async () => {
    const operation = baseOperation();
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) => (where.id ? operation : null));
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ where, data }) => {
      if (!where.id) return { count: 0 };
      Object.assign(operation, data);
      return { count: 1 };
    });
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => { Object.assign(operation, data); return operation; });
    const order = { pedidoId: 'PED-2026-00007', estado: 'CREADO' as const, total: { amount: 355, currency: 'PEN' as const }, createdAt: new Date().toISOString() };
    gateway.createOrder
      .mockRejectedValueOnce(new ProviderError(504, 'SALES_TIMEOUT'))
      .mockResolvedValueOnce(order);
    gateway.getOrder.mockResolvedValue(order);
    const key = '66666666-6666-4666-8666-666666666666';
    const input = {
      checkoutOperationId: operationId,
      contact: { fullName: 'Ana Perez', documentType: 'DNI' as const, documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
    };

    await expect(service.createOrder(customerId, input, key)).rejects.toBeDefined();
    expect(operation.state).toBe(CheckoutOperationState.SUBMITTED);
    expect(operation.externalOrderId ?? null).toBeNull();

    const recovered = await service.createOrder(customerId, input, key);
    expect(recovered.status).toBe(202);
    expect(operation.externalOrderId).toBe('PED-2026-00007');
    expect(gateway.createOrder).toHaveBeenCalledTimes(2);
    expect(gateway.createOrder.mock.calls[0][0].idempotencyKey).toBe(gateway.createOrder.mock.calls[1][0].idempotencyKey);
    expect(gateway.createOrder.mock.calls[0][0].checkoutOperationId).toBe(gateway.createOrder.mock.calls[1][0].checkoutOperationId);
  });

  it('returns a conflict when the mock Sales idempotency scope rejects a changed payload', async () => {
    const operation = baseOperation();
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ data }) => {
      Object.assign(operation, data);
      return { count: 1 };
    });
    gateway.createOrder.mockRejectedValue(new ProviderError(409, 'IDEMPOTENCY_KEY_REUSED'));

    await expect(service.createOrder(
      customerId,
      {
        checkoutOperationId: operationId,
        contact: {
          fullName: 'Ana Perez',
          documentType: 'DNI',
          documentNumber: '12345678',
          phone: '999999999',
          email: 'ana@example.test',
        },
      },
      '66666666-6666-4666-8666-666666666666',
    )).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'IDEMPOTENCY_KEY_REUSED' } },
    });
  });

  it('rejects a competing order idempotency key after another request claims the operation', async () => {
    const operation = { ...baseOperation(), state: CheckoutOperationState.SUBMITTED };
    operation.requestFingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          checkoutOperationId: operation.id,
          idempotencyKey: '77777777-7777-4777-8777-777777777777',
          contact: {
            fullName: 'Ana Perez',
            documentType: 'DNI',
            documentNumber: '12345678',
            phone: '999999999',
            email: 'ana@example.test',
          },
        }),
      )
      .digest('hex');
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) =>
      where.id ? operation : null,
    );
    prisma.checkoutOperation.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.createOrder(
        customerId,
        {
          checkoutOperationId: operationId,
          contact: {
            fullName: 'Ana Perez',
            documentType: 'DNI',
            documentNumber: '12345678',
            phone: '999999999',
            email: 'ana@example.test',
          },
        },
        '66666666-6666-4666-8666-666666666666',
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it('returns 409 ORDER_CREATION_PENDING when the Sales create outcome is uncertain', async () => {
    const operation = baseOperation();
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) =>
      where.id ? operation : null,
    );
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ data }) => {
      Object.assign(operation, data);
      return { count: 1 };
    });
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => {
      Object.assign(operation, data);
      return operation;
    });
    gateway.createOrder
      .mockRejectedValueOnce(new ProviderError(503, 'SALES_UNAVAILABLE'))
      .mockResolvedValueOnce({
        pedidoId: 'PED-2026-00005',
        estado: 'CREADO',
        total: { amount: 355, currency: 'PEN' },
        createdAt: new Date().toISOString(),
      });
    gateway.getOrder.mockResolvedValue({
      pedidoId: 'PED-2026-00005',
      estado: 'CREADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: new Date().toISOString(),
    });
    gateway.getOrderByIdempotencyKey.mockResolvedValue({
      pedidoId: 'PED-2026-00005',
      estado: 'CREADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: new Date().toISOString(),
    });
    const input = {
      checkoutOperationId: operationId,
      contact: {
        fullName: 'Ana Perez',
        documentType: 'DNI' as const,
        documentNumber: '12345678',
        phone: '999999999',
        email: 'ana@example.test',
      },
    };
    const orderKey = '66666666-6666-4666-8666-666666666666';
    await expect(service.createOrder(customerId, input, orderKey)).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'ORDER_CREATION_PENDING' } },
    });
    expect(operation.state).toBe(CheckoutOperationState.SUBMITTED);
    expect(operation.orderIdempotencyKey).toBe(orderKey);

    // A new service instance simulates a process restart; the database row is the source of recovery data.
    service = new CheckoutService(
      prisma as unknown as PrismaService,
      gateway as unknown as MarketplaceGateway,
      quotes,
    );
    const recovered = await service.createOrder(customerId, input, orderKey);
    expect(recovered.status).toBe(202);
    expect(gateway.createOrder).toHaveBeenNthCalledWith(1, expect.objectContaining({ idempotencyKey: orderKey }));
    expect(gateway.createOrder).toHaveBeenNthCalledWith(2, expect.objectContaining({ idempotencyKey: orderKey }));
  });

  it('rejects an order ID from Sales that violates the published PED format', async () => {
    const operation = baseOperation();
    prisma.checkoutOperation.findFirst.mockImplementation(async ({ where }) =>
      where.id ? operation : null,
    );
    prisma.checkoutOperation.updateMany.mockImplementation(async ({ data }) => {
      Object.assign(operation, data);
      return { count: 1 };
    });
    gateway.createOrder.mockResolvedValue({
      pedidoId: 'PED-MOCK-00001',
      estado: 'CREADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: new Date().toISOString(),
    });

    await expect(service.createOrder(
      customerId,
      {
        checkoutOperationId: operationId,
        contact: {
          fullName: 'Ana Perez',
          documentType: 'DNI',
          documentNumber: '12345678',
          phone: '999999999',
          email: 'ana@example.test',
        },
      },
      '66666666-6666-4666-8666-666666666666',
    )).rejects.toMatchObject({
      status: 503,
      response: { error: { code: 'SALES_UNAVAILABLE' } },
    });
    expect(operation.externalOrderId).toBeNull();
  });

  it('does not replay a failed order as an HTTP success', async () => {
    const operation = {
      ...baseOperation(),
      state: CheckoutOperationState.FAILED,
      failureCode: 'PAGO_NO_COMPLETADO',
    };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);

    await expect(service.createOrder(
      customerId,
      {
        checkoutOperationId: operationId,
        contact: {
          fullName: 'Ana Perez',
          documentType: 'DNI',
          documentNumber: '12345678',
          phone: '999999999',
          email: 'ana@example.test',
        },
      },
      '66666666-6666-4666-8666-666666666666',
    )).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'PAGO_NO_COMPLETADO' } },
    });
  });

  it('rejects a different idempotency key when replaying a succeeded order', async () => {
    const originalKey = '77777777-7777-4777-8777-777777777777';
    const operation = {
      ...baseOperation(),
      state: CheckoutOperationState.SUCCEEDED,
      externalOrderId: 'PED-2026-00006',
      orderIdempotencyKey: originalKey,
      requestFingerprint: createHash('sha256')
        .update(JSON.stringify({
          checkoutOperationId: operationId,
          idempotencyKey: originalKey,
          contact: {
            fullName: 'Ana Perez',
            documentType: 'DNI',
            documentNumber: '12345678',
            phone: '999999999',
            email: 'ana@example.test',
          },
        }))
        .digest('hex'),
    };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);

    await expect(service.createOrder(
      customerId,
      {
        checkoutOperationId: operationId,
        contact: {
          fullName: 'Ana Perez',
          documentType: 'DNI',
          documentNumber: '12345678',
          phone: '999999999',
          email: 'ana@example.test',
        },
      },
      '88888888-8888-4888-8888-888888888888',
    )).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'IDEMPOTENCY_KEY_REUSED' } },
    });
    expect(gateway.getOrder).not.toHaveBeenCalled();
  });

  it('replays a succeeded request with the same key and reads detail using the customer token', async () => {
    const key = '77777777-7777-4777-8777-777777777777';
    const contact = {
      fullName: 'Ana Perez', documentType: 'DNI' as const, documentNumber: '12345678',
      phone: '999999999', email: 'ana@example.test',
    };
    const operation = {
      ...baseOperation(),
      state: CheckoutOperationState.SUCCEEDED,
      externalOrderId: 'PED-2026-00006',
      orderIdempotencyKey: key,
      requestFingerprint: createHash('sha256').update(JSON.stringify({
        checkoutOperationId: operationId,
        idempotencyKey: key,
        contact,
        paymentMethod: null,
        deliveryRecipient: null,
      })).digest('hex'),
    };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    gateway.getOrder.mockResolvedValue({
      pedidoId: 'PED-2026-00006', estado: 'PAGADO', total: { amount: 355, currency: 'PEN' },
      createdAt: '2026-11-24T10:00:00Z',
    });

    const result = await service.createOrder(
      customerId,
      { checkoutOperationId: operationId, contact },
      key,
      undefined,
      'synthetic-customer-jwt',
    );

    expect(result.status).toBe(200);
    expect(gateway.createOrder).not.toHaveBeenCalled();
    expect(gateway.getOrder).toHaveBeenCalledWith('PED-2026-00006', 'synthetic-customer-jwt');
  });

  it('closes an operation only when the provider query returns PAGADO', async () => {
    const operation = { ...baseOperation(), state: CheckoutOperationState.SUBMITTED };
    operation.externalOrderId = 'PED-2026-00002';
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => {
      Object.assign(operation, data);
      return operation;
    });
    gateway.getOrder.mockResolvedValue({
      pedidoId: 'PED-2026-00002',
      estado: 'PAGADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: new Date().toISOString(),
    });

    const result = await service.getOperation(customerId, operationId);

    expect(result.status).toBe(200);
    expect(result.data).toMatchObject({
      state: 'SUCCEEDED',
      order: {
        orderId: 'PED-2026-00002',
        state: 'PAGADO',
        total: { amount: 355, currency: 'PEN' },
        createdAt: expect.any(String),
      },
    });
    expect(result.data).not.toHaveProperty('orderState');
  });

  it('blocks G5 creation before claiming an operation when trusted product pricing metadata is missing', async () => {
    const operation = {
      ...baseOperation(),
      preparedQuoteSnapshot: {
        subtotal: { amount: 340, currency: 'PEN' },
        discount: { amount: 0, currency: 'PEN' },
        shipping: { amount: 15, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'G2_REAL',
      },
    };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    gateway.usesG5Sales.mockReturnValue(true);

    await expect(service.createOrder(
      customerId,
      {
        checkoutOperationId: operationId,
        paymentMethod: 'SIMULADO',
        contact: {
          fullName: 'Ana Perez', documentType: 'DNI', documentNumber: '12345678',
          phone: '999999999', email: 'ana@example.test',
        },
      },
      '66666666-6666-4666-8666-666666666666',
      undefined,
      'synthetic-customer-token',
    )).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'SALES_ORDER_CONTEXT_INCOMPLETE' } },
    });

    expect(prisma.checkoutOperation.updateMany).not.toHaveBeenCalled();
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it('limits the G5 status wait with G5_ORDER_POLL_MAX_MS and answers before the frontend proxy deadline', async () => {
    jest.useFakeTimers();
    process.env.G5_ORDER_POLL_MAX_MS = '5000';
    try {
      const operation = { ...baseOperation(), state: CheckoutOperationState.SUBMITTED, externalOrderId: 'PED-2026-00003' };
      prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
      prisma.checkoutOperation.update.mockImplementation(async ({ data }) => {
        Object.assign(operation, data);
        return operation;
      });
      gateway.usesG5Sales.mockReturnValue(true);
      gateway.getOrder.mockResolvedValue({ pedidoId: 'PED-2026-00003', estado: 'CREADO', total: { amount: 355, currency: 'PEN' }, createdAt: '2026-11-24T10:00:00.000Z' });

      const pending = service.getOperation(customerId, operationId, undefined, 'synthetic-customer-jwt');
      await jest.advanceTimersByTimeAsync(6000);
      const result = await pending;

      expect(result.status).not.toBe(500);
      expect(gateway.getOrder).toHaveBeenCalledTimes(2);
      expect(gateway.getOrder).toHaveBeenNthCalledWith(1, 'PED-2026-00003', 'synthetic-customer-jwt', 5_000, operationId);
      expect(gateway.getOrder).toHaveBeenNthCalledWith(2, 'PED-2026-00003', 'synthetic-customer-jwt', 2_500, operationId);
    } finally {
      delete process.env.G5_ORDER_POLL_MAX_MS;
      jest.useRealTimers();
    }
  });

  it('bounds the status wait of an order creation by the remaining total budget', async () => {
    jest.useFakeTimers();
    try {
      gateway.getOrder.mockResolvedValue({ pedidoId: 'PED-2026-00004', estado: 'CREADO', total: { amount: 355, currency: 'PEN' }, createdAt: '2026-11-24T10:00:00.000Z' });
      const budgetDeadline = Date.now() + 3_000;
      const pending = (service as unknown as {
        pollG5Order(orderId: string, accessToken: string, budgetDeadline: number): Promise<{ estado: string }>;
      }).pollG5Order('PED-2026-00004', 'synthetic-customer-jwt', budgetDeadline);
      await jest.advanceTimersByTimeAsync(4_000);
      await expect(pending).resolves.toMatchObject({ estado: 'CREADO' });
      expect(gateway.getOrder).toHaveBeenNthCalledWith(1, 'PED-2026-00004', 'synthetic-customer-jwt', 3_000);
      expect(gateway.getOrder).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('polls G5 detail with the customer JWT every 2.5 seconds until PAGADO', async () => {
    jest.useFakeTimers();
    try {
      const operation = { ...baseOperation(), state: CheckoutOperationState.SUBMITTED, externalOrderId: 'PED-2026-00002' };
      prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
      prisma.checkoutOperation.update.mockImplementation(async ({ data }) => {
        Object.assign(operation, data);
        return operation;
      });
      gateway.usesG5Sales.mockReturnValue(true);
      gateway.getOrder
        .mockResolvedValueOnce({ pedidoId: 'PED-2026-00002', estado: 'CREADO', total: { amount: 355, currency: 'PEN' }, createdAt: '2026-11-24T10:00:00Z' })
        .mockResolvedValueOnce({ pedidoId: 'PED-2026-00002', estado: 'CREADO', total: { amount: 355, currency: 'PEN' }, createdAt: '2026-11-24T10:00:00Z' })
        .mockResolvedValueOnce({ pedidoId: 'PED-2026-00002', estado: 'PAGADO', total: { amount: 355, currency: 'PEN' }, createdAt: '2026-11-24T10:00:00Z' });

      const pending = service.getOperation(customerId, operationId, undefined, 'synthetic-customer-jwt');
      await jest.advanceTimersByTimeAsync(5000);
      const result = await pending;

      expect(result.status).toBe(200);
      expect(result.data).toMatchObject({ state: 'SUCCEEDED', order: { state: 'PAGADO' } });
      expect(gateway.getOrder).toHaveBeenCalledTimes(3);
      expect(gateway.getOrder).toHaveBeenNthCalledWith(1, 'PED-2026-00002', 'synthetic-customer-jwt', 60_000, operationId);
      expect(gateway.getOrder).toHaveBeenNthCalledWith(2, 'PED-2026-00002', 'synthetic-customer-jwt', 57_500, operationId);
      expect(gateway.getOrder).toHaveBeenNthCalledWith(3, 'PED-2026-00002', 'synthetic-customer-jwt', 55_000, operationId);
    } finally {
      jest.useRealTimers();
    }
  });

  it('honors G5 Retry-After during bounded status polling', async () => {
    jest.useFakeTimers();
    try {
      const operation = { ...baseOperation(), state: CheckoutOperationState.SUBMITTED, externalOrderId: 'PED-2026-00003' };
      prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
      prisma.checkoutOperation.update.mockImplementation(async ({ data }) => {
        Object.assign(operation, data);
        return operation;
      });
      gateway.usesG5Sales.mockReturnValue(true);
      gateway.getOrder
        .mockRejectedValueOnce(new ProviderError(429, 'SALES_RATE_LIMITED', 5))
        .mockResolvedValueOnce({ pedidoId: 'PED-2026-00003', estado: 'PAGADO', total: { amount: 355, currency: 'PEN' }, createdAt: '2026-11-24T10:00:00Z' });

      const pending = service.getOperation(customerId, operationId, undefined, 'synthetic-customer-jwt');
      await jest.advanceTimersByTimeAsync(5000);
      const result = await pending;

      expect(result.status).toBe(200);
      expect(gateway.getOrder).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not confirm PAGADO when the provider response arrives after the one-minute limit', async () => {
    jest.useFakeTimers();
    try {
      const operation = { ...baseOperation(), state: CheckoutOperationState.SUBMITTED, externalOrderId: 'PED-2026-00004' };
      prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
      gateway.usesG5Sales.mockReturnValue(true);
      gateway.getOrder.mockImplementation(() => new Promise((resolve) => {
        setTimeout(() => resolve({
          pedidoId: 'PED-2026-00004', estado: 'PAGADO', total: { amount: 355, currency: 'PEN' },
          createdAt: '2026-11-24T10:00:00Z',
        }), 60_001);
      }));

      const pending = service.getOperation(customerId, operationId, undefined, 'synthetic-customer-jwt');
      await jest.advanceTimersByTimeAsync(60_001);
      const result = await pending;

      expect(result.status).toBe(202);
      expect(result.data.state).toBe('SUBMITTED');
      expect(prisma.checkoutOperation.update).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('returns the published nested order in a neutral 202 while Sales reports CREADO', async () => {
    const operation = { ...baseOperation(), state: CheckoutOperationState.SUBMITTED };
    operation.externalOrderId = 'PED-2026-00003';
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    gateway.getOrder.mockResolvedValue({
      pedidoId: 'PED-2026-00003',
      estado: 'CREADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: '2026-10-16T10:00:00.000Z',
    });

    const result = await service.getOperation(customerId, operationId);

    expect(result.status).toBe(202);
    expect(result.data).toMatchObject({
      state: 'SUBMITTED',
      order: {
        orderId: 'PED-2026-00003',
        state: 'CREADO',
        total: { amount: 355, currency: 'PEN' },
        createdAt: '2026-10-16T10:00:00.000Z',
      },
    });
    expect(result.data.state).not.toBe('SUCCEEDED');
  });

  it('recovers a pending order by the persisted idempotency key without storing its ID', async () => {
    const operation = {
      ...baseOperation(),
      state: CheckoutOperationState.SUBMITTED,
      orderIdempotencyKey: '66666666-6666-4666-8666-666666666666',
    };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    gateway.getOrderByIdempotencyKey.mockResolvedValue({
      pedidoId: 'PED-2026-00007',
      estado: 'CREADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: '2026-10-16T10:00:00.000Z',
    });

    const result = await service.getOperation(customerId, operationId);

    expect(result.status).toBe(202);
    expect(result.data).toMatchObject({
      state: 'SUBMITTED',
      order: { orderId: 'PED-2026-00007', state: 'CREADO' },
    });
    expect(operation.externalOrderId).toBeNull();
    expect(prisma.checkoutOperation.update).not.toHaveBeenCalled();
    expect(gateway.getOrderByIdempotencyKey).toHaveBeenCalledWith(operation.orderIdempotencyKey, customerId);
  });

  it('persists the mock Sales order ID only when the operation becomes SUCCEEDED', async () => {
    const operation = {
      ...baseOperation(),
      state: CheckoutOperationState.SUBMITTED,
      orderIdempotencyKey: '66666666-6666-4666-8666-666666666666',
    };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => {
      Object.assign(operation, data);
      return operation;
    });
    gateway.getOrderByIdempotencyKey.mockResolvedValue({
      pedidoId: 'PED-2026-00008',
      estado: 'PAGADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: '2026-10-16T10:00:00.000Z',
    });

    const result = await service.getOperation(customerId, operationId);

    expect(result.status).toBe(200);
    expect(result.data).toMatchObject({
      state: 'SUCCEEDED',
      order: { orderId: 'PED-2026-00008', state: 'PAGADO' },
    });
    expect(operation).toMatchObject({
      state: CheckoutOperationState.SUCCEEDED,
      externalOrderId: 'PED-2026-00008',
      completedAt: expect.any(Date),
    });
  });

  it('returns an ANULADO order nested as a terminal FAILED result', async () => {
    const operation = { ...baseOperation(), state: CheckoutOperationState.SUBMITTED };
    operation.externalOrderId = 'PED-2026-00004';
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);
    prisma.checkoutOperation.update.mockImplementation(async ({ data }) => {
      Object.assign(operation, data);
      return operation;
    });
    gateway.getOrder.mockResolvedValue({
      pedidoId: 'PED-2026-00004',
      estado: 'ANULADO',
      total: { amount: 355, currency: 'PEN' },
      createdAt: '2026-10-16T10:00:00.000Z',
      failureCode: 'PAGO_NO_COMPLETADO',
    });

    const result = await service.getOperation(customerId, operationId);

    expect(result.status).toBe(200);
    expect(result.data).toMatchObject({
      state: 'FAILED',
      failureCode: 'PAGO_NO_COMPLETADO',
      order: {
        orderId: 'PED-2026-00004',
        state: 'ANULADO',
        total: { amount: 355, currency: 'PEN' },
        createdAt: '2026-10-16T10:00:00.000Z',
      },
    });
    expect(operation.externalOrderId).toBeNull();
  });

  it('returns 409 when a previously terminal FAILED operation is queried again', async () => {
    const operation = {
      ...baseOperation(),
      state: CheckoutOperationState.FAILED,
      failureCode: 'PAGO_NO_COMPLETADO',
      externalOrderId: null,
    };
    prisma.checkoutOperation.findFirst.mockResolvedValue(operation);

    await expect(service.getOperation(customerId, operationId)).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'PAGO_NO_COMPLETADO' } },
    });
    expect(gateway.getOrder).not.toHaveBeenCalled();
  });

  it('does not reveal an operation to a different customer', async () => {
    prisma.checkoutOperation.findFirst.mockResolvedValue(null);
    await expect(service.getOperation('99999999-9999-4999-8999-999999999999', operationId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.checkoutOperation.findFirst).toHaveBeenCalledWith({
      where: { id: operationId, customerId: '99999999-9999-4999-8999-999999999999' },
    });
  });

  it('rejects prepare() with 409 CHECKOUT_READ_ONLY_MODE in G6 read-only mode before Prisma, revalidate, or createOrder', async () => {
    quotes.replace(customerId, quote);
    gateway.isG6ReadOnlyMode.mockReturnValue(true);

    await expect(service.prepare(
      customerId,
      { quoteId: 'Q-1', cartVersion: 8, simulationConfirmed: true },
      '33333333-3333-4333-8333-333333333333',
    )).rejects.toMatchObject({
      status: 409,
      response: { error: { code: 'CHECKOUT_READ_ONLY_MODE' } },
    });

    expect(prisma.checkoutOperation.findUnique).not.toHaveBeenCalled();
    expect(prisma.checkoutOperation.findFirst).not.toHaveBeenCalled();
    expect(prisma.checkoutOperation.create).not.toHaveBeenCalled();
    expect(prisma.checkoutOperation.update).not.toHaveBeenCalled();
    expect(prisma.checkoutOperation.updateMany).not.toHaveBeenCalled();
    expect(gateway.revalidate).not.toHaveBeenCalled();
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });
});
