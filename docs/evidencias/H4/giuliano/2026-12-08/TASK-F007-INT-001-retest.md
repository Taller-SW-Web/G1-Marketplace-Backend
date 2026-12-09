# TASK-F007-INT-001 — retest REAL de búsqueda en staging y Preview

**Issue:** [Backend #49](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/49)
**Fecha:** 2026-12-08
**Ventana coordinada API/UI:** 18:55:49–18:57:53 UTC (13:55:49–13:57:53 America/Lima)
**Método:** lecturas `GET` únicamente. No se hicieron escrituras ni cambios de configuración.

## Cortes verificados

- **Backend staging (Render):** servicio `g1-marketplace-backend-staging`, ID `srv-dc92ocgjo6nc73ba61q0`, host `https://g1-marketplace-backend-staging.onrender.com`. El último deploy consultado estaba `live` con commit `b6c933eda90fbcaf9ddd5d61dad525d87d794751`; terminó el 2026-12-08 a las 17:38:17 UTC. No se inspeccionó el valor activo de `PRODUCTOS_TIMEOUT_MS`.
- **Frontend Preview (Vercel):** deployment `dpl_EiuXVkmoeFmmMw2sqRfPWAM6dquN`, rama `qa/c001-staging`, SHA `7c0738785031c0a5e998a24105c645c953bcb955`, URL [`/catalogo`](https://g1-marketplace-frontend-6ydyoq48b-andres-projects-3859b690.vercel.app/catalogo). El agente de FE #30 navegó directamente al Preview con Playwright MCP, usando la sesión de navegador existente; no inició sesión ni generó/usó una URL share u OIDC.

## Búsquedas en Backend staging

Las respuestas directas del BFF incluyeron `X-Catalog-Source: REAL` y `X-Request-Id`. Render confirmó los mismos request IDs en sus logs para `/api/v1/catalog/products`.

| Caso | Consulta | Resultado BFF | Request ID BFF | Log Render UTC |
| --- | --- | --- | --- | --- |
| Positivo | `q=G6 QA Marketplace Desempate`, `sort=NAME_ASC`, `page=0`, `pageSize=2` | `200 REAL`; 2 resultados (`g6-qa-marketplace-ord-002`, `g6-qa-marketplace-ord-001`), `totalElements=2`, `totalPages=1` | `79de744f-58d4-4cd1-ab7e-31db6df33ed3` | `18:55:53.790Z`, `889 ms`, hash `628f6a2c62e6d0b6772254d9125539a115f39ab4796a3f92cb8b0ab179ee3096` |
| Sin coincidencias | `q=giuliano-control-no-match-20261208`, `page=0`, `pageSize=2` | `200 REAL`; `data=[]`, `totalElements=0`, `totalPages=0` | `e0632e7c-cf9f-440e-93c8-3fe970203808` | `18:56:23.692Z`, `1889 ms`, hash `38288674dfeae5a316f496ee9b6fa48da48118dc14afdac6a9c33cc7c52012d9` |
| Límite inferior rechazado | `q=a` (1 carácter), `page=0`, `pageSize=2` | `400 INVALID_SEARCH_QUERY`; validación indica de 2 a 120 caracteres | `3676d628-22e1-46c3-90f5-12167b2babc1` | `18:56:42.174Z`, `2 ms`; rechazo local en G1 |
| Límite inferior aceptado | `q=xx` (2 caracteres), `page=0`, `pageSize=2` | `200 REAL`; cero coincidencias | `81e01d70-c17f-485c-a61a-5334829f7902` | `18:57:25.657Z`, `1760 ms`, hash `5dde896887f6754c9b15bfe3a441ae4806df2fde94001311e08bf110622e0bbe` |
| Límite superior aceptado | `q=x×120`, `page=0`, `pageSize=2` | `200 REAL`; cero coincidencias | `658c3b6c-a2c0-4cbf-a5b8-8964ceba5943` | `18:56:57.866Z`, `780 ms`, hash `13f05a0b594787f5ecd315edc96141bd3243203d1b7d4f0836f37308b276ba98` |
| Límite superior rechazado | `q=x×121`, `page=0`, `pageSize=2` | `400 INVALID_SEARCH_QUERY`; validación indica de 2 a 120 caracteres | `59fdd6ee-54a1-47af-aa2b-3802231003fc` | `18:57:10.713Z`, `4 ms`; rechazo local en G1 |

Los rechazos de 1 y 121 caracteres ocurrieron en la validación de G1 antes de cualquier respuesta de G6. Aunque esas respuestas conservan la marca de configuración `REAL`, no se cuentan como llamadas ni errores del proveedor.

## Vista de búsqueda en el Preview FE #30

| Caso | Estado observado | Request ID registrado por el proxy | Trazabilidad |
| --- | --- | --- | --- |
| Positivo, mismo `q` y `pageSize=2` | `200 REAL`; dos tarjetas y texto «Mostrando 1–2 de 2 productos» | `a644fd1a-99d6-4449-af69-62ab2ba3363d` | Render encontró ese ID a `18:57:07.969Z`, `200 REAL`, `1222 ms`, con el mismo query hash del positivo directo. `traceparent` de la respuesta FE: `00-0de2a0e757b94425a53282dae72ffc3a-a41aa639adcf477b-01` |
| Sin coincidencias, mismo `q` de control | `200 REAL`; estado vacío con el query conservado | `a01c3423-c196-4ec1-a0d4-253962eccf7d` | Render encontró ese ID a `18:57:53.368Z`, `200 REAL`, `403 ms`, con el mismo query hash del BFF directo. `traceparent` de la respuesta FE: `00-c75f9640d0464ae2b3fef4757404e9fc-56fc2cd5c441472a-01` |
| Validación FE: 1 y 121 caracteres | Mensaje de longitud; no se emitió una nueva solicitud `/api/catalog/products` | Sin request ID porque el FE no envió GET | Observación de la sesión de prueba de FE #30 |

La respuesta FE incluyó `traceparent`, pero esta prueba no verificó su propagación al proveedor. Los logs disponibles de Render muestran `requestId`, `queryHash`, status y duración; no exponen `traceparent`, `correlationId` o `providerRequestId` de G6 para estas lecturas. La respuesta BFF tampoco devolvió un ID de petición del proveedor. No se afirma correlación extremo a extremo con APIM/G6.

## Criterios y pendiente externo

- **Búsqueda positiva:** PASS en BFF staging y UI Preview con fuente REAL.
- **Búsqueda vacía:** PASS en BFF staging y UI Preview con fuente REAL.
- **Límites de longitud:** PASS en BFF: 2 y 120 aceptados; 1 y 121 rechazados. El FE también impidió solicitudes para 1 y 121.
- **503/timeout controlado del proveedor:** NO EJECUTADO. No se provocó un incidente espontáneo y no se cambia `PRODUCTOS_TIMEOUT_MS` en el staging compartido: el cliente G6 lo usa como timeout global para todas las lecturas del servicio (default del código: 5000 ms; validación: 100–30000 ms), no como failpoint por request. No hay en el controller/provider un mecanismo de fallo por query, header o request ID.
- **Correlación del proveedor y revisión independiente:** pendientes. La traza `traceparent` del FE y el `requestId`/`queryHash` del BFF no acreditan la correlación upstream de G6.

Para retomar el caso controlado, G6/OPS debe habilitar una falla o latencia reproducible y acotada a la petición de QA (o una instancia aislada), informar cómo correlacionarla desde G1 y facilitar la ventana. Debe conservarse el SHA/configuración del runtime y la traza upstream. La variable global de timeout no es una forma aislada de provocar el caso en el servicio compartido. Los harnesses locales con fetchers simulados que aparecen en la evidencia del 6/12 siguen siendo `MOCK`; no se cuentan como esta integración REAL.

**Estado:** #49 continúa abierta; este retest acredita positivo, vacío y límites en los cortes indicados, pero no satisface todavía error/timeout controlado, correlación G6 ni revisión de este nuevo corte.

## Retest REAL GET-only contra el corte Live actual · 08/12/2026

Como Render publicó un corte nuevo después de la ventana anterior, repetí positivo, vacío y límites en el despliegue Live actual; los resultados anteriores se conservan como evidencia histórica.

- **Backend staging:** servicio `g1-marketplace-backend-staging`, `srv-dc92ocgjo6nc73ba61q0`; deploy Live `dep-dcc8571srm7s73fecc7g`, SHA `4823b81feef1d515fe8f5c744ac42f4ec4a26385`, terminado a las `22:21:07.823Z` UTC. No se hicieron cambios de configuración.
- Render devuelve los nombres `CATALOG_SOURCE`, `CATALOG_INTEGRATION_APPROVED` y `PRODUCTOS_TIMEOUT_MS` entre las variables configuradas. La herramienta permite leer sus nombres, no valores; no se afirma el valor activo de ninguna.
- **Ventana de lecturas:** `23:30:27.145–23:30:31.817Z` (08/12, `18:30:27–18:30:31` America/Lima). Todas fueron `GET /api/v1/catalog/products`, `page=0&pageSize=2`; positivo añadió `sort=NAME_ASC`. No se hicieron escrituras.

| Caso | Consulta | BFF | Request ID | Confirmación Render |
| --- | --- | --- | --- | --- |
| Positivo | `G6 QA Marketplace Desempate` (27 caracteres) | `200 REAL`, 2 productos, total 2 / 1 página; 2284 ms cliente | `d307695e-f6e6-4c79-95b0-a5b632bcb6a9` | `23:30:29.295Z`, status 200, `durationMs=1866`, `queryHash=628f6a2c62e6d0b6772254d9125539a115f39ab4796a3f92cb8b0ab179ee3096` |
| Vacío | `giuliano-control-no-match-20261208` | `200 REAL`, `data=[]`, total 0 / 0 páginas; 634 ms cliente | `6e6eb6c1-5689-4416-80f4-082a09a28888` | `23:30:29.970Z`, status 200, `durationMs=413`, `queryHash=38288674dfeae5a316f496ee9b6fa48da48118dc14afdac6a9c33cc7c52012d9` |
| Mínimo rechazado | `a` (1 carácter) | `400 INVALID_SEARCH_QUERY`; 215 ms cliente | `249d2651-3210-45ad-92ed-004d63be6cbf` | `23:30:30.189Z`, status 400, `durationMs=1`; validación local |
| Mínimo aceptado | `xx` (2 caracteres) | `200 REAL`, 0 resultados; 695 ms cliente | `20e20b5f-6f1e-4e61-a37b-dbc02bcae3b6` | `23:30:30.882Z`, status 200, `durationMs=413`, `queryHash=5dde896887f6754c9b15bfe3a441ae4806df2fde94001311e08bf110622e0bbe` |
| Máximo aceptado | `x` × 120 | `200 REAL`, 0 resultados; 627 ms cliente | `dfd9490e-e77d-44ca-b9b8-e154bd0a3e63` | `23:30:31.509Z`, status 200, `durationMs=412`, `queryHash=13f05a0b594787f5ecd315edc96141bd3243203d1b7d4f0836f37308b276ba98` |
| Máximo rechazado | `x` × 121 | `400 INVALID_SEARCH_QUERY`; 216 ms cliente | `6842b56e-6d60-43c6-ab8c-b15952f31a41` | `23:30:31.728Z`, status 400, `durationMs=0`; validación local |

Los logs disponibles confirman el `requestId` de respuesta, `path`, modo `REAL`, estado, duración y `queryHash` para lecturas aceptadas; para 1 y 121 registran `catalog_error/INVALID_SEARCH_QUERY` antes del proveedor. El BFF no devolvió `traceparent` y estos logs no contienen `correlationId` ni `providerRequestId` de G6/APIM. Un filtro Render `type=request` + status 503/504 devolvió vacío, pero los registros observados de esta app están etiquetados `type=app`; la búsqueda de `type=app` por `CATALOG_TIMEOUT` falló con `503: failed to query loki: log retrieval is currently unavailable`. Por eso no infiero que no haya habido errores en la retención histórica. Durante esta ventana sí observé únicamente los seis resultados/validaciones descritos.

## Correlación Render del retest manual de FE #30 · 08/12/2026, 19:16–19:17 Lima

La prueba manual se ejecutó en el Preview de `develop`, SHA FE `408a93b310736171c69be9b7cbb3daeb5812b9b3`, URL [`/catalogo`](https://g1-marketplace-frontend-4i6vt7tw6-andres-projects-3859b690.vercel.app/catalogo). Las [capturas y el registro de FE #30](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/blob/85712a1fb1d2b966bfa13eee64916e8f6cdc806b/docs/evidencias/H4/giuliano/2026-12-08/TASK-F007-QA-001-preview-search-retest.md) están publicados en la rama de la PR #242.

- La primera búsqueda `adidas` fue bloqueada en Chrome DevTools para `GET /api/catalog/products?q=adidas`, estado `blocked:devtools`, 0 B. La UI mostró el estado de error y conservó la consulta. Como el bloqueo ocurrió en el navegador, esa solicitud no aparece en Render.
- Tras deshabilitar la regla y pulsar «Reintentar», FE recibió HTTP `200`, `X-Catalog-Source: REAL`, 18 resultados y `X-Request-Id: 7e03437b-e059-4a48-a614-8fcf9d991959`.
- En Render staging, consulta solo de lectura al servicio `srv-dc92ocgjo6nc73ba61q0` en `2026-12-09T00:15:30Z`–`00:18:30Z` encontró dos eventos para ese mismo ID:

| Evento Render | Ruta / estado | Duración | Hora UTC |
| --- | --- | --- | --- |
| `catalog_read` | `/api/v1/catalog/products`, `source=REAL`, `status=200`; `queryHash=08bb42a30ca57f3455e11ac74fd30eae1196b25a9e7d634bfc5704d542ab7d20` | `1741 ms` | `2026-12-09T00:16:35.396Z` |
| `http_access` | `GET /api/v1/catalog/products`, `status=200` | `1742 ms` | `2026-12-09T00:16:35.398Z` |

La coincidencia exacta confirma que el reintento de FE llegó al BFF de Render staging y terminó en `200 REAL`. Estos logs no incluyen `traceparent`, `correlationId` o `providerRequestId` de G6/APIM; la correlación demostrada termina en el BFF. La prueba local publicada en `f2e34d1` cubre por separado `503 → 503 CATALOG_UNAVAILABLE`, timeout local → `503 CATALOG_TIMEOUT` y recuperación `200` mediante upstream sintético. La regla de DevTools no provoca un 503 HTTP ni un timeout del proveedor.

**Pendiente para cerrar el DoD de integración #49:** no existe en el servicio staging compartido un failpoint acotado por request para búsqueda y `PRODUCTOS_TIMEOUT_MS` es global; no se modificó. No se observó un error/timeout controlado del proveedor en el corte Live `4823b81`, y no hay traza APIM/G6 que una el request ID del BFF con un ID upstream. Se necesita una respuesta de error/timeout de este corte controlada por petición (o una instancia aislada autorizada), su configuración efectiva y la traza/correlation ID de G6/APIM, además de revisión independiente. La validación manual confirma la recuperación FE y la llegada del reintento exitoso al BFF, pero no libera el gate upstream.

**Comprobaciones locales en el merge de `develop` con la rama F-007 (`51f96c7`):** `test/catalog-g6-contract.e2e-spec.ts` 16/16; repetición de `src/catalog/catalog-review.spec.ts` 17/17; TypeScript estricto focal del spec PASS; `git diff --check` PASS. Estas pruebas usan el upstream sintético local y no sustituyen la integración REAL.
