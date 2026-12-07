import { ConfigService } from '@nestjs/config';
import { G2ShippingQuotesProvider } from './g2-shipping-quotes.provider';
import { G7ShippingQuoteTokenProvider } from './g7-shipping-quote-token.provider';

function token(claims: Record<string, unknown>): string {
  return `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.synthetic-signature`;
}

describe('G2ShippingQuotesProvider (synthetic HTTP contract)', () => {
  const accessToken = token({
    tipo: 'servicio', aud: ['api-despacho'], scope: 'cotizaciones:calcular',
  });
  const values: Record<string, unknown> = {
    CHECKOUT_COMMERCE_SOURCE: 'g6-checkout',
    G2_SHIPPING_QUOTES_INTEGRATION_APPROVED: 'true',
    G2_DISPATCH_API_URL: 'https://g2.example.test/api/v1',
    G2_SHIPPING_QUOTES_TIMEOUT_MS: 1000,
    G7_API_URL: 'https://g7-seguridad-apim.azure-api.net/seguridad/v1',
    G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key',
    G7_SERVICE_CLIENT_ID: 'modulo-marketplace',
    G7_SERVICE_CLIENT_SECRET: 'synthetic-secret-'.repeat(3),
    G7_SERVICE_TOKEN_TIMEOUT_MS: 1000,
    USE_MOCKS: false,
    NODE_ENV: 'test',
  };
  const input = {
    address: { street: 'Av. Javier Prado Este 2465', district: 'San Borja' },
    lines: [{ sku: 'POL-NEG-M', quantity: 5 }, { sku: 'ZAP-RUN-42', quantity: 1 }],
  };
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => {
      throw new Error('Unexpected network request in synthetic G2 contract test');
    });
  });
  afterEach(() => { fetchSpy.mockRestore(); });

  function provider() {
    const config = { get: (key: string, fallback?: unknown) => values[key] ?? fallback } as ConfigService;
    return new G2ShippingQuotesProvider(config, new G7ShippingQuoteTokenProvider(config));
  }

  function grant(scope = 'cotizaciones:calcular') {
    return Response.json({ accessToken: token({ tipo: 'servicio', aud: ['api-despacho'], scope }),
      tokenType: 'Bearer', expiresIn: 3600, scopes: [scope] });
  }

  it('requests an exact quote with destination and SKU quantities using the service grant', async () => {
    fetchSpy
      .mockResolvedValueOnce(grant())
      .mockResolvedValueOnce(Response.json({
        coberturaDisponible: true, tipoCotizacion: 'EXACTA', nombreZona: 'Lima Centro',
        costoEnvio: 10, moneda: 'PEN', plazoEstimadoDiasHabiles: 2,
        fechaEstimadaEntrega: '2026-12-03', cotizadoEn: '2026-12-01T15:00:00Z',
      }));

    await expect(provider().quote(input)).resolves.toEqual({
      destination: input.address,
      lines: input.lines,
      amount: 10,
      currency: 'PEN',
      estimatedDays: 2,
      quotedAt: '2026-12-01T15:00:00.000Z',
      zoneName: 'Lima Centro',
      estimatedDeliveryDate: '2026-12-03',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0][0].toString()).toBe('https://g7-seguridad-apim.azure-api.net/seguridad/v1/auth/token');
    expect(new Headers(fetchSpy.mock.calls[0][1].headers).get('Ocp-Apim-Subscription-Key')).toBe('synthetic-apim-key');
    expect(fetchSpy.mock.calls[0][1].body).toContain('client_id=modulo-marketplace');
    expect(fetchSpy.mock.calls[0][1].body).not.toContain('scope=');
    expect(fetchSpy.mock.calls[1][0].toString()).toBe('https://g2.example.test/api/v1/cotizaciones');
    expect(fetchSpy.mock.calls[1][1].headers).toMatchObject({ Authorization: `Bearer ${accessToken}` });
    expect(fetchSpy.mock.calls[1][1].headers['X-Correlation-Id']).toMatch(/^[0-9a-f-]{36}$/u);
    expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toEqual({
      destino: { distrito: input.address.district },
      lineas: input.lines.map(({ sku, quantity }) => ({ sku, cantidad: quantity })),
    });
  });

  it('blocks uncovered districts, non-exact quotes, and invalid amounts', async () => {
    for (const [payload, expected] of [
      [{ coberturaDisponible: false, mensaje: 'Sin cobertura' }, { status: 409, code: 'NO_SHIPPING_COVERAGE' }],
      [{ coberturaDisponible: true, tipoCotizacion: 'ESTIMADA' }, { status: 409, code: 'SHIPPING_QUOTE_NOT_EXACT' }],
      [{ coberturaDisponible: true, tipoCotizacion: 'EXACTA', costoEnvio: -1, moneda: 'PEN',
        plazoEstimadoDiasHabiles: 1, cotizadoEn: '2026-12-01T15:00:00Z' }, { status: 503, code: 'G2_SHIPPING_INVALID_RESPONSE' }],
    ] as const) {
      fetchSpy.mockReset();
      fetchSpy.mockResolvedValueOnce(grant()).mockResolvedValueOnce(Response.json(payload));
      await expect(provider().quote(input)).rejects.toMatchObject(expected);
    }
  });

  it('fails closed when the token lacks the granted quote scope or the provider is unavailable', async () => {
    fetchSpy.mockResolvedValueOnce(grant('seguimientos:leer'));
    await expect(provider().quote(input)).rejects.toMatchObject({ code: 'G2_SHIPPING_AUTH_UNAVAILABLE' });

    fetchSpy.mockReset();
    fetchSpy.mockResolvedValueOnce(grant()).mockResolvedValueOnce(new Response('', { status: 503 }));
    await expect(provider().quote(input)).rejects.toMatchObject({
      code: 'G2_SHIPPING_PROVIDER_UNAVAILABLE',
      diagnostic: { kind: 'http_response', httpStatus: 503 },
    });
  });

  it('distinguishes a timeout from another transport failure without an HTTP status', async () => {
    fetchSpy.mockResolvedValueOnce(grant()).mockRejectedValueOnce(new TypeError('connection failed'));
    await expect(provider().quote(input)).rejects.toHaveProperty('diagnostic', { kind: 'transport' });

    fetchSpy.mockReset();
    fetchSpy.mockResolvedValueOnce(grant()).mockImplementationOnce(async (_url, options) =>
      new Promise((_resolve, reject) => {
        const signal = options.signal as AbortSignal;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }));
    await expect(provider().quote(input)).rejects.toHaveProperty('diagnostic', { kind: 'timeout' });
  });

  it('never requests G2 outside the approved full G6 checkout or in mock mode', async () => {
    values.CHECKOUT_COMMERCE_SOURCE = 'g6';
    await expect(provider().quote(input)).rejects.toMatchObject({ code: 'G2_SHIPPING_INTEGRATION_DISABLED' });
    expect(fetchSpy).not.toHaveBeenCalled();

    values.CHECKOUT_COMMERCE_SOURCE = 'g6-checkout';
    values.USE_MOCKS = true;
    await expect(provider().quote(input)).rejects.toMatchObject({ code: 'G2_SHIPPING_INTEGRATION_DISABLED' });
    expect(fetchSpy).not.toHaveBeenCalled();
    values.USE_MOCKS = false;
  });
});
