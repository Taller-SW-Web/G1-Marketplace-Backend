import { createRealProvider, CONTRACT_SHA, CONTRACT_VERSION } from './provider';
import { CatalogService } from './catalog.service';
import { parseQuery } from './query';
import type { CatalogEnvironment } from './types';
const env: CatalogEnvironment = { CATALOG_SOURCE: 'real', NODE_ENV: 'test', CATALOG_INTEGRATION_APPROVED: 'true', PRODUCTOS_BASE_URL: 'https://provider.example', PRODUCTOS_SERVICE_TOKEN: 'synthetic-contract-fixture', PRODUCTOS_CONTRACT_VERSION: CONTRACT_VERSION, PRODUCTOS_CONTRACT_SHA: CONTRACT_SHA };
const parse = (query: string) => parseQuery(new URLSearchParams(query));
test.each([
  ['sort=__proto__', 'INVALID_SORT'],
  ['sort=PRICE_ASC', 'INVALID_SORT'],
  ['sort=NOMBRE_ASC', 'INVALID_SORT'],
  ['sort=NAME_ASC%3BDROP%20TABLE%20products', 'INVALID_SORT'],
  ['sort=NAME_ASC%27%20OR%201%3D1--', 'INVALID_SORT'],
  ['sort=NAME_ASC%26estado%3DINACTIVO', 'INVALID_SORT'],
  ['sort=NAME_ASC&sort=NAME_DESC', 'INVALID_PARAMETERS'],
] as const)('unpublished/injected ordering %s is rejected before provider fetch', (query, code) => {
  const fetcher = jest.fn(async () => Response.json({ items: [], pagina: 1, tamanio: 24, total: 0 }));
  const catalog = new CatalogService(createRealProvider(env, fetcher));

  expect(() => catalog.search(new URLSearchParams(query), 'synthetic-f009-security')).toThrow(
    expect.objectContaining({ code }),
  );
  expect(fetcher).not.toHaveBeenCalled();
});
test('ordered upstream failures never become locally sorted partial success', async () => {
  const provider = createRealProvider(env, async () => new Response('{}', { status: 429 }));
  await expect(provider.search(parse('q=polo&sort=NAME_ASC'))).rejects.toMatchObject({ code: 'CATALOG_UNAVAILABLE', status: 503 });
});
