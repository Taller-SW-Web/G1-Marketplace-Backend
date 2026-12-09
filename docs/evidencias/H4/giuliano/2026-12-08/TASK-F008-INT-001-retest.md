# TASK-F008-INT-001 — retest de filtros en staging y simulación local

**Issue:** [Backend #53](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/53)
**Corte de código consultado:** `develop` `f7e508f8300acacd5c11d52aae5b4123b8facea6`
**Ventana REAL de staging:** 2026-12-09 03:40:15–03:40:20 UTC / 2026-12-08 22:40:15–22:40:20 America/Lima.

## Retest REAL por el BFF de staging

Antes de enviar las lecturas se confirmó que `g1-marketplace-backend-staging` era el servicio Render de staging y que su deployment Live era `dep-dcca9m3tqb8s73dvlns0`, SHA `f7e508f`. No se cambió el servicio, su configuración ni el deployment. Se enviaron cuatro `GET` al endpoint `/api/v1/catalog/products`, sin cookies ni credenciales, con `X-Request-Id` UUID. Las respuestas indicaron `X-Catalog-Source: REAL`, `Cache-Control: no-store` y devolvieron el mismo request ID.

G6 había confirmado que el dataset contiene `ord-001` (`93f7f500-077d-432e-be98-31cb9ee0d66d`) a S/ 39.90 y `ord-002` (`8ad24563-c9da-4305-b650-1dd47a14fffb`) a S/ 49.90. El BFF no expone precio en la tarjeta, así que la verificación compara los IDs con esos precios y los límites de consulta confirmados por G6.

| Caso | HTTP y resultado observado | Request ID del BFF |
| --- | --- | --- |
| S/ 0–100, página 0/tamaño 2 | `200 REAL`, total 2; incluyó `ord-002` y `ord-001` | `f8ff6421-4b2d-4716-9cab-e6390f84032b` |
| S/ 0–60, página 0/tamaño 2 | `200 REAL`, total 2; incluyó `ord-002` y `ord-001` | `9794643e-09ee-4987-9015-5f00125701d2` |
| S/ 0–45, página 0/tamaño 2 | `200 REAL`, total 1; incluyó solo `ord-001` | `adb86fea-0b92-41e0-aa73-41e16770e8c6` |
| Rango invertido S/ 20–10 | `400 INVALID_PRICE_RANGE` | `4b500d65-e013-4406-8d8b-9bc1f88b27a9` |

Los logs Render consultados en `03:39:50–03:41:00Z` correlacionan cada request ID positivo con eventos `catalog_read` y `http_access` en `/api/v1/catalog/products`, con status `200`. Para el rango invertido registran `catalog_error` (`INVALID_PRICE_RANGE`, status `400`) y `http_access` (`400`), sin evento `catalog_read`; el rechazo ocurre antes de consultar el proveedor. La consulta de logs no produjo una traza o correlation ID de APIM/G6, por lo que los IDs de la tabla identifican el tramo de entrada al BFF y no se atribuyen a G6.

Este retest añade resultados del corte actual a la evidencia anterior: el [rango S/ 40–50 del 27/11](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/53#issuecomment-7226498948) dio `200 REAL` por el BFF tras cambiar a APIM, con `ord-002` incluido y `ord-001` excluido, en el SHA `bcac2f6`; los [rangos 0–100, 0–60 y 0–45 observados por FE→BFF](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/d76bfb4218b78fa92e46b1f2e4b2b283c3cbca28/docs/evidencias/H4/giuliano/2026-12-06/TASK-F008-INT-001-apim-retest.md) corresponden a otra ventana y no informaban SHA del backend ni traza APIM.

## Revisión de código y simulación local

En el corte `f7e508f`, [`query.ts`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/f7e508f8300acacd5c11d52aae5b4123b8facea6/src/catalog/query.ts) rechaza rangos inválidos antes de la búsqueda. [`CatalogService.search`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/f7e508f8300acacd5c11d52aae5b4123b8facea6/src/catalog/catalog.service.ts) valida los parámetros y entrega la consulta al proveedor. [`provider.ts`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/f7e508f8300acacd5c11d52aae5b4123b8facea6/src/catalog/provider.ts) traduce los filtros a `precioMin`, `precioMax`, `categoriaId` y `marcaId` para G6; convierte la página pública base cero a la página G6 base uno, conserva `tamanio` y verifica la forma/totales devueltos. El timeout del fetch se mapea a `CATALOG_TIMEOUT`/503 con diagnóstico `PROVIDER_TIMEOUT`.

Se ejecutó una comprobación **SIMULADA local** con `CatalogService` y `createRealProvider`, reemplazando `fetch` por un doble que lanza `TimeoutError`; no se abrió conexión externa:

| Caso local | Resultado observado | Llamadas al fetcher simulado |
| --- | --- | ---: |
| `minPrice=20&maxPrice=10` | `400 INVALID_PRICE_RANGE` | 0 |
| `minPrice=0&maxPrice=100`, doble con `TimeoutError` | `503 CATALOG_TIMEOUT`, diagnóstico `PROVIDER_TIMEOUT` | 1 |

La simulación comprueba la validación y el mapeo de error en el código local. No equivale a un timeout integrado de G6 ni valida el contrato de error aguas arriba.

## Comprobaciones locales

En el worktree aislado basado en `f7e508f`:

- `npm ci`: completó en el worktree; `package-lock.json` no cambió entre su base inicial `4823b81` y `f7e508f`.
- `npm run build`: PASS.
- `npm run typecheck`: PASS.
- `npm run test:catalog:h4:checks`: PASS, 1/1.
- `npm run test:catalog:h4:config`: PASS, 1/1.
- `npm run test:catalog:h4:timings`: PASS, 1/1.
- `npm run test:unit -- --runTestsByPath src/catalog/catalog-h4.spec.ts src/catalog/catalog.spec.ts src/catalog/issue52.spec.ts src/catalog/issue54.spec.ts`: no ejecutó suites; Jest falló al cargar el addon nativo `@swc/core`. Después de una instalación limpia, el addon siguió rechazando los directorios de caché disponibles en este entorno (`ERR_SWC_NATIVE_CACHE`, ancestros considerados escribibles por otro usuario sin protección sticky confiable). No se cuentan esas suites como PASS.

## Límites y gates pendientes

- El [harness público de H4](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/f7e508f8300acacd5c11d52aae5b4123b8facea6/scripts/catalog-h4/check.mjs) puede esperar `400` para negativos de validación de filtros; ante `503`/`504` o una excepción de red los clasifica `BLOCKED`. No tiene un modo para afirmar que un timeout simulado fue un pase integrado.
- El servicio aislado `g1-f007-qa-simulation-v2` solo admite el escenario F007 de búsqueda por texto con parámetros estrictos; su handler rechaza filtros de precio/categoría/marca. No se usó para #53. El entorno F007 no se modificó.
- No se inyectó un error ni timeout en G6/APIM ni se modificó staging. Falta evidencia de timeout integrado o una simulación desplegada específica de F-008 que se identifique como `SIMULADA` y demuestre su capa.
- La dependencia formal Backend #49 continúa abierta. Su PR #560 está abierta para revisión (`draft: false`), pero eso no cambia el estado del issue dependiente. También falta que Sebastián revise esta evidencia y resuelva los gates restantes.

Por tanto, estos resultados amplían la evidencia de los criterios cubiertos y dejan visible el error de validación y la simulación local. **No declaran #53 cerrada ni READY**, no atribuyen a G6 los IDs de BFF y no sustituyen la dependencia formal #49, la traza APIM/G6 ni el timeout requerido.
