import { ConfigService } from '@nestjs/config';
import { httpMetricsRegistry } from '../observability/http-metrics.registry';
import { G7Client } from './g7.client';

describe('G7Client APIM transport', () => {
  const apiUrl = 'https://g7-seguridad-apim.azure-api.net/seguridad/v1';
  const apimKey = 'synthetic-apim-key';
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => Response.json({ ok: true }));
  });

  afterEach(() => fetchSpy.mockRestore());

  it('sends the APIM key on token and bearer-authenticated G7 requests without changing their bodies', async () => {
    const client = new G7Client(new ConfigService({
      G7_API_URL: apiUrl, G7_APIM_SUBSCRIPTION_KEY: apimKey, HTTP_TIMEOUT_MS: 1000,
    }));
    const tokenBody = { grant_type: 'client_credentials', client_id: 'fixture-client', client_secret: 'synthetic-secret' };
    await client.call('auth/token', tokenBody, undefined, 200, true);
    await client.call('auth/introspeccion', { token: 'synthetic-user-token' }, 'synthetic-service-token', 200);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [tokenUrl, tokenInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(tokenUrl).toBe(`${apiUrl}/auth/token`);
    expect(new Headers(tokenInit.headers).get('Ocp-Apim-Subscription-Key')).toBe(apimKey);
    expect(new Headers(tokenInit.headers).get('Content-Type')).toBe('application/x-www-form-urlencoded');
    expect(String(tokenInit.body)).toBe(new URLSearchParams(tokenBody).toString());

    const [inspectionUrl, inspectionInit] = fetchSpy.mock.calls[1] as [string, RequestInit];
    expect(inspectionUrl).toBe(`${apiUrl}/auth/introspeccion`);
    expect(new Headers(inspectionInit.headers).get('Ocp-Apim-Subscription-Key')).toBe(apimKey);
    expect(new Headers(inspectionInit.headers).get('Authorization')).toBe('Bearer synthetic-service-token');
    expect(String(inspectionInit.body)).toBe(JSON.stringify({ token: 'synthetic-user-token' }));
  });

  it('fails closed before sending when the APIM key is missing', async () => {
    const client = new G7Client(new ConfigService({ G7_API_URL: apiUrl, HTTP_TIMEOUT_MS: 1000 }));
    await expect(client.call('auth/login', { correo: 'fixture@example.invalid', contrasena: 'synthetic' }))
      .rejects.toMatchObject({ status: 503, response: { code: 'AUTH_UNAVAILABLE' } });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('records real elapsed duration in externalMetrics when G7 fetch fails or times out', async () => {
    httpMetricsRegistry.reset();
    let now = 1000;
    const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
    fetchSpy.mockImplementationOnce(async () => {
      now = 1125;
      const err = new Error('timed out');
      err.name = 'TimeoutError';
      throw err;
    });

    try {
      const client = new G7Client(new ConfigService({
        G7_API_URL: apiUrl, G7_APIM_SUBSCRIPTION_KEY: apimKey, HTTP_TIMEOUT_MS: 1000,
      }));
      await expect(client.call('auth/login', { correo: 'fixture@example.invalid', contrasena: 'synthetic' }))
        .rejects.toMatchObject({ status: 503, response: { code: 'AUTH_UNAVAILABLE' } });

      const g7Metrics = httpMetricsRegistry.snapshot().externalModules.G7;
      expect(g7Metrics).toEqual({
        totalCalls: 1,
        errors: 1,
        avgDurationMs: 125,
        maxDurationMs: 125,
        lastStatusCode: null,
      });
    } finally {
      nowSpy.mockRestore();
      httpMetricsRegistry.reset();
    }
  });
});
