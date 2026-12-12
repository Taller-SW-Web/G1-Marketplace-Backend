import { createMockProvider } from './fixtures';
import { parseQuery } from './query';

test('F010 fixture keeps first/last/out-of-range page metadata and unique products across pages', async () => {
  const provider = createMockProvider();
  const query = parseQuery(new URLSearchParams(
    'q=running&brandIds=mock-brand&minPrice=0&maxPrice=320&sort=NAME_DESC&pageSize=4',
  ));
  const pages = [];
  for (const page of [0, 1, 2, 3]) pages.push(await provider.search({ ...query, page }));

  expect(pages.map(({ page }) => page)).toEqual([
    { number: 0, size: 4, totalElements: 16, totalPages: 4 },
    { number: 1, size: 4, totalElements: 16, totalPages: 4 },
    { number: 2, size: 4, totalElements: 16, totalPages: 4 },
    { number: 3, size: 4, totalElements: 16, totalPages: 4 },
  ]);
  expect(pages[0].data).toHaveLength(4);
  expect(pages[3].data).toHaveLength(4);

  const ids = pages.flatMap(({ data }) => data.map(({ productId }) => productId));
  expect(ids).toHaveLength(16);
  expect(new Set(ids).size).toBe(16);

  const outside = await provider.search({ ...query, page: 5 });
  expect(outside.data).toEqual([]);
  expect(outside.page).toEqual({ number: 5, size: 4, totalElements: 16, totalPages: 4 });
});
