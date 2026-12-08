import * as http from 'node:http';
import { once } from 'node:events';
import { CatalogService } from './catalog.service';
import { createRealProvider, CONTRACT_SHA, CONTRACT_VERSION } from './provider';

const featuredId = '00000000-0000-4000-8000-000000000045';
type Fault = 'categories-503' | 'categories-timeout' | 'featured-503' | 'featured-timeout' | null;

describe('TASK-F006-INT-001 isolated failure/timeout/recovery simulation', () => {
  let server: http.Server;
  let baseUrl: string;
  let fault: Fault;
  let requests: string[];

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      requests.push(path);
      const isCategories = path === '/api/v1/categorias';
      const isFeatured = path === `/api/v1/productos/${featuredId}`;
      const matchesFault = (fault?.startsWith('categories-') && isCategories) ||
        (fault?.startsWith('featured-') && isFeatured);

      if (matchesFault && fault?.endsWith('-503')) {
        response.writeHead(503, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 'SYNTHETIC_UPSTREAM_FAILURE' }));
        return;
      }
      // Leave the loopback socket open. Native fetch must abort it when the
      // provider's shared Home deadline expires.
      if (matchesFault && fault?.endsWith('-timeout')) return;

      response.writeHead(200, { 'content-type': 'application/json' });
      if (isCategories) {
        response.end(JSON.stringify({ categories: [
          { categoria_id: 'running', name: 'Running', status: 'ACTIVA' },
        ] }));
        return;
      }
      if (isFeatured) {
        response.end(JSON.stringify({
          product_id: featuredId,
          name: 'Synthetic editorial fixture',
          slug: 'synthetic-editorial-fixture',
          categoria_id: 'running',
          marca_id: 'fixture-brand',
          status: 'ACTIVO',
          images: [],
        }));
        return;
      }
      response.end(JSON.stringify({ code: 'UNEXPECTED_SYNTHETIC_PATH' }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Local simulation server did not bind a TCP port');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });

  beforeEach(() => {
    fault = null;
    requests = [];
  });

  it.each([
    ['categories-503', { code: 'CATALOG_UNAVAILABLE', status: 503, diagnostic: 'PROVIDER_HTTP_503' }],
    ['categories-timeout', { code: 'CATALOG_TIMEOUT', status: 503, diagnostic: 'PROVIDER_TIMEOUT' }],
    ['featured-503', { code: 'CATALOG_UNAVAILABLE', status: 503, diagnostic: 'PROVIDER_HTTP_503' }],
    ['featured-timeout', { code: 'CATALOG_TIMEOUT', status: 503, diagnostic: 'HOME_SELECTION_TIMEOUT' }],
  ] as const)('returns a safe Home error for %s, then recovers on retry', async (scenario, expectedError) => {
    const provider = createRealProvider({
      NODE_ENV: 'test',
      CATALOG_INTEGRATION_APPROVED: 'true',
      PRODUCTOS_BASE_URL: baseUrl,
      PRODUCTOS_TIMEOUT_MS: '250', // Local test configuration only; never a Render setting.
      PRODUCTOS_SERVICE_TOKEN: 'synthetic-local-test-token',
      PRODUCTOS_CONTRACT_VERSION: CONTRACT_VERSION,
      PRODUCTOS_CONTRACT_SHA: CONTRACT_SHA,
      CATALOG_FEATURED_ENABLED: 'true',
      CATALOG_FEATURED_APPROVED: 'true',
      CATALOG_FEATURED_IDS: featuredId,
    });
    const service = new CatalogService(provider, { get: () => 30_000 } as never);

    fault = scenario;
    await expect(service.home(new URLSearchParams(), '00000000-0000-4000-8000-000000000101'))
      .rejects.toMatchObject(expectedError);
    expect(requests).toContain('/api/v1/categorias');
    if (scenario.startsWith('featured-'))
      expect(requests).toContain(`/api/v1/productos/${featuredId}`);
    expect(service.cacheControlFor(new URL('http://127.0.0.1/api/v1/catalog/home'))).toBe('no-store');

    // The same service and provider are reused. A rejected request must not be
    // cached; the local upstream now recovers and returns the full Home.
    await new Promise<void>(resolve => setTimeout(resolve, 25));
    requests = [];
    fault = null;
    const recovered = await service.home(new URLSearchParams(), '00000000-0000-4000-8000-000000000102');
    expect(recovered).toEqual({
      categories: [{ categoryId: 'running', name: 'Running' }],
      featuredProducts: [{
        productId: featuredId,
        slug: 'synthetic-editorial-fixture',
        name: 'Synthetic editorial fixture',
        categoryId: 'running',
        brandId: 'fixture-brand',
        image: null,
      }],
    });
    expect(requests.filter(path => path === '/api/v1/categorias')).toHaveLength(1);
    expect(requests.filter(path => path === `/api/v1/productos/${featuredId}`)).toHaveLength(1);

    const recoveredRequestCount = requests.length;
    await expect(service.home(new URLSearchParams(), '00000000-0000-4000-8000-000000000103'))
      .resolves.toEqual(recovered);
    expect(requests).toHaveLength(recoveredRequestCount);
  });
});
