import { ConfigService } from '@nestjs/config';
import { G7DispatchTokenProvider } from './g7-dispatch-token.provider';

function jwt(claims: Record<string, unknown>): string {
  return `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.fixture-signature`;
}

describe('G7DispatchTokenProvider', () => {
  const token = jwt({ tipo: 'servicio', aud: ['api-despacho'], scope: 'seguimientos:leer' });
  const configValues = {
    ORDERS_TRACKING_SOURCE: 'g2', G2_TRACKING_INTEGRATION_APPROVED: 'true', ORDERS_SOURCE: 'real',
    G5_SALES_INTEGRATION_APPROVED: 'true', AUTH_ENABLED: 'true', USE_MOCKS: false,
    G7_API_URL: 'https://g7-seguridad-apim.azure-api.net/seguridad/v1',
    G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key', NODE_ENV: 'development',
    G7_DISPATCH_CLIENT_ID: 'marketplace-dispatch', G7_DISPATCH_CLIENT_SECRET: 'synthetic-secret-'.repeat(3),
    G7_SERVICE_TOKEN_TIMEOUT_MS: 1500,
  };
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => { fetchSpy = jest.spyOn(global, 'fetch'); });
  afterEach(() => fetchSpy.mockRestore());

  it('requests only the dedicated client grant and validates G2 audience/scope/type', async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({
      accessToken: token, tokenType: 'Bearer', expiresIn: 300, scopes: ['seguimientos:leer'],
    }), { status: 200 }));
    const provider = new G7DispatchTokenProvider(new ConfigService(configValues));
    await expect(provider.getAccessToken()).resolves.toBe(token);
    const [url, init] = fetchSpy.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe('https://g7-seguridad-apim.azure-api.net/seguridad/v1/auth/token');
    expect(new Headers(init.headers).get('Ocp-Apim-Subscription-Key')).toBe('synthetic-apim-key');
    const body = new URLSearchParams(String(init.body));
    expect(body.get('grant_type')).toBe('client_credentials');
    expect(body.get('client_id')).toBe('marketplace-dispatch');
    expect(body.has('scope')).toBe(false);
    expect(body.has('audience')).toBe(false);
    expect(String(init.body)).not.toContain('user-jwt');
  });

  it('fails closed when selection/approval is absent or G7 returns the wrong grant', async () => {
    const disabled = new G7DispatchTokenProvider(new ConfigService({ ...configValues, G2_TRACKING_INTEGRATION_APPROVED: 'false' }));
    await expect(disabled.getAccessToken()).rejects.toMatchObject({ status: 503 });
    expect(fetchSpy).not.toHaveBeenCalled();

    for (const claims of [
      { tipo: 'servicio', aud: 'api-productos', scope: 'seguimientos:leer' },
      { tipo: 'usuario', aud: 'api-despacho', scope: 'seguimientos:leer' },
      { tipo: 'servicio', aud: 'api-despacho', scope: 'catalogo:leer' },
    ]) {
      fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({
        accessToken: jwt(claims), tokenType: 'Bearer', expiresIn: 300, scopes: ['seguimientos:leer'],
      }), { status: 200 }));
      const invalid = new G7DispatchTokenProvider(new ConfigService(configValues));
      await expect(invalid.getAccessToken()).rejects.toMatchObject({ status: 503 });
    }
  });
});
