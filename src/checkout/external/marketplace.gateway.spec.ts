import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { MarketplaceGateway } from './marketplace.gateway';
import { G6_COMMERCE_PIN } from '../../catalog/g6-commerce.adapter';

describe('MarketplaceGateway G6 checkout read-only mode', () => {
  const originalFetch = global.fetch;
  const values: Record<string, string> = {
    CHECKOUT_COMMERCE_SOURCE: 'g6',
    CHECKOUT_G6_SKU: 'ADI-ENT22-AZU-M',
    CHECKOUT_G6_PRODUCT_ID: '32a4172c-81b2-b643-1d0f-ae66f627f2ef',
    NODE_ENV: 'test',
    CATALOG_INTEGRATION_APPROVED: 'true',
    PRODUCTOS_BASE_URL: 'https://g6.example',
    PRODUCTOS_AUTH_MODE: 'service-token',
    PRODUCTOS_SERVICE_TOKEN: 'synthetic-test-token',
    PRODUCTOS_TIMEOUT_MS: '1000',
    PRODUCTOS_COMMERCE_CONTRACT_VERSION: G6_COMMERCE_PIN.version,
    PRODUCTOS_COMMERCE_CONTRACT_BLOB: G6_COMMERCE_PIN.gitBlob,
    PRODUCTOS_PRICE_INTEGRATION_APPROVED: 'true',
    PRODUCTOS_AVAILABILITY_INTEGRATION_APPROVED: 'true',
  };

  afterEach(() => { global.fetch = originalFetch; });

  function gateway(overrides: Record<string, string> = {}) {
    const config = {
      get: (key: string, fallback?: unknown) => overrides[key] ?? values[key] ?? fallback,
      getOrThrow: (key: string) => {
        const value = overrides[key] ?? values[key];
        if (!value) throw new Error(`Missing test config: ${key}`);
        return value;
      },
    } as unknown as ConfigService;
    return new MarketplaceGateway({} as HttpService, config);
  }

  it('builds a quote from G6 reads only and labels shipping and benefits as not quoted', async () => {
    const requests: Array<{ url: string; method: string; authorization: string | null }> = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, method: init?.method ?? 'GET', authorization: new Headers(init?.headers).get('Authorization') });
      const body = url.includes('/precios/') ? {
        sku: 'ADI-ENT22-AZU-M', precio_regular: 99.9, precio_oferta: 79.9, currency: 'PEN',
        channel_id: 'MARKETPLACE', valid_from: '2026-01-01T00:00:00.000Z', valid_until: '2027-01-01T00:00:00.000Z',
        price_version: 4, vigencia_id: 'vigencia-test', origen: 'SKU_OVERRIDE',
      } : { items: [{ sku: 'ADI-ENT22-AZU-M', status: 'DISPONIBLE' }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    const quote = await gateway().createQuote({
      address: { addressId: 'ADR-TEST', street: 'test', district: 'test', province: 'Lima', department: 'Lima' },
      addressId: 'ADR-TEST', cartVersion: 7,
      lines: [{ sku: 'ADI-ENT22-AZU-M', quantity: 1 }],
    });

    expect(quote.subtotal).toEqual({ amount: 79.9, currency: 'PEN' });
    expect(quote.total).toEqual({ amount: 79.9, currency: 'PEN' });
    expect(quote.lines[0]).toMatchObject({ productId: values.CHECKOUT_G6_PRODUCT_ID,
      unitPrice: { amount: 79.9, currency: 'PEN' }, availability: 'AVAILABLE' });
    expect(quote.sources).toEqual({ pricing: 'G6_REAL', shipping: 'NOT_QUOTED', benefits: 'NOT_QUOTED', inventoryRevalidation: 'G6_REAL' });
    expect(requests).toHaveLength(2);
    expect(requests.every((request) => request.method === 'GET')).toBe(true);
    expect(requests.every((request) => request.authorization === 'Bearer synthetic-test-token')).toBe(true);
    expect(requests.map((request) => request.url)).toEqual(expect.arrayContaining([
      'https://g6.example/api/v1/precios/skus/ADI-ENT22-AZU-M?canal=MARKETPLACE',
      'https://g6.example/api/v1/inventario/disponibilidad/comercial?skus=ADI-ENT22-AZU-M&canal=MARKETPLACE',
    ]));
  });

  it('uses the configured SKU and product ID for the approved read-only quote', async () => {
    const sku = 'QA-APPROVED-SKU';
    const productId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const requests: string[] = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      requests.push(url.toString());
      const requestedSku = url.pathname.includes('/precios/')
        ? decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf('/') + 1))
        : url.searchParams.get('skus')!;
      const body = url.pathname.includes('/precios/') ? {
        sku: requestedSku, precio_regular: 99.9, precio_oferta: 79.9, currency: 'PEN',
        channel_id: 'MARKETPLACE', valid_from: '2026-01-01T00:00:00.000Z', valid_until: '2027-01-01T00:00:00.000Z',
        price_version: 4, vigencia_id: 'vigencia-test', origen: 'SKU_OVERRIDE',
      } : { items: [{ sku: requestedSku, status: 'DISPONIBLE' }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    const quote = await gateway({ CHECKOUT_G6_SKU: sku, CHECKOUT_G6_PRODUCT_ID: productId }).createQuote({
      address: { addressId: 'ADR-TEST', street: 'test', district: 'test', province: 'Lima', department: 'Lima' },
      addressId: 'ADR-TEST', cartVersion: 7,
      lines: [{ sku, quantity: 1 }],
    });

    expect(quote.lines[0]).toMatchObject({ sku, productId });
    expect(requests).toEqual(expect.arrayContaining([
      'https://g6.example/api/v1/precios/skus/QA-APPROVED-SKU?canal=MARKETPLACE',
      'https://g6.example/api/v1/inventario/disponibilidad/comercial?skus=QA-APPROVED-SKU&canal=MARKETPLACE',
    ]));
  });

  it('rejects every SKU other than the configured one before contacting G6', async () => {
    global.fetch = jest.fn() as typeof fetch;
    await expect(gateway().createQuote({
      address: { addressId: 'ADR-TEST', street: 'test', district: 'test', province: 'Lima', department: 'Lima' },
      addressId: 'ADR-TEST', cartVersion: 7,
      lines: [{ sku: 'SKU-NOT-APPROVED', quantity: 1 }],
    })).rejects.toMatchObject({ code: 'G6_READ_ONLY_SKU_NOT_APPROVED' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('does not call promotions when the quote marks benefits as not quoted', async () => {
    global.fetch = jest.fn() as typeof fetch;
    await expect(gateway().applyBenefit({
      quoteId: 'Q-G6-READ-test', expiresAt: new Date(Date.now() + 60_000).toISOString(),
      subtotal: { amount: 79.9, currency: 'PEN' }, discount: { amount: 0, currency: 'PEN' },
      shipping: { amount: 0, currency: 'PEN', estimatedDays: 0 }, total: { amount: 79.9, currency: 'PEN' },
      lines: [{ sku: 'ADI-ENT22-AZU-M', quantity: 1 }], addressId: 'ADR-TEST', cartVersion: 7,
      sources: { pricing: 'G6_REAL', shipping: 'NOT_QUOTED', benefits: 'NOT_QUOTED', inventoryRevalidation: 'G6_REAL' },
    }, 'ENTRENA5')).rejects.toMatchObject({ code: 'BENEFITS_NOT_AVAILABLE_IN_READ_ONLY_MODE' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('blocks inventory revalidation and order creation server-side in G6 read-only mode even when CHECKOUT_SALES_SOURCE=g5', async () => {
    global.fetch = jest.fn() as typeof fetch;
    const prevSales = values.CHECKOUT_SALES_SOURCE;
    values.CHECKOUT_SALES_SOURCE = 'g5';
    try {
      const gw = gateway();
      await expect(gw.revalidate([{
        sku: 'ADI-ENT22-AZU-M',
        quantity: 1,
        productId: values.CHECKOUT_G6_PRODUCT_ID,
        unitPrice: { amount: 79.9, currency: 'PEN' },
      }])).rejects.toMatchObject({ status: 503, code: 'REVALIDATION_DISABLED_IN_READ_ONLY_MODE' });

      await expect(Promise.resolve().then(() => gw.createOrder({
        customerId: '0302573c-9c28-4a2c-a54a-4a977c79271c',
        checkoutOperationId: 'op-test-readonly',
        idempotencyKey: 'idem-test-readonly',
        contact: {
          fullName: 'QA User',
          email: 'qa@example.org',
          phone: '999999999',
          documentType: 'DNI',
          documentNumber: '12345678',
        },
        total: { amount: 79.9, currency: 'PEN' },
      }))).rejects.toMatchObject({ status: 503, code: 'ORDER_CREATION_DISABLED_IN_READ_ONLY_MODE' });

      expect(global.fetch).not.toHaveBeenCalled();
    } finally {
      if (prevSales === undefined) delete values.CHECKOUT_SALES_SOURCE;
      else values.CHECKOUT_SALES_SOURCE = prevSales;
    }
  });
});
