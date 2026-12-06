import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { G7SalesTokenProvider } from './g7-sales-token.provider';

function signedLikeToken(claims: Record<string, unknown>): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `synthetic.${payload}.signature`;
}

describe('G7SalesTokenProvider - offline client_credentials contract', () => {
  let server: Server;
  let apiUrl: string;
  let calls: Array<{ path?: string; contentType?: string; apimKey?: string; form?: URLSearchParams }>;
  let tokenResponse: unknown;
  let holdResponse: ((response: import('node:http').ServerResponse) => void) | undefined;

  const token = (claims: Record<string, unknown> = {
    aud: ['api-ventas'], scope: 'ventas:pedidos:crear',
  }) => signedLikeToken(claims);

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        calls.push({
          path: request.url,
          contentType: request.headers['content-type'],
          apimKey: Array.isArray(request.headers['ocp-apim-subscription-key'])
            ? request.headers['ocp-apim-subscription-key'][0]
            : request.headers['ocp-apim-subscription-key'],
          form: new URLSearchParams(Buffer.concat(chunks).toString('utf8')),
        });
        if (holdResponse) {
          holdResponse(response);
          holdResponse = undefined;
          return;
        }
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(tokenResponse));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    apiUrl = `http://127.0.0.1:${address.port}/api/v1`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    calls = [];
    tokenResponse = { accessToken: token(), tokenType: 'Bearer', expiresIn: 120, scopes: ['ventas:pedidos:crear'] };
    holdResponse = undefined;
  });

  function provider(overrides: Record<string, unknown> = {}) {
    const values: Record<string, unknown> = {
      G7_API_URL: apiUrl,
      G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key',
      G7_SERVICE_CLIENT_ID: 'fixture-client',
      G7_SERVICE_CLIENT_SECRET: 'synthetic-only-client-secret-1234567890',
      G5_SALES_INTEGRATION_APPROVED: 'true',
      CHECKOUT_SALES_SOURCE: 'g5',
      AUTH_ENABLED: 'true',
      USE_MOCKS: false,
      NODE_ENV: 'test',
      HTTP_TIMEOUT_MS: 1000,
      ...overrides,
    };
    const config = { get: (key: string, fallback?: unknown) => values[key] ?? fallback };
    return new G7SalesTokenProvider(config as ConfigService);
  }

  it('posts only client_id and client_secret and validates G7-granted audience and scope', async () => {
    const accessToken = await provider().getAccessToken();

    expect(accessToken).toBe(token());
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      path: '/api/v1/auth/token',
      contentType: expect.stringContaining('application/x-www-form-urlencoded'),
      apimKey: 'synthetic-apim-key',
    });
    expect(Object.fromEntries(calls[0].form!)).toEqual({
      grant_type: 'client_credentials',
      client_id: 'fixture-client',
      client_secret: 'synthetic-only-client-secret-1234567890',
    });
    expect(calls[0].form?.has('scope')).toBe(false);
    expect(calls[0].form?.has('audience')).toBe(false);
    expect(calls[0].form?.has('aud')).toBe(false);
  });

  it('does not wait longer than the remaining order budget, without cancelling the shared token request', async () => {
    holdResponse = (response) => {
      setTimeout(() => {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(tokenResponse));
      }, 250);
    };
    const client = provider();
    const startedAt = Date.now();
    await expect(client.getAccessToken(60)).rejects.toMatchObject({ status: 504 });
    expect(Date.now() - startedAt).toBeLessThan(200);
    // la solicitud compartida a G7 terminó por su cuenta: el siguiente llamador la recibe del caché aunque tenga poco tiempo
    await new Promise((resolve) => setTimeout(resolve, 350));
    await expect(client.getAccessToken(10)).resolves.toBe(token());
    expect(calls).toHaveLength(1);
  });

  it('rejects immediately when the order budget is already spent', async () => {
    const client = provider();
    await expect(client.getAccessToken(0)).rejects.toMatchObject({ status: 504 });
    expect(calls).toHaveLength(0);
  });

  it('coalesces concurrent token requests', async () => {
    let release!: (response: import('node:http').ServerResponse) => void;
    holdResponse = (response) => { release = (res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(tokenResponse));
    }; release(response); };
    const client = provider();
    await expect(Promise.all([client.getAccessToken(), client.getAccessToken(), client.getAccessToken()]))
      .resolves.toEqual([token(), token(), token()]);
    expect(calls).toHaveLength(1);
  });

  it.each([{}, { G7_SERVICE_TOKEN_TIMEOUT_MS: 23_000 }])('uses a dedicated timeout for the G7 service token (%j)', async (override) => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    try {
      await expect(provider({ HTTP_TIMEOUT_MS: 5_000, ...override }).getAccessToken()).resolves.toBe(token());
      expect(timeout).toHaveBeenCalledWith(override.G7_SERVICE_TOKEN_TIMEOUT_MS ?? 15_000);
    } finally {
      timeout.mockRestore();
    }
  });

  it.each([
    { aud: ['api-other'], scope: 'ventas:pedidos:crear' },
    { aud: ['api-ventas'], scope: 'ventas:pedidos:consultar' },
  ])('fails closed when G7 omits the required grant claims', async (claims) => {
    tokenResponse = { accessToken: token(claims), tokenType: 'Bearer', expiresIn: 120, scopes: ['ventas:pedidos:crear'] };
    await expect(provider().getAccessToken()).rejects.toMatchObject({ status: 503, code: 'SALES_AUTH_UNAVAILABLE' });
  });

  it('does not contact G7 before the G5 integration gates are enabled', async () => {
    await expect(provider({ G5_SALES_INTEGRATION_APPROVED: 'false' }).getAccessToken())
      .rejects.toMatchObject({ status: 503, code: 'SALES_AUTH_UNAVAILABLE' });
    expect(calls).toHaveLength(0);
  });

  it('rejects a token endpoint outside the configured G7 API v1 base path', async () => {
    await expect(provider({ G7_API_URL: 'https://g7.example/wrong' }).getAccessToken())
      .rejects.toMatchObject({ status: 503, code: 'SALES_AUTH_UNAVAILABLE' });
    expect(calls).toHaveLength(0);
  });

  it('uses the APIM security base and sends its subscription key on the token request', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(Response.json(tokenResponse));
    try {
      await expect(provider({ G7_API_URL: 'https://g7-seguridad-apim.azure-api.net/seguridad/v1' }).getAccessToken())
        .resolves.toBe(token());
      const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
      expect(String(url)).toBe('https://g7-seguridad-apim.azure-api.net/seguridad/v1/auth/token');
      expect(new Headers(init.headers).get('Ocp-Apim-Subscription-Key')).toBe('synthetic-apim-key');
    } finally {
      fetchMock.mockRestore();
    }
  });
});
