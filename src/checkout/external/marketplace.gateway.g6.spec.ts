import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { G6CheckoutProvider } from './g6-checkout.provider';
import { G5SalesProvider } from './g5-sales.provider';
import { MarketplaceGateway } from './marketplace.gateway';
import { G2ShippingQuotesProvider } from './g2-shipping-quotes.provider';
import type { ProductPriceResponseDTO } from '../../catalog/product-price.dto';
import type { ProductAvailabilityResponseDTO } from '../../catalog/product-availability.dto';

describe('MarketplaceGateway checkout with G6 commerce (synthetic provider)', () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const fixture = {
    customerId,
    sku: 'ADI-ENT22-AZU-M',
    productId: 'PROD-ADI-ENT22',
    unitPriceCents: 7990,
    shippingCents: 1250,
    paymentMethod: 'SIMULATED',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  const values: Record<string, unknown> = {};
  let price: jest.Mock;
  let verifyQuantities: jest.Mock;
  let gateway: MarketplaceGateway;

  beforeEach(() => {
    Object.assign(values, {
      CHECKOUT_SALES_SOURCE: 'g5',
      CHECKOUT_G5_TEST_FIXTURE: JSON.stringify(fixture),
      CHECKOUT_G6_SOURCE: 'real',
      USE_MOCKS: true,
      CHECKOUT_G6_SKU: fixture.sku,
      CHECKOUT_G6_PRODUCT_ID: fixture.productId,
    });
    price = jest.fn().mockResolvedValue({ amount: 79.9, currency: 'PEN', version: 9 });
    verifyQuantities = jest.fn().mockResolvedValue({ available: true, revalidatedAt: new Date().toISOString() });
    const g6 = { getPrice: price, verifyQuantities } as unknown as G6CheckoutProvider;
    const config = {
      get: (key: string, fallback?: unknown) => values[key] ?? fallback,
      getOrThrow: (key: string) => { if (values[key] === undefined) throw new Error(`${key} is required`); return values[key]; },
    } as unknown as ConfigService;
    gateway = new MarketplaceGateway({} as HttpService, config, undefined, g6);
  });

  afterEach(() => {
    for (const key of Object.keys(values)) delete values[key];
  });

  const input = {
    address: {
      addressId: 'g7-address-1', street: 'Synthetic street', district: 'Miraflores',
      province: 'Lima', department: 'Lima',
    },
    addressId: 'g7-address-1',
    cartVersion: 4,
    lines: [{ sku: fixture.sku, quantity: 1 }],
  };

  it('uses G6 price as authoritative and labels fixture shipping separately', async () => {
    const quote = await gateway.createQuote(input, customerId);
    expect(price).toHaveBeenCalledWith(fixture.sku);
    expect(quote).toMatchObject({
      subtotal: { amount: 79.9, currency: 'PEN' },
      discount: { amount: 0, currency: 'PEN' },
      shipping: { amount: 12.5, currency: 'PEN' },
      total: { amount: 92.4, currency: 'PEN' },
      lines: [{ sku: fixture.sku, quantity: 1, productId: fixture.productId,
        unitPrice: { amount: 79.9, currency: 'PEN' } }],
      sources: {
        pricing: 'G6_REAL', shipping: 'G5_FIXTURE', benefits: 'G5_FIXTURE', inventoryRevalidation: 'G6_REAL',
      },
    });
  });

  it('keeps the explicit local mock shipping amount isolated from real G2 checkout', async () => {
    values.CHECKOUT_COMMERCE_SOURCE = 'g6-checkout';
    const getPrice = jest.fn().mockResolvedValue({ data: { price: { regularAmount: 79.9, saleAmount: null } } } as ProductPriceResponseDTO);
    const getAvailability = jest.fn().mockResolvedValue({ data: { availability: 'AVAILABLE', checkedAt: new Date().toISOString() } } as ProductAvailabilityResponseDTO);
    const promotions = { evaluateQuote: jest.fn(async (quote, couponCode) => couponCode
      ? { ...quote, discount: { amount: 3.99, currency: 'PEN' }, total: { amount: 90.91, currency: 'PEN' },
        selectedBenefit: { type: 'COUPON', id: 'ENTRENA5-PROMO', code: couponCode, discount: { amount: 3.99, currency: 'PEN' } } }
      : quote) };
    const privateGateway = gateway as unknown as Record<string, jest.Mock>;
    privateGateway.g6CommerceAdapter = jest.fn(() => ({ getPrice, getAvailability }));
    privateGateway.g6PromotionsAdapter = jest.fn(() => promotions);

    const quote = await gateway.createQuote(input, customerId);
    expect(gateway.isG6ReadOnlyMode()).toBe(false);
    expect(quote).toMatchObject({ subtotal: { amount: 79.9 }, shipping: { amount: 15 }, total: { amount: 94.9 },
      sources: { pricing: 'G6_REAL', shipping: 'MOCK', benefits: 'G6_REAL' } });
    expect(promotions.evaluateQuote).toHaveBeenCalledWith(expect.objectContaining({ quoteId: quote.quoteId }), undefined, customerId);
    expect(gateway.g5OrderPaymentMethod(customerId, quote.quoteId, 'SIMULADO')).toBe('SIMULADO');
    const discounted = await gateway.applyBenefit(quote, 'ENTRENA5', customerId);
    expect(promotions.evaluateQuote).toHaveBeenLastCalledWith(quote, 'ENTRENA5', customerId);
    expect(discounted).toMatchObject({ discount: { amount: 3.99 }, total: { amount: 90.91 },
      selectedBenefit: { code: 'ENTRENA5', id: 'ENTRENA5-PROMO' } });
  });

  it('uses only a synthetic exact G2 response for real integrated checkout shipping', async () => {
    const shippingSnapshot = {
      destination: { street: input.address.street, district: input.address.district },
      lines: input.lines,
      amount: 10,
      currency: 'PEN' as const,
      estimatedDays: 2,
      quotedAt: new Date().toISOString(),
      zoneName: 'Lima Centro',
    };
    const quoteShipping = jest.fn().mockResolvedValue(shippingSnapshot);
    const g2 = { quote: quoteShipping } as unknown as G2ShippingQuotesProvider;
    const config = {
      get: (key: string, fallback?: unknown) => ({
        CHECKOUT_SALES_SOURCE: 'g5', CHECKOUT_COMMERCE_SOURCE: 'g6-checkout',
        CHECKOUT_G6_SKU: fixture.sku, CHECKOUT_G6_PRODUCT_ID: fixture.productId,
        USE_MOCKS: false,
      } as Record<string, unknown>)[key] ?? fallback,
      getOrThrow: (key: string) => ({ CHECKOUT_G6_SKU: fixture.sku, CHECKOUT_G6_PRODUCT_ID: fixture.productId } as Record<string, string>)[key]
        ?? (() => { throw new Error(`${key} is not configured in this test`); })(),
    } as unknown as ConfigService;
    const realGateway = new MarketplaceGateway({} as HttpService, config, undefined, undefined, g2);
    const privateGateway = realGateway as unknown as Record<string, jest.Mock>;
    privateGateway.g6CommerceAdapter = jest.fn(() => ({
      getPrice: jest.fn().mockResolvedValue({ data: { price: { regularAmount: 79.9, saleAmount: null } } }),
      getAvailability: jest.fn().mockResolvedValue({ data: { availability: 'AVAILABLE' } }),
    }));
    privateGateway.g6PromotionsAdapter = jest.fn(() => ({ evaluateQuote: jest.fn(async (quote) => quote) }));

    const quote = await realGateway.createQuote(input, customerId);

    expect(quote).toMatchObject({
      shipping: { amount: 10, currency: 'PEN', estimatedDays: 2 },
      total: { amount: 89.9, currency: 'PEN' },
      g2ShippingQuote: shippingSnapshot,
      sources: { pricing: 'G6_REAL', shipping: 'G2_REAL' },
    });
    expect(quoteShipping).toHaveBeenCalledWith({ address: input.address, lines: input.lines });
  });

  it('sends an automatic promotion as a G5 discount without fabricating a coupon', async () => {
    values.CHECKOUT_COMMERCE_SOURCE = 'g6-checkout';
    const createSalesOrder = jest.fn().mockResolvedValue({
      pedidoId: 'PED-2026-00010', estado: 'CREADO', total: { amount: 89.9, currency: 'PEN' },
      createdAt: new Date().toISOString(),
    });
    const sales = { createOrder: createSalesOrder } as unknown as G5SalesProvider;
    const config = {
      get: (key: string, fallback?: unknown) => ({
        CHECKOUT_SALES_SOURCE: 'g5', CHECKOUT_COMMERCE_SOURCE: 'g6-checkout',
        CHECKOUT_ADDRESS_SOURCE: 'fixture', USE_MOCKS: true, NODE_ENV: 'test',
      } as Record<string, unknown>)[key] ?? fallback,
      getOrThrow: (key: string) => { throw new Error(`${key} is not configured in this test`); },
    } as unknown as ConfigService;
    const g5Gateway = new MarketplaceGateway({} as HttpService, config, sales);
    jest.spyOn(g5Gateway, 'listAddresses').mockResolvedValue([input.address]);

    await g5Gateway.createOrder({
      customerId, checkoutOperationId: 'op-1', idempotencyKey: 'key-1',
      contact: { fullName: 'Ana Prueba', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      total: { amount: 89.9, currency: 'PEN' }, paymentMethod: 'SIMULADO', customerAccessToken: 'customer-token',
      quote: { quoteId: 'Q-G6-CHECKOUT-1', addressId: input.addressId, lines: [
        { sku: fixture.sku, quantity: 1, productId: fixture.productId, unitPrice: { amount: 79.9, currency: 'PEN' } },
      ], quoteSnapshot: { subtotal: { amount: 79.9, currency: 'PEN' }, discount: { amount: 5, currency: 'PEN' },
        shipping: { amount: 15, currency: 'PEN', estimatedDays: 2 },
        shippingSource: 'G2_REAL',
        g2ShippingQuote: {
          destination: { street: input.address.street, district: input.address.district },
          lines: [{ sku: fixture.sku, quantity: 1 }], amount: 15, currency: 'PEN', estimatedDays: 2,
          quotedAt: '2026-12-01T15:00:00.000Z', estimatedDeliveryDate: '2026-12-03',
        },
        selectedBenefit: { type: 'PROMOTION', id: 'AUTO-PROMO-1', discount: { amount: 5, currency: 'PEN' } } } },
    });

    const request = createSalesOrder.mock.calls[0][0];
    expect(request).not.toHaveProperty('cupon');
    expect(request.envio).not.toHaveProperty('fechaEstimadaEntrega');
    expect(request.pago).toMatchObject({ subtotal: 79.9, descuentoCupon: 5, costoEnvio: 15, total: 89.9 });
  });

  it('never creates a real order from a quote with mock shipping', async () => {
    values.CHECKOUT_COMMERCE_SOURCE = 'g6-checkout';
    const createSalesOrder = jest.fn();
    const sales = { createOrder: createSalesOrder } as unknown as G5SalesProvider;
    const config = {
      get: (key: string, fallback?: unknown) => ({
        CHECKOUT_SALES_SOURCE: 'g5', CHECKOUT_COMMERCE_SOURCE: 'g6-checkout',
        CHECKOUT_ADDRESS_SOURCE: 'fixture', USE_MOCKS: true, NODE_ENV: 'test',
      } as Record<string, unknown>)[key] ?? fallback,
      getOrThrow: (key: string) => { throw new Error(`${key} is not configured in this test`); },
    } as unknown as ConfigService;
    const g5Gateway = new MarketplaceGateway({} as HttpService, config, sales);

    jest.spyOn(g5Gateway, 'listAddresses').mockResolvedValue([input.address]);
    await expect(Promise.resolve().then(() => g5Gateway.createOrder({
      customerId, checkoutOperationId: 'op-mock-shipping', idempotencyKey: 'key-mock-shipping',
      contact: { fullName: 'Ana Prueba', documentType: 'DNI', documentNumber: '12345678', phone: '999999999', email: 'ana@example.test' },
      total: { amount: 94.9, currency: 'PEN' }, paymentMethod: 'SIMULADO', customerAccessToken: 'customer-token',
      quote: { quoteId: 'Q-G6-CHECKOUT-MOCK-SHIPPING', addressId: input.addressId, lines: [
        { sku: fixture.sku, quantity: 1, productId: fixture.productId, unitPrice: { amount: 79.9, currency: 'PEN' } },
      ], quoteSnapshot: { subtotal: { amount: 79.9, currency: 'PEN' }, discount: { amount: 0, currency: 'PEN' },
        shipping: { amount: 15, currency: 'PEN', estimatedDays: 2 }, shippingSource: 'MOCK' } },
    }))).rejects.toMatchObject({ status: 409, code: 'SHIPPING_RATE_NOT_AUTHORIZED' });

    expect(createSalesOrder).not.toHaveBeenCalled();
  });

  it('refuses to issue a fixture quote when its expected price differs from G6', async () => {
    price.mockResolvedValue({ amount: 89.9, currency: 'PEN', version: 10 });
    await expect(gateway.createQuote(input, customerId)).rejects.toMatchObject({
      status: 409, code: 'G6_PRICE_FIXTURE_MISMATCH',
    });
  });

  it('uses G6 quantity verification at preparation and preserves fail-closed availability', async () => {
    const quote = await gateway.createQuote(input, customerId);
    const result = await gateway.revalidate(input.lines, customerId, quote.quoteId);
    expect(verifyQuantities).toHaveBeenCalledWith(input.lines);
    expect(result.available).toBe(true);
    verifyQuantities.mockResolvedValue({ available: false, revalidatedAt: new Date().toISOString() });
    await expect(gateway.revalidate(input.lines, customerId, quote.quoteId)).resolves.toMatchObject({ available: false, source: 'G6_REAL' });
  });

  it('does not call G6 to revalidate a prepared quote after its fixture is removed', async () => {
    const quote = await gateway.createQuote(input, customerId);
    delete values.CHECKOUT_G5_TEST_FIXTURE;

    await expect(gateway.revalidate(input.lines, customerId, quote.quoteId)).rejects.toMatchObject({
      status: 503, code: 'G6_CHECKOUT_FIXTURE_REQUIRED',
    });
    expect(verifyQuantities).not.toHaveBeenCalled();
  });
});
