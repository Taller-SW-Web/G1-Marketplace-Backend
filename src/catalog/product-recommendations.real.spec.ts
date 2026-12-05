import { CatalogError } from './errors';
import {
  projectRecommendationCard,
  realProductRecommendations,
  F015_CATALOG_READ_TIMEOUT_MS,
  F015_REQUIRED_SCOPES,
  F015_UPSTREAM_BUDGET_MS,
  RECOMMENDATIONS_READ_TIMEOUT_MS,
  RECOMMENDATIONS_SCOPE,
} from './product-recommendations.real';
import { MAX_RECOMMENDATIONS } from './product-recommendations.dto';
import { CONTRACT_SHA, CONTRACT_VERSION, createG6Client } from './g6-client';

const env = {
  NODE_ENV: 'production', CATALOG_SOURCE: 'real', BFF_MODE: 'real',
  CATALOG_INTEGRATION_APPROVED: 'true', PRODUCTOS_AUTH_MODE: 'client-credentials',
  PRODUCTOS_BASE_URL: 'https://g6.example', PRODUCTOS_CONTRACT_VERSION: CONTRACT_VERSION,
  PRODUCTOS_CONTRACT_SHA: CONTRACT_SHA, PRODUCTOS_MEDIA_HOSTS: 'images.example',
  G7_APIM_SUBSCRIPTION_KEY: 'synthetic-apim-key',
};
const source = { product_id: 'p-source', slug: 'polo-real', name: 'Polo real' };
const candidate = (id: string, slug = `producto-${id}`) => ({
  product_id: id, slug, name: `Producto ${id}`, status: 'ACTIVO',
  images: [`https://images.example/${id}.webp`],
});
const rec = (id: string, priority: number, order: number, type = 'CROSS_SELL', availability = 'DISPONIBLE') => ({
  product_id: id, type, rule_priority: priority, presentation_order: order,
  current_price: 79.9, availability,
});

function fakeClient(recommendations: unknown[] = [], products: Record<string, unknown> = {}) {
  const get = jest.fn(async (path: string) => {
    if (path.startsWith('/api/v1/productos/por-slug/')) return source;
    if (path.startsWith('/api/v1/recomendaciones?')) return { recommendations };
    const id = decodeURIComponent(path.split('/')[4]?.split('?')[0] ?? '');
    return Object.prototype.hasOwnProperty.call(products, id) ? products[id] : candidate(id);
  });
  return { get, mediaHosts: new Set(['images.example']), timeoutMs: 5000 } as never as ReturnType<typeof import('./g6-client').createG6Client>;
}

describe('projectRecommendationCard (F-015 REAL)', () => {
  it('projects a complete catalog card without inferring price or currency', () => {
    expect(projectRecommendationCard(candidate('p-1'), new Set(['images.example']), 0)).toEqual({
      productId: 'p-1', slug: 'producto-p-1', name: 'Producto p-1',
      image: { url: 'https://images.example/p-1.webp', alt: 'Producto p-1' },
      type: 'CROSS_SELL', price: null, presentationOrder: 0,
    });
  });
  it.each([
    ['sin imagen', { images: [] }], ['imagen no HTTPS', { images: ['http://images.example/p.webp'] }],
    ['host no aprobado', { images: ['https://evil.example/p.webp'] }], ['slug inválido', { slug: 'Polo Real' }],
    ['sin nombre', { name: '' }], ['inactivo', { status: 'INACTIVO' }], ['sin ID', { product_id: '' }],
  ])('omite candidato %s', (_label, mutation) => {
    expect(projectRecommendationCard({ ...candidate('p-1'), ...mutation }, new Set(['images.example']), 0)).toBeNull();
  });
});

describe('realProductRecommendations (F-015 REAL)', () => {
  it('calls G6 recommendations, enriches IDs, ranks, deduplicates, excludes source, filters unavailable and caps at 8', async () => {
    const recommendations = [
      rec('p-source', 0, 1), rec('p-2', 2, 3, 'UPSELL'), rec('p-1', 1, 2),
      rec('p-1', 1, 3), rec('p-sold-out', 0, 1, 'CROSS_SELL', 'AGOTADO'),
      ...Array.from({ length: 10 }, (_, index) => rec(`p-${index + 10}`, 3, index + 1)),
    ];
    const client = fakeClient(recommendations);
    const requestId = 'a891739e-640e-411f-a1c9-ef704593bbf2';
    const result = await realProductRecommendations('polo-real', env, fetch, requestId, () => client);

    expect(result.meta.sourceProductId).toBe('p-source');
    expect(result.data).toHaveLength(MAX_RECOMMENDATIONS);
    expect(result.data.map(card => card.productId)).toEqual(['p-1', 'p-2', 'p-10', 'p-11', 'p-12', 'p-13', 'p-14', 'p-15']);
    expect(result.data[1].type).toBe('UPSELL');
    expect(result.data.every(card => card.price === null)).toBe(true);
    expect(RECOMMENDATIONS_READ_TIMEOUT_MS).toBe(8000);
    expect(client.get).toHaveBeenCalledWith('/api/v1/productos/por-slug/polo-real?canal=MARKETPLACE', requestId, expect.objectContaining({ allowProductNotFound: true, timeoutMs: F015_CATALOG_READ_TIMEOUT_MS, signal: expect.any(AbortSignal) }));
    expect(client.get).toHaveBeenCalledWith('/api/v1/recomendaciones?productoId=p-source&canal=MARKETPLACE', requestId, expect.objectContaining({ timeoutMs: 8000, signal: expect.any(AbortSignal) }));
    expect(client.get).toHaveBeenCalledWith('/api/v1/productos/p-1?canal=MARKETPLACE', requestId, expect.objectContaining({ allowProductNotFound: true, timeoutMs: F015_CATALOG_READ_TIMEOUT_MS, signal: expect.any(AbortSignal) }));
    expect((client.get as jest.Mock).mock.calls.filter(([path]) => path.startsWith('/api/v1/productos/p-')).length).toBe(MAX_RECOMMENDATIONS);
  });

  it('enriches a bounded ranked set concurrently without changing G6 order', async () => {
    const client = fakeClient([rec('p-1', 0, 1), rec('p-2', 0, 2), rec('p-3', 0, 3)]);
    const originalGet = client.get as jest.Mock;
    let active = 0;
    let maximumActive = 0;
    originalGet.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/v1/productos/p-')) {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await new Promise(resolve => setTimeout(resolve, 5));
        active -= 1;
      }
      if (path.startsWith('/api/v1/productos/por-slug/')) return source;
      if (path.startsWith('/api/v1/recomendaciones?')) return { recommendations: [rec('p-1', 0, 1), rec('p-2', 0, 2), rec('p-3', 0, 3)] };
      const id = decodeURIComponent(path.split('/')[4]?.split('?')[0] ?? '');
      return candidate(id);
    });

    const result = await realProductRecommendations('polo-real', env, fetch, undefined, () => client);
    expect(maximumActive).toBe(3);
    expect(result.data.map(card => card.productId)).toEqual(['p-1', 'p-2', 'p-3']);
  });

  it('omits cards that cannot be enriched and returns empty only for a valid empty G6 result', async () => {
    const client = fakeClient([rec('p-bad', 1, 1)], { 'p-bad': { ...candidate('p-bad'), images: [] } });
    await expect(realProductRecommendations('polo-real', env, fetch, undefined, () => client))
      .resolves.toEqual({ data: [], meta: { sourceProductId: 'p-source' } });
    const emptyClient = fakeClient([]);
    await expect(realProductRecommendations('polo-real', env, fetch, undefined, () => emptyClient))
      .resolves.toEqual({ data: [], meta: { sourceProductId: 'p-source' } });
  });

  it.each([
    ['malformed G6 payload', { recommendations: 'invalid' }],
    ['malformed candidate', { recommendations: [{ product_id: 'p-1' }] }],
  ])('propagates %s as a technical error', async (_label, payload) => {
    const client = fakeClient();
    (client.get as jest.Mock).mockImplementation(async (path: string) =>
      path.startsWith('/api/v1/productos/por-slug/') ? source : payload);
    await expect(realProductRecommendations('polo-real', env, fetch, undefined, () => client))
      .rejects.toBeInstanceOf(CatalogError);
  });

  it('propagates upstream failures instead of converting them to an empty list', async () => {
    const client = fakeClient();
    (client.get as jest.Mock).mockRejectedValue(new CatalogError('CATALOG_UNAVAILABLE', 503, 'PROVIDER_HTTP_403'));
    await expect(realProductRecommendations('polo-real', env, fetch, undefined, () => client))
      .rejects.toMatchObject({ status: 503 });
  });

  it('requires REAL mode and uses the dedicated recommendations scope', async () => {
    const fetcher = jest.fn();
    const noReal = { ...env, BFF_MODE: 'mock' };
    await expect(realProductRecommendations('polo-real', noReal, fetcher))
      .rejects.toMatchObject({ status: 503 });
    expect(fetcher).not.toHaveBeenCalled();
    expect(RECOMMENDATIONS_SCOPE).toBe('recomendaciones:leer');
    expect(F015_REQUIRED_SCOPES).toEqual(['catalogo:leer', 'recomendaciones:leer']);
    expect(F015_UPSTREAM_BUDGET_MS).toBe(15500);
  });

  it('fails closed before transport unless the operation gate and rc3 pin match', () => {
    const fetcher = jest.fn();
    const configured = {
      ...env,
      G7_TOKEN_URL: 'https://g7.example/api/v1/auth/token',
      PRODUCTOS_CLIENT_SECRET: 'synthetic-test-secret',
      PRODUCTOS_COMMERCE_CONTRACT_VERSION: '0.7.0-rc.3',
      PRODUCTOS_COMMERCE_CONTRACT_BLOB: 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a',
    };
    expect(() => createG6Client(configured, fetcher, {
      requestedScopes: F015_REQUIRED_SCOPES, contractVersion: '0.7.0-rc.3',
      contractSha: 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a',
      approvalKey: 'PRODUCTOS_RECOMMENDATIONS_INTEGRATION_APPROVED',
    })).toThrow();
    expect(() => createG6Client({ ...configured, PRODUCTOS_RECOMMENDATIONS_INTEGRATION_APPROVED: 'true' }, fetcher, {
      requestedScopes: F015_REQUIRED_SCOPES, contractVersion: '0.7.0-rc.3',
      contractSha: 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a',
      approvalKey: 'PRODUCTOS_RECOMMENDATIONS_INTEGRATION_APPROVED',
    })).not.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
