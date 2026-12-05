import { ConfigService } from '@nestjs/config';
import { G6CheckoutProvider, CHECKOUT_G6_PIN, CHECKOUT_G6_SCOPES } from '../../checkout/external/g6-checkout.provider';
import { G6ReorderCommerceProvider } from './g6-reorder-commerce.provider';

const token = `e30.${Buffer.from(JSON.stringify({
  sub: 'modulo-marketplace', tipo: 'servicio', aud: 'api-productos', scope: CHECKOUT_G6_SCOPES.join(' '),
})).toString('base64url')}.synthetic-signature`;
const sku = 'ADI-ENT22-AZU-M';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('G6ReorderCommerceProvider (LOCAL/MOCK HTTP fixtures)', () => {
  const values: Record<string, unknown> = {};
  let fetchMock: jest.SpyInstance;
  let provider: G6ReorderCommerceProvider;
  let inventoryResult = 'SUFICIENTE';

  const price = () => ({
    sku, currency: 'PEN', precio_regular: 89.9, precio_oferta: 79.9,
    price_version: 4, channel_id: 'MARKETPLACE', vigencia_id: 'synthetic-vigencia', origen: 'SKU_OVERRIDE',
    valid_from: new Date(Date.now() - 60_000).toISOString(), valid_until: new Date(Date.now() + 3_600_000).toISOString(),
  });

  beforeEach(() => {
    inventoryResult = 'SUFICIENTE';
    Object.assign(values, {
      NODE_ENV: 'development', USE_MOCKS: false, AUTH_ENABLED: 'true', ORDERS_SOURCE: 'real',
      G5_SALES_INTEGRATION_APPROVED: 'true', REORDER_ENABLED: 'true', REORDER_SOURCE: 'g6',
      REORDER_G6_INTEGRATION_APPROVED: 'true', REORDER_G6_PRICE_APPROVED: 'true',
      REORDER_G6_QUANTITY_APPROVED: 'true', REORDER_G6_CONTRACT_VERSION: CHECKOUT_G6_PIN.version,
      REORDER_G6_CONTRACT_BLOB: CHECKOUT_G6_PIN.gitBlob,
      PRODUCTOS_BASE_URL: 'https://g6.example.test', G7_TOKEN_URL: 'https://g7.example.test/api/v1/auth/token',
      G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key',
      PRODUCTOS_CLIENT_SECRET: 'synthetic-only-client-secret-for-tests',
      WISHLIST_COMMERCE_AUTH_MODE: 'client-credentials', PRODUCTOS_TIMEOUT_MS: '1000',
    });
    const config = new ConfigService(values);
    provider = new G6ReorderCommerceProvider(new G6CheckoutProvider(config));
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url === values.G7_TOKEN_URL) {
        return jsonResponse({ accessToken: token, tokenType: 'Bearer', expiresIn: 3600, scopes: [...CHECKOUT_G6_SCOPES] });
      }
      if (url.includes('/precios/skus/')) return jsonResponse(price());
      if (url.endsWith('/inventario/disponibilidad/comercial/verificar')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { lines: Array<{ sku: string; quantity: number }> };
        return jsonResponse({
          evaluated_at: new Date().toISOString(), binding: false,
          items: body.lines.map((line) => ({ sku: line.sku, requested_quantity: line.quantity,
            result: inventoryResult, reason_code: inventoryResult === 'INSUFICIENTE' ? 'STOCK_LIMIT' : null })),
        });
      }
      return jsonResponse({ code: 'FIXTURE_ROUTE_NOT_FOUND' }, 404);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const key of Object.keys(values)) delete values[key];
  });

  it('checks current offer price and total quantity with binding=false, without checkout gates or reservation', async () => {
    await expect(provider.checkSku({ sku, requestedQuantity: 2, currentQuantity: 1 })).resolves.toEqual({
      status: 'AVAILABLE', maxAdditionalQuantity: 2, quote: { amount: 79.9, currency: 'PEN', version: 4 },
    });
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      'https://g7.example.test/api/v1/auth/token',
      `https://g6.example.test/api/v1/precios/skus/${sku}?canal=MARKETPLACE`,
      'https://g6.example.test/api/v1/inventario/disponibilidad/comercial/verificar',
    ]);
    const tokenForm = new URLSearchParams(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(tokenForm.get('grant_type')).toBe('client_credentials');
    expect(new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers).get('Ocp-Apim-Subscription-Key'))
      .toBe('synthetic-apim-key');
    expect(tokenForm.has('scope')).toBe(true);
    expect(String((fetchMock.mock.calls[0][1] as RequestInit).body)).not.toContain('fixture-user-token');
    const inventoryRequest = fetchMock.mock.calls[2][1] as RequestInit;
    expect(JSON.parse(String(inventoryRequest.body))).toEqual({
      channel_id: 'MARKETPLACE', fulfillment: { mode: 'ENVIO_DOMICILIO' },
      lines: [{ sku, quantity: 3 }],
    });
    expect(String(fetchMock.mock.calls[2][0])).not.toContain('reserva');
  });

  it('maps INSUFICIENTE to STOCK_LIMIT without guessing any remaining stock', async () => {
    inventoryResult = 'INSUFICIENTE';
    await expect(provider.checkSku({ sku, requestedQuantity: 2, currentQuantity: 1 })).resolves.toEqual({ status: 'STOCK_LIMIT' });
  });

  it('maps a missing current price to NOT_AVAILABLE and never checks quantity', async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo) => String(input) === values.G7_TOKEN_URL
      ? jsonResponse({ accessToken: token, tokenType: 'Bearer', expiresIn: 3600, scopes: [...CHECKOUT_G6_SCOPES] })
      : jsonResponse({ code: 'NOT_FOUND' }, 404));
    await expect(provider.checkSku({ sku, requestedQuantity: 1, currentQuantity: 0 })).resolves.toEqual({ status: 'NOT_AVAILABLE' });
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/verificar'))).toBe(false);
  });

  it('fails closed for indeterminate quantity and does not convert it into out of stock', async () => {
    inventoryResult = 'INDETERMINADO';
    await expect(provider.checkSku({ sku, requestedQuantity: 1, currentQuantity: 0 })).rejects.toMatchObject({
      status: 503, code: 'G6_INVENTORY_UNDETERMINED',
    });
  });

  it.each([
    ['price rate limit', 'price-429', 'G6_CHECKOUT_RATE_LIMITED'],
    ['price service error', 'price-503', 'G6_PRICE_UNAVAILABLE'],
    ['malformed price', 'price-malformed', 'G6_PRICE_INVALID_RESPONSE'],
    ['inventory service error', 'inventory-503', 'G6_INVENTORY_UNAVAILABLE'],
    ['malformed inventory binding', 'inventory-malformed', 'G6_INVENTORY_INVALID_RESPONSE'],
  ])('fails closed on %s', async (_label, mode, expectedCode) => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url === values.G7_TOKEN_URL) return jsonResponse({
        accessToken: token, tokenType: 'Bearer', expiresIn: 3600, scopes: [...CHECKOUT_G6_SCOPES],
      });
      if (url.includes('/precios/skus/')) {
        if (mode === 'price-429') return jsonResponse({}, 429);
        if (mode === 'price-503') return jsonResponse({}, 503);
        if (mode === 'price-malformed') return jsonResponse({ ...price(), precio_oferta: 'not-a-number' });
        return jsonResponse(price());
      }
      if (url.endsWith('/verificar')) {
        if (mode === 'inventory-503') return jsonResponse({}, 503);
        const body = JSON.parse(String(init?.body ?? '{}')) as { lines: Array<{ sku: string; quantity: number }> };
        return jsonResponse({ evaluated_at: new Date().toISOString(), binding: true, items: body.lines.map((line) => ({
          sku: line.sku, requested_quantity: line.quantity, result: 'SUFICIENTE', reason_code: null,
        })) });
      }
      return jsonResponse({}, 404);
    });
    await expect(provider.checkSku({ sku, requestedQuantity: 1, currentQuantity: 0 })).rejects.toMatchObject({ code: expectedCode });
  });

  it('rejects an invalid G7 grant and disabled F-031 gates before G6 reads', async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo) => String(input) === values.G7_TOKEN_URL
      ? jsonResponse({ accessToken: `e30.${Buffer.from(JSON.stringify({
        sub: 'modulo-marketplace', tipo: 'servicio', aud: 'api-productos', scope: 'catalogo:leer',
      })).toString('base64url')}.fixture`, tokenType: 'Bearer', expiresIn: 300, scopes: ['precios:leer', 'inventario:disponibilidad:leer'] })
      : jsonResponse({ code: 'MUST_NOT_CALL_G6' }, 500));
    await expect(provider.checkSku({ sku, requestedQuantity: 1, currentQuantity: 0 })).rejects.toMatchObject({
      diagnostic: 'G7_TOKEN_INVALID_RESPONSE',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    Object.assign(values, { REORDER_G6_INTEGRATION_APPROVED: 'false', CHECKOUT_G6_INTEGRATION_APPROVED: 'true' });
    const disabled = new G6ReorderCommerceProvider(new G6CheckoutProvider(new ConfigService(values)));
    await expect(disabled.checkSku({ sku, requestedQuantity: 1, currentQuantity: 0 })).rejects.toMatchObject({
      code: 'G6_REORDER_INTEGRATION_DISABLED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps a timeout to a recoverable 504 before any cart mutation', async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo) => {
      if (String(input) === values.G7_TOKEN_URL) return jsonResponse({
        accessToken: token, tokenType: 'Bearer', expiresIn: 3600, scopes: [...CHECKOUT_G6_SCOPES],
      });
      throw Object.assign(new Error('synthetic timeout'), { name: 'TimeoutError' });
    });
    await expect(provider.checkSku({ sku, requestedQuantity: 1, currentQuantity: 0 })).rejects.toMatchObject({
      status: 504, code: 'G6_CHECKOUT_TIMEOUT',
    });
  });
});
