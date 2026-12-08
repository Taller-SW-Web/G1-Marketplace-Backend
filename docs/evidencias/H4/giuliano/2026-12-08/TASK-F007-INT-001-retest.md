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
