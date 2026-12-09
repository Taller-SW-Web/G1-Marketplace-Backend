# TASK-F009-INT-001 — desempate y continuidad en Render staging

**Issue:** [Backend #57](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/57)
**Ventana Lima:** 08/12/2026, 22:47:40–22:47:45
**Ventana UTC:** 09/12/2026, 03:47:40–03:47:45
**Rama de trabajo:** `integration/giuliano-f009-order-paging-20261208`, creada desde `develop` `f7e508f8300acacd5c11d52aae5b4123b8facea6`.

**Sincronización posterior (09/12/2026):** esta rama incorpora el `develop` vigente `816141eba2fcb1a8be8ae2f9cd0ab487128f1e59` mediante merge `132a3a728a719d5751024f6e72be24c80787a8d6`. La corrida REAL registrada abajo corresponde al deploy `f7e508f`; no se repitió ni se alteró staging al sincronizar la rama.

## Corte y alcance

La lectura se hizo contra el recurso Render `g1-marketplace-backend-staging` (`srv-dc92ocgjo6nc73ba61q0`), URL `https://g1-marketplace-backend-staging.onrender.com`. En la consulta posterior a la corrida, Render seguía mostrando Live el deploy `dep-dcca9m3tqb8s73dvlns0`, SHA Backend `f7e508f8300acacd5c11d52aae5b4123b8facea6`, rama `develop`. No se consultó Production ni se cambió configuración, datos, despliegue o alias.

El runner [`retest-f009-tiebreak.mjs`](../../../../../scripts/catalog-h4/retest-f009-tiebreak.mjs) hizo seis GET secuenciales, sin cookie ni `Authorization`, al BFF publicado. Se revisó en el código del SHA `f7e508f` que `page` es cero-basada, `page + 1` se envía como `pagina`, `pageSize` como `tamanio` y los órdenes como `NOMBRE_ASC` / `NOMBRE_DESC`. El pin del contrato configurado por el código G1 es `0.6.0-rc.1` (`f64bfe9a097b2a0f74c2600988305443d92f640e`); esto identifica el contrato esperado por G1, **no la versión runtime de G6**.

Comando reproducible:

```sh
node scripts/catalog-h4/retest-f009-tiebreak.mjs \
  --base-url https://g1-marketplace-backend-staging.onrender.com \
  --output docs/evidencias/H4/giuliano/2026-12-08/TASK-F009-INT-001-g6-tiebreak-staging.json
```

## Resultado REAL — página completa y páginas consecutivas

La consulta fue `q=G6 QA Marketplace Desempate`. Las seis respuestas dieron HTTP 200, `X-Catalog-Source: REAL`, `Cache-Control: no-store`, `X-Request-Id` ecoado, `totalElements=2` y los metadatos de página esperados. En todas, los dos productos devolvieron exactamente el mismo nombre: `G6 QA Marketplace Desempate`.

| Orden | `pageSize` / página | Productos en la respuesta, en orden | Request ID BFF | Log Render UTC / duración servidor |
| --- | --- | --- | --- | --- |
| `NAME_ASC` | 1 / 0 | `ord-002` · `8ad24563-c9da-4305-b650-1dd47a14fffb` | `eba16745-3fc8-4272-97d5-6cd2ecf06294` | `03:47:40.850Z` · 2158 ms |
| `NAME_ASC` | 1 / 1 | `ord-001` · `93f7f500-077d-432e-be98-31cb9ee0d66d` | `d3f79fc7-36d9-41ca-ab65-e502c389872a` | `03:47:41.975Z` · 523 ms |
| `NAME_ASC` | 2 / 0 | `ord-002` · `8ad24563-c9da-4305-b650-1dd47a14fffb`; `ord-001` · `93f7f500-077d-432e-be98-31cb9ee0d66d` | `d2cd1b7c-0619-4d11-ab42-6a33cdec4933` | `03:47:42.757Z` · 561 ms |
| `NAME_DESC` | 1 / 0 | `ord-002` · `8ad24563-c9da-4305-b650-1dd47a14fffb` | `7c2cdf5e-f77f-4061-8143-712d60014705` | `03:47:43.491Z` · 525 ms |
| `NAME_DESC` | 1 / 1 | `ord-001` · `93f7f500-077d-432e-be98-31cb9ee0d66d` | `69794539-4832-4129-a06d-f5d975ded2a7` | `03:47:44.228Z` · 525 ms |
| `NAME_DESC` | 2 / 0 | `ord-002` · `8ad24563-c9da-4305-b650-1dd47a14fffb`; `ord-001` · `93f7f500-077d-432e-be98-31cb9ee0d66d` | `ae38371f-58c9-4680-8d5e-68d6db09554f` | `03:47:44.973Z` · 525 ms |

**Qué acredita esta muestra:** con `pageSize=2`, una sola respuesta contiene los dos homónimos en orden ascendente de `productId` (`8ad…` antes de `93f…`) para ambos valores de `sort`. Con `pageSize=1`, las páginas 0/1 repiten esa secuencia sin duplicados para ambos órdenes. Es una observación REAL del corte y universo consultados, no una garantía global para otros nombres/datos ni para escrituras concurrentes.

El artefacto JSON íntegro conserva request/response, tiempos cliente, metadatos y validaciones: [`TASK-F009-INT-001-g6-tiebreak-staging.json`](TASK-F009-INT-001-g6-tiebreak-staging.json). El `queryHash` de los seis registros Render fue `628f6a2c62e6d0b6772254d9125539a115f39ab4796a3f92cb8b0ab179ee3096`.

## Simulación local separada — error y timeout de una consulta ordenada

Se ampliaron dos casos del e2e [`test/catalog-g6-contract.e2e-spec.ts`](../../../../../test/catalog-g6-contract.e2e-spec.ts), que levanta el `CatalogModule` real frente a un servidor HTTP sintético en `127.0.0.1`:

| Caso SIMULADO | Request ID de prueba | Comportamiento esperado y comprobado |
| --- | --- | --- |
| `sort=NAME_ASC`, fixture upstream responde HTTP 503 | `a0f00900-0000-4000-8000-000000000503` | El fixture recibió `pagina=1`, `tamanio=1`, `orden=NOMBRE_ASC`; la respuesta BFF fue `503 CATALOG_UNAVAILABLE`, sin datos. `X-Request-Id` y `X-Correlation-Id` del fixture coincidieron. |
| `sort=NAME_ASC`, fixture retiene HTTP 200 por 1200 ms; timeout local configurado a 500 ms | `a0f00900-0000-4000-8000-000000000504` | El fixture recibió el mismo orden/página; el BFF devolvió `503 CATALOG_TIMEOUT`, sin datos. `X-Request-Id` y `X-Correlation-Id` coincidieron. |

**Resultado:** `catalog-g6-contract.e2e-spec.ts` pasó **17/17** con los dos casos nuevos. Son fallos sintéticos locales; no llaman G6/APIM ni prueban errores/timeout REAL del proveedor. En este entorno, el Jest normal siguió fallando al cargar el binding nativo de `@swc/core` aun después de `npm ci`. La misma suite se ejecutó con un transformador temporal TypeScript en `/tmp` y permiso de loopback; no se cambió la configuración de Jest del repositorio ni se descargaron dependencias fuera del lockfile.

El helper QA aislado `sort` también está publicado por separado en la rama [`qa/giuliano-f009-sort-simulation-20261209`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/tree/qa/giuliano-f009-sort-simulation-20261209), commit [`c4f631b`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/c4f631bb5a99bc30db92e35a3a36a4eaee043f88). Su [nota de helper](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/c4f631bb5a99bc30db92e35a3a36a4eaee043f88/docs/evidencias/H4/giuliano/2026-12-09/TASK-F009-INT-001-qa-simulation-helper.md) y su prueba identifican explícitamente `SIMULADA; NO-G6`. Esa rama no forma parte de esta PR de integración; el helper no se desplegó ni se llamó al servicio Render QA.

## Evidencia relacionada y límites externos

- El retest REAL posterior al cambio a APIM del 27/11, con cuatro lecturas `NAME_ASC/NAME_DESC × page=0/1`, está en [commit `e386f35`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/e386f35ff7b4479fde303b57139463a50ea1f69b). Sebastián dio conformidad al orden/continuidad de esos dos homónimos en el comentario de #57 del 27/11; su conformidad está acotada a aquel corte/conjunto.
- El retest FE→BFF del 07/12 (`dpl_9dievsioRncHS6Z8BKp2yF434nJi`, Frontend SHA `4ebc1aedee88f4c4ce0633ebd207d296db61efe1`) contiene cuatro respuestas 200/REAL para las páginas 0/1. Su evidencia está en [commit `e352339`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/e352339) y también termina en el BFF; no es traza de G6.
- Los logs Render de esta corrida confirman request ID BFF, ruta, `source=REAL`, status, duración y el mismo `queryHash`. **No muestran** `providerRequestId`, `correlationId` de G6/APIM ni una versión/universo de datos del proveedor. El request ID de la tabla es del BFF, no una correlación upstream.
- G1 fija localmente contrato `0.6.0-rc.1` / SHA `f64bfe9…`; el deploy se observó Live en Backend SHA `f7e508f…`. No se leyó el valor runtime de `PRODUCTOS_CONTRACT_VERSION` ni se puede inferir una versión de G6 desde el pin del consumidor. El merge de [Backend #273](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/273) aparece en `develop`; Render expone nombres de variables, no valores. Las lecturas externas exitosas no distinguen por sí solas si G1→G6 usó public-read-only o un mecanismo autenticado.
- La revisión humana independiente de Sebastián corresponde al retest APIM del 27/11 y acepta orden/continuidad para ese corte de dos homónimos; no es aprobación del corte staging del 08/12. No se ejecutó un negativo/timeout contra G6 ni hay traza upstream en los logs de esta corrida. El helper `sort` aislado queda enlazado arriba y sigue siendo SIMULADO.
- BE #49 continúa `open`; su PR #560 está abierta, no Draft, sin merge y GitHub reporta `mergeable:false`. Esto no impidió completar estas lecturas o simulaciones propias. La dependencia formal y su aceptación siguen pendientes para el cierre de #57 según el flujo registrado.

**Estado de #57:** se mantiene abierta y sin cambios de estado/labels/comentarios. Los criterios observados de orden/empate/paginación están PASS para este universo de dos productos y corte; error/timeout tiene evidencia local y helper QA separados, ambos SIMULADOS. Quedan la correlación/versionado/universo upstream y revisión de aceptación del corte. No se atribuye garantía global ni aceptación al autor.
