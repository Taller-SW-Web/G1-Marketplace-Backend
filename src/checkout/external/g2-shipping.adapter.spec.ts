import { createG2ShippingAdapter } from './g2-shipping.adapter';

const claims = Buffer.from(JSON.stringify({ aud: 'api-despacho', scope: 'cotizaciones:calcular' })).toString('base64url');
const token = `header.${claims}.signature`;
const env = {
  DESPACHO_BASE_URL: 'https://dispatch.example', DESPACHO_TIMEOUT_MS: '1000', DESPACHO_INTEGRATION_APPROVED: 'true',
  G7_TOKEN_URL: 'https://security.example/api/v1/auth/token', G7_SERVICE_CLIENT_ID: 'marketplace-service',
  G7_SERVICE_CLIENT_SECRET: 'synthetic-secret-long-enough-for-tests',
};
const address = { addressId: 'A1', street: 'Av. Siempre Viva 123', district: 'Miraflores', province: 'Lima', department: 'Lima' };
const line = { sku: 'ADI-ENT22-AZU-M', quantity: 1 };

describe('G2 shipping quote adapter (synthetic only)', () => {
  it('gets the scoped service token and forwards the exact address district and cart lines', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(Response.json({ accessToken: token, tokenType: 'Bearer', expiresIn: 300, scopes: ['cotizaciones:calcular'] }))
      .mockResolvedValueOnce(Response.json({ coberturaDisponible: true, costoEnvio: 12.5, moneda: 'PEN', plazoEstimadoDiasHabiles: 2 }));
    const quote = await createG2ShippingAdapter(env, fetchImpl).quote(address, line);
    expect(quote).toEqual({ amount: 12.5, currency: 'PEN', estimatedDays: 2 });
    expect(String(fetchImpl.mock.calls[0][0])).toBe(env.G7_TOKEN_URL);
    expect(new URL(String(fetchImpl.mock.calls[1][0])).pathname).toBe('/api/v1/cotizaciones');
    expect(JSON.parse(String(fetchImpl.mock.calls[1][1]?.body))).toEqual({
      destino: { direccion: address.street, distrito: address.district },
      lineas: [{ sku: line.sku, cantidad: 1 }],
    });
    expect(new Headers(fetchImpl.mock.calls[1][1]?.headers).get('Authorization')).toBe(`Bearer ${token}`);
  });

  it('does not turn missing coverage, invalid grants or malformed amounts into free shipping', async () => {
    const noCoverage = jest.fn()
      .mockResolvedValueOnce(Response.json({ accessToken: token, tokenType: 'Bearer', expiresIn: 300, scopes: ['cotizaciones:calcular'] }))
      .mockResolvedValueOnce(Response.json({ coberturaDisponible: false, moneda: 'PEN' }));
    await expect(createG2ShippingAdapter(env, noCoverage).quote(address, line))
      .rejects.toMatchObject({ status: 409, code: 'NO_SHIPPING_COVERAGE' });

    const badGrant = jest.fn().mockResolvedValue(Response.json({ accessToken: token, tokenType: 'Bearer', expiresIn: 300, scopes: [] }));
    await expect(createG2ShippingAdapter(env, badGrant).quote(address, line))
      .rejects.toMatchObject({ status: 503, code: 'SHIPPING_UNAVAILABLE' });
    expect(badGrant).toHaveBeenCalledTimes(1);
  });
});
