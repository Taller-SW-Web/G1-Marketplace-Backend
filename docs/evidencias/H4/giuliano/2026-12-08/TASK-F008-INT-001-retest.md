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
- Al corte inicial del 08/12, `g1-f007-qa-simulation-v2` solo admitía F007. Después se preparó una ruta aislada de F-008 y el 09/12 se desplegó manualmente en ese servicio de QA. El [informe del retest desplegado](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/qa/giuliano-f008-filters-simulation-20261209/docs/evidencias/H4/giuliano/2026-12-09/TASK-F008-QA-deployed-retest.md) documenta `503 CATALOG_UNAVAILABLE → 503 CATALOG_TIMEOUT → 200`, además de `400 INVALID_PRICE_RANGE` sin llamada upstream, con `SIMULADA; NO-G6` en respuestas y logs.
- La simulación desplegada usó el BFF real de QA contra un fixture loopback; no llamó a APIM/G6. Al terminar, Giuliano restauró el servicio aislado a F007, SHA `425253b914036c24f915c21ab281ec47b80d02e6`, deploy `dep-dcce82c9v7es73ch5je0` `live`. No se cambió el staging compartido, Production, el servicio oficial, ni las variables o la rama del servicio QA.
- El `X-Catalog-Source: REAL` de estas respuestas identifica el BFF real; no demuestra que el upstream fuera G6. La traza APIM/G6 sigue siendo un límite de evidencia externo. Se conserva esa separación en el informe, según la instrucción del proyecto de simular en recursos QA propios cuando los otros grupos no puedan participar.
- **Auditoría de la dependencia formal #49 — 2026-12-08:** #53 enumera #49 en su sección de dependencias y pide conservar esa relación, pero el cuerpo y la metadata de GitHub no especifican que #49 deba estar cerrada o fusionada antes de cerrar #53. El registro vigente de ejecución define el punto anterior como listo cuando solo queda revisión independiente. La [PR #560](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/560) está abierta, no es draft, `mergeable: true`, y su descripción dice que los checks obligatorios del HEAD `c364d59` pasaron y que queda revisión independiente; la consulta no encontró revisiones ni threads publicados. La consulta separada a estados/workflows tampoco devolvió filas en esta auditoría, así que no se revalidan esos checks aquí. Su base `5d3406c` quedó dos commits detrás de `develop` `f7e508f`; esos dos commits tocan OpenAPI y pedidos, no los archivos de catálogo. Los comentarios de #53 del 27/11 que la describían bloqueada por #49 son históricos y anteriores a esta PR de evidencia y al criterio de secuenciación vigente. Bajo ese criterio, el estado abierto de #49 por sí solo no impide continuar #53 ni exige merge; se conserva #49 como dependencia y revisión pendiente.
- La revisión independiente de la evidencia de #53 también sigue pendiente.

Por tanto, la evidencia de filtros REAL por el BFF y la simulación desplegada F-008 quedaron reunidas y se presentan para revisión independiente bajo el alcance QA acordado. **#53 está lista para revisión; permanece abierta hasta que el revisor la evalúe.** La traza APIM/G6 no se afirma ni se sustituye por esta simulación; si el revisor la mantiene como requisito de cierre, será un gate externo. #49 conserva su revisión independiente como gate; su estado `open` y la falta de merge no bloquean por sí solos continuar #53 bajo la regla de secuenciación vigente. No se atribuyen a G6 los IDs del BFF.

## Addendum · retest desplegado F-008 y restauración de QA · 2026-12-09

El retest autorizado se ejecutó en el servicio Render QA Free aislado `g1-f007-qa-simulation-v2` (`srv-dccbrn942hec73cs1a6g`). Se desplegó manualmente el SHA `77f03443f5f688805f068306160c5e51cc1c1024` (`dep-dccdn45bedkc73dr832g`) con auto-deploy apagado y sin cambiar variables. El BFF respondió la secuencia `503 CATALOG_UNAVAILABLE → 503 CATALOG_TIMEOUT → 200` sobre el fixture loopback. Un rango `minPrice=20&maxPrice=10` devolvió `400 INVALID_PRICE_RANGE` sin llamada al fixture. Render correlacionó las respuestas y los eventos del BFF/fixture por request ID. Todos los casos llevan el marcador `SIMULADA; NO-G6`; el informe vinculado arriba incluye IDs, horas, correlación y consumo de cuotas.

Giuliano restauró el mismo servicio al SHA F007 `425253b914036c24f915c21ab281ec47b80d02e6`; el deployment `dep-dcce82c9v7es73ch5je0` quedó `live`. No se afectaron los despliegues oficiales, el staging compartido ni Production. La evidencia QA ya está publicada; no se incluye token bearer ni ID de corrida.
