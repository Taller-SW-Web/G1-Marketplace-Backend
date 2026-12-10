import { PrismaService } from '../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { HealthService } from './health.service';

describe('HealthService', () => {
  const prisma = {
    $queryRaw: jest.fn(),
    cart: { count: jest.fn() },
    wishlistItem: { count: jest.fn() },
  } as unknown as PrismaService;
  let service: HealthService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new HealthService(prisma, new ConfigService({ NODE_ENV: 'test' }));
  });

  it('reports readiness without reading business counts', async () => {
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([{ '?column?': 1 }]);
    (prisma.cart.count as jest.Mock).mockResolvedValue(2);
    (prisma.wishlistItem.count as jest.Mock).mockResolvedValue(3);

    const result = await service.checkReadiness();

    expect(result.httpStatus).toBe(200);
    expect(result.body).toEqual({ status: 'UP', service: 'g1-marketplace-backend',
      environment: 'test', database: { connected: true }, timestamp: expect.any(String) });
    expect(new Date(result.body.timestamp).toISOString()).toBe(result.body.timestamp);
    expect(prisma.cart.count).not.toHaveBeenCalled();
    expect(prisma.wishlistItem.count).not.toHaveBeenCalled();
  });

  it('reports sanitized database failure without leaking the driver error', async () => {
    (prisma.$queryRaw as jest.Mock).mockRejectedValue(
      new Error('secret connection details'),
    );

    const result = await service.checkReadiness();

    expect(result.httpStatus).toBe(503);
    expect(result.body).toEqual({ status: 'DOWN', service: 'g1-marketplace-backend',
      environment: 'test', database: { connected: false }, timestamp: expect.any(String) });
    expect(prisma.cart.count).not.toHaveBeenCalled();
    expect(prisma.wishlistItem.count).not.toHaveBeenCalled();
    expect(JSON.stringify(result.body)).not.toContain('secret connection details');
  });

  it('checks G5, G6 and G7 dependencies on /ready without leaking secrets', async () => {
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([{ '?column?': 1 }]);
    const configured = new HealthService(
      prisma,
      {
        get: (key: string, fallback?: string) =>
          ({
            NODE_ENV: 'test',
            VENTAS_BASE_URL: 'https://g5.example.test',
            PRODUCTOS_BASE_URL: 'https://g6.example.test',
            G7_API_URL: 'https://g7.example.test/seguridad/v1',
            G7_APIM_SUBSCRIPTION_KEY: 'super-secret-apim-key',
          })[key] ?? fallback,
      } as unknown as ConfigService,
    );

    const seen: Array<{ url: string; apimKey?: string }> = [];
    const fetchMock = jest.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seen.push({ url: String(input), apimKey: headers['Ocp-Apim-Subscription-Key'] });
      return new Response('{}', { status: 200 });
    });

    const result = await configured.checkReadiness({
      includeDependencies: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.httpStatus).toBe(200);
    expect(result.body.status).toBe('UP');
    expect(result.body.dependencies).toEqual({
      g5: { configured: true, reachable: true, status: 'UP', httpStatus: 200, latencyMs: expect.any(Number) },
      g6: { configured: true, reachable: true, status: 'UP', httpStatus: 200, latencyMs: expect.any(Number) },
      g7: { configured: true, reachable: true, status: 'UP', httpStatus: 200, latencyMs: expect.any(Number) },
    });
    expect(seen).toEqual([
      { url: 'https://g5.example.test/health', apimKey: undefined },
      { url: 'https://g6.example.test/health', apimKey: undefined },
      { url: 'https://g7.example.test/seguridad/v1/auth/.well-known/jwks.json', apimKey: 'super-secret-apim-key' },
    ]);
    expect(JSON.stringify(result.body)).not.toContain('super-secret-apim-key');
  });

  it('returns 503 DEGRADED when a configured external dependency fails or times out', async () => {
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([{ '?column?': 1 }]);
    const configured = new HealthService(
      prisma,
      {
        get: (key: string, fallback?: string) =>
          ({
            NODE_ENV: 'test',
            VENTAS_BASE_URL: 'https://g5.example.test',
            PRODUCTOS_BASE_URL: 'https://g6.example.test',
          })[key] ?? fallback,
      } as unknown as ConfigService,
    );

    const fetchMock = jest.fn(async (input: URL | RequestInfo) => {
      if (String(input).includes('g5.example.test')) {
        return new Response('unavailable', { status: 503 });
      }
      throw new Error('network secret error');
    });

    const result = await configured.checkReadiness({
      includeDependencies: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.httpStatus).toBe(503);
    expect(result.body.status).toBe('DEGRADED');
    expect(result.body.dependencies?.g5).toMatchObject({ configured: true, reachable: false, status: 'DOWN', httpStatus: 503 });
    expect(result.body.dependencies?.g6).toMatchObject({ configured: true, reachable: false, status: 'DOWN', httpStatus: null });
    expect(result.body.dependencies?.g7).toEqual({
      configured: false,
      reachable: false,
      status: 'NOT_CONFIGURED',
      httpStatus: null,
      latencyMs: null,
    });
    expect(JSON.stringify(result.body)).not.toContain('network secret error');
  });

  it('uses exact AUTH_JWKS_URL without trailing slash, omits APIM key for another origin, and treats 401/404 as DOWN', async () => {
    (prisma.$queryRaw as jest.Mock).mockResolvedValue([{ '?column?': 1 }]);
    const configured = new HealthService(
      prisma,
      {
        get: (key: string, fallback?: string) =>
          ({
            NODE_ENV: 'test',
            VENTAS_BASE_URL: 'https://g5.example.test',
            PRODUCTOS_BASE_URL: 'https://g6.example.test',
            AUTH_JWKS_URL: 'https://jwks-other.example.test/jwks',
            G7_API_URL: 'https://g7-apim.example.test/seguridad/v1',
            G7_APIM_SUBSCRIPTION_KEY: 'super-secret-apim-key',
          })[key] ?? fallback,
      } as unknown as ConfigService,
    );

    const seen: Array<{ url: string; apimKey?: string }> = [];
    const fetchMock = jest.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const url = String(input);
      seen.push({ url, apimKey: headers['Ocp-Apim-Subscription-Key'] });
      if (url.includes('g5.example.test')) return new Response('unauthorized', { status: 401 });
      if (url.includes('g6.example.test')) return new Response('not found', { status: 404 });
      return new Response('{"keys":[]}', { status: 200 });
    });

    const result = await configured.checkReadiness({
      includeDependencies: true,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.httpStatus).toBe(503);
    expect(result.body.status).toBe('DEGRADED');
    expect(seen).toEqual([
      { url: 'https://g5.example.test/health', apimKey: undefined },
      { url: 'https://g6.example.test/health', apimKey: undefined },
      { url: 'https://jwks-other.example.test/jwks', apimKey: undefined },
    ]);
    expect(result.body.dependencies?.g5).toMatchObject({ reachable: false, status: 'DOWN', httpStatus: 401 });
    expect(result.body.dependencies?.g6).toMatchObject({ reachable: false, status: 'DOWN', httpStatus: 404 });
    expect(result.body.dependencies?.g7).toMatchObject({ reachable: true, status: 'UP', httpStatus: 200 });
  });
});
