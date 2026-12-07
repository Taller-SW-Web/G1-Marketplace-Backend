# TASK-F008-INT-001 — retest APIM de filtros y precios

**Issue:** [Backend #53](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/53)
**Inicio:** `2026-12-06T19:17:06.038Z`
**Destino:** BFF público `https://g1-marketplace-backend.onrender.com`
**Casos:** `q=G6 QA Marketplace Desempate`, filtros S/ 0–100, 0–60 y 0–45; página 0, tamaño 2.

## Identidad del corte consultada

La metadata de Render indicó que el servicio `g1-marketplace-backend` (`srv-db05v0navr4c73e9mnug`) tenía `dep-dcaq7ulg1s2s73c1d840` como deploy `live`, con commit `d89622c6d6ba11e80afa6f40e32868f91003b6f0`; el deploy finalizó a las `2026-12-06T18:06:48.461111Z`. GitHub compara el SHA previo del corte APIM, `bcac2f6b279954c43bfa067a773c6629c6bbc502`, como ancestro de `d89622c` (`ahead_by=320`, `behind_by=0`). `src/catalog/provider.ts` en `d89622c` mantiene el proveedor REAL que usa `createG6Auth`.

Esta comprobación identifica el commit/deploy en la metadata de Render y la relación de código. No prueba el valor efectivo de `PRODUCTOS_BASE_URL`, la configuración/runtime del proveedor ni que una petición haya alcanzado APIM.

## Resultado de una sola tanda

El comando ejecutó cinco `GET` en paralelo, sin cookies ni credenciales, cada uno con un `X-Request-Id` generado localmente: tres rangos de precio para #53 y dos páginas para #61. Los cinco fallaron en resolución DNS local (`TypeError`, causa `EAI_AGAIN`) antes de recibir una respuesta HTTP. La tabla siguiente detalla los tres casos de #53; los dos de #61 están desglosados en el [artefacto de paginación](TASK-F010-INT-001-apim-retest.md):

| Caso | ID generado para el header saliente | Duración | Resultado |
| --- | --- | ---: | --- |
| S/ 0–100 | `b4c0e9ee-65a9-4726-846c-1fb25a1762bf` | 109 ms | `NETWORK_OR_TIMEOUT`, `EAI_AGAIN` |
| S/ 0–60 | `0a070bc4-f3ee-4588-a3d0-ca46db90c409` | 26 ms | `NETWORK_OR_TIMEOUT`, `EAI_AGAIN` |
| S/ 0–45 | `4e349069-998e-4b8e-a2d5-9aaf1e3dc540` | 24 ms | `NETWORK_OR_TIMEOUT`, `EAI_AGAIN` |

Esos UUID son **solo IDs generados localmente para el header que se intentó enviar**; ninguno fue devuelto por el BFF y no hay `X-Request-Id` del BFF ni correlación de APIM. No hubo status, headers, cuerpo o productos observables. El código de salida del proceso fue `0` porque el harness imprime cada resultado y no convierte un bloqueo de red en error de proceso; no es un pase.

No se interpreta `EAI_AGAIN` como fallo del servicio. No se reintentó esta tanda.

## Comando ejecutado

```bash
node --input-type=module <<'NODE'
import { randomUUID } from 'node:crypto';
const base = 'https://g1-marketplace-backend.onrender.com/api/v1/catalog/products';
const q = 'G6 QA Marketplace Desempate';
const cases = [
  { issue: 53, id: 'price-0-100', params: { q, minPrice: '0', maxPrice: '100', page: '0', pageSize: '2' }, expectedIds: ['93f7f500-077d-432e-be98-31cb9ee0d66d', '8ad24563-c9da-4305-b650-1dd47a14fffb'] },
  { issue: 53, id: 'price-0-60', params: { q, minPrice: '0', maxPrice: '60', page: '0', pageSize: '2' }, expectedIds: ['93f7f500-077d-432e-be98-31cb9ee0d66d', '8ad24563-c9da-4305-b650-1dd47a14fffb'] },
  { issue: 53, id: 'price-0-45', params: { q, minPrice: '0', maxPrice: '45', page: '0', pageSize: '2' }, expectedIds: ['93f7f500-077d-432e-be98-31cb9ee0d66d'] },
  { issue: 61, id: 'page-0', params: { q, page: '0', pageSize: '1' }, expectedIds: ['8ad24563-c9da-4305-b650-1dd47a14fffb'] },
  { issue: 61, id: 'page-1', params: { q, page: '1', pageSize: '1' }, expectedIds: ['93f7f500-077d-432e-be98-31cb9ee0d66d'] },
];
const startedAt = new Date().toISOString();
const results = await Promise.all(cases.map(async test => {
  const requestId = randomUUID();
  const url = new URL(base);
  url.search = new URLSearchParams(test.params);
  const began = Date.now();
  try {
    const response = await fetch(url, {
      method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit',
      headers: { Accept: 'application/json', 'X-Request-Id': requestId },
      signal: AbortSignal.timeout(15000),
    });
    let body = null;
    try { body = await response.json(); } catch {}
    const data = Array.isArray(body?.data) ? body.data.map(item => ({ productId: item.productId, slug: item.slug })) : null;
    const actualIds = Array.isArray(data) ? data.map(item => item.productId) : null;
    return {
      issue: test.issue, case: test.id, requestId, httpStatus: response.status,
      source: response.headers.get('x-catalog-source'), cacheControl: response.headers.get('cache-control'),
      echoedRequestId: response.headers.get('x-request-id'), durationMs: Date.now() - began,
      response: body ? { sort: body.sort, page: body.page, data } : null,
      expectedIds: test.expectedIds,
      idsMatch: Array.isArray(actualIds) && actualIds.length === test.expectedIds.length && test.expectedIds.every(id => actualIds.includes(id)),
    };
  } catch (error) {
    return { issue: test.issue, case: test.id, requestId, durationMs: Date.now() - began,
      outcome: 'NETWORK_OR_TIMEOUT', errorName: error?.name, causeCode: error?.cause?.code };
  }
}));
console.log(JSON.stringify({ startedAt, targetOrigin: 'https://g1-marketplace-backend.onrender.com', results }, null, 2));
NODE
```

## Pendiente exacto

Sebastian aceptó de forma acotada el rango APIM S/ 40–50 (`ord-002` incluido y `ord-001` excluido). Este intento no aporta resultados actuales para los rangos 0–100, 0–60 o 0–45. Faltan las tres respuestas REAL de esos rangos en el BFF publicado, el resultado esperado por caso, los IDs efectivamente devueltos por el BFF y la revisión independiente de la cobertura restante. La dependencia formal #49 y sus otros gates siguen pendientes; el PO permite evaluar #53 separadamente de #45, sin declarar aceptación con esa decisión.
