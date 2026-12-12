# TASK-F010-INT-001 — contraste de paginación y límites por entorno

**Evidencia:** 08/12/2026. **Actualización de rama y validación local:** 09/12/2026. **Issue:** [Backend #61](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/61), permanece abierta. No se editaron su estado, labels, dependencias ni DoD.

## Resultado

El universo acotado de dos productos está documentado como confirmado por G6; esta tanda añade lecturas del BFF Render staging y de la ruta API del Preview FE→BFF. Las respuestas observadas son REAL y se separan de los fixtures locales de este corte. Render confirmó el deploy actual `f7e508f`; el Preview FE QA está en `qa/c001-staging` y su `MARKETPLACE_API_URL` apunta al host de staging. Las capturas manuales de Giuliano muestran el estado vacío fuera de rango con CTA y, después, la primera página con la búsqueda intacta. El `X-Request-Id` reportado para el retest no se puede asociar visualmente a una captura/solicitud específica ni a una respuesta. Ninguna evidencia incluye correlación APIM/G6.

## Evidencia REAL reutilizada

| Entorno y referencia | Resultado para la consulta `G6 QA Marketplace Desempate` | Límite conservado |
| --- | --- | --- |
| Universo QA documentado por G6, en [el retest F-009](../2026-11-27/TASK-F009-INT-001.md) | G6 identificó dos productos: `ord-001` (`93f7f500-077d-432e-be98-31cb9ee0d66d`, S/ 39.90) y `ord-002` (`8ad24563-c9da-4305-b650-1dd47a14fffb`, S/ 49.90). El conteo esperado de ese conjunto de QA es 2. | Es un conjunto de QA acotado, no el catálogo completo ni una garantía de snapshot entre solicitudes. Esta referencia lo identifica como G6-confirmado; no se contactó G6 directamente en este corte. |
| BFF publicado, 27/11, [reporte API #61](../2026-11-27/TASK-F010-INT-001-API.md) | Sin `sort`, tamaño 1: page 0 y page 1 informaron `totalElements=2`, `totalPages=2`, cada una devolvió un producto, IDs distintos, `sort=null`, HTTP 200 y `X-Catalog-Source: REAL`. | No expuso versión de proveedor ni correlation ID de G6/APIM; no demuestra que ambas lecturas compartieran snapshot. |
| Render staging, deploy `dep-dcb38nojo6nc73d8of7g`, SHA `dff3886a317341601f8e7a38088b9edf68891dd3`, 06/12, [retest F-006–F-010](../../../H5/giuliano/2026-12-06/TASK-F006-F010-STAGING-RETEST-2026-12-06.md) | Page 0 `ord-002` (`ab950f3e-3f14-41f7-9e1f-2bd733ddfd9b`), page 1 `ord-001` (`1e6c7c3d-9edf-4211-8eef-7340e6d6ae`); ambas 200/REAL, total 2/páginas 2. Page 2 fue 200/REAL con `data=[]`, total 2/páginas 2 (`21258206-821a-4d5a-9e20-e4f77d188c22`). | Render correlacionó los IDs con logs del BFF; la respuesta no aportó correlation ID de G6/APIM. El deploy/SHA está registrado en la evidencia fuente; se retesteó también el staging actual en `f7e508f`. |
| Proxy FE→BFF, observación histórica 07/12, [reporte API #61](../2026-12-06/TASK-F010-INT-001-apim-retest.md) | Ese reporte registra pages 0/1 y page 2 vacía, 200/REAL, total 2/páginas 2. | La metadata Vercel consultada ahora resuelve el deployment citado `dpl_9dievsioRncHS6Z8BKp2yF434nJi` a rama `main`, target `production`, SHA FE `4ebc1aedee88f4c4ce0633ebd207d296db61efe1`. No se consultó ese deployment en este corte; esta observación histórica no se cuenta como QA Preview. |
| UI Preview QA, 07/12 y retest manual 08/12, [evidencia anterior](../../../H5/giuliano/2026-12-06/TASK-F006-F010-STAGING-RETEST-2026-12-06.md) | El deployment QA está READY, rama `qa/c001-staging`, SHA FE `46ae7bcfc3e63b40e71e30d171027abf30c30f0f`. Las capturas de 08/12 muestran el URL page 2 con búsqueda y CTA de regreso; la siguiente muestra page 0, pageSize 1, búsqueda intacta y 2 productos. [Vacío + CTA](open03-preview-before-2026-12-08-231457.png) · [Primera página](open03-preview-after-2026-12-08-231513.png). | Las capturas no incluyen detalle de Headers/Response ni muestran el `X-Request-Id`. El ID reportado por Giuliano para el retest no queda asociado a una captura/solicitud concreta. |

La evidencia anterior permite afirmar ausencia de duplicados observados entre las dos páginas del conjunto de dos productos. No permite inferir ausencia global fuera de esas páginas ni estabilidad de un catálogo cambiante.

## Retest REAL del Render staging actual — 08/12 Lima

Render confirmó el servicio aislado `g1-marketplace-backend-staging` (`srv-dc92ocgjo6nc73ba61q0`), URL `https://g1-marketplace-backend-staging.onrender.com`, rama `develop`, región Oregon, no suspendido. Antes de las solicitudes, el último deploy estaba `live`: `dep-dcca9m3tqb8s73dvlns0`, SHA `f7e508f8300acacd5c11d52aae5b4123b8facea6` (terminó `2026-12-09T00:47:02Z`).

Ventana de GET: `2026-12-09T03:48:56Z–03:48:57Z` (`2026-12-08 22:48:56–22:48:57` Lima). Se consultó `/api/v1/catalog/products?q=G6%20QA%20Marketplace%20Desempate&page=N&pageSize=1`, sin `sort`; las únicas cabeceras de petición añadidas fueron `Accept: application/json` y `X-Request-Id`.

| page | HTTP / source / cache | `page` | Producto | Request ID enviado y devuelto | Date HTTP |
| ---: | --- | --- | --- | --- | --- |
| 0 | 200 / REAL / no-store | `number=0`, `size=1`, `totalElements=2`, `totalPages=2` | `ord-002` · `8ad24563-c9da-4305-b650-1dd47a14fffb` | `ffb6f1c0-262b-4e0d-b774-94a7fd49d843` | `03:48:56 GMT` |
| 1 | 200 / REAL / no-store | `number=1`, `size=1`, `totalElements=2`, `totalPages=2` | `ord-001` · `93f7f500-077d-432e-be98-31cb9ee0d66d` | `650113e3-1bb6-4ccd-90a9-05d4085c1384` | `03:48:57 GMT` |
| 2 | 200 / REAL / no-store | `number=2`, `size=1`, `totalElements=2`, `totalPages=2` | `data=[]` | `390ab9bb-a595-40ab-b2f4-42b8f6c712f8` | `03:48:57 GMT` |

`catalog_read` y `http_access` en Render staging registraron los tres IDs; los eventos del catálogo y acceso HTTP indican `source=REAL`, ruta `/api/v1/catalog/products`, método GET y status 200. `elapsedMs` fue 2164, 522 y 406, respectivamente. Los IDs son del BFF: los logs no incluyen una correlación APIM/G6. Los dos productos coinciden con el conjunto QA documentado por G6 y no se solapan entre páginas; no se infiere snapshot global ni origen upstream únicamente desde `X-Catalog-Source`.

No se enviaron cookies ni Authorization, no se leyeron ni modificaron variables de Render, no se alteró el servicio y no se desplegó nada. Este es un retest de staging, no producción.

## Retest de API desde el Preview QA actual — 08/12 Lima

La metadata de Vercel confirma que el deployment dpl_9Egyb5uDEeEW2v1Kor2KjcVz6KrZ está READY en la rama qa/c001-staging, commit FE 46ae7bcfc3e63b40e71e30d171027abf30c30f0f, URL https://g1-marketplace-frontend-7a0kver4e-andres-projects-3859b690.vercel.app/ y target=null (Preview). La configuración Preview filtrada por esa rama muestra MARKETPLACE_API_URL hacia g1-marketplace-backend-staging.onrender.com y un origen FE QA; el valor completo no se incluye.

La ruta API del Preview se consultó por GET con q=G6 QA Marketplace Desempate, page=2, pageSize=1, sin sort. A las 2026-12-09T04:00:02Z (2026-12-08 23:00:02 Lima) devolvió HTTP 200, X-Catalog-Source: REAL, Cache-Control: no-store, X-Request-Id: 917f6334-f7e2-4953-8040-b6fcfc634bdb; cuerpo data=[], page={number:2,size:1,totalElements:2,totalPages:2}. Esta lectura confirma la salida API del Preview conectado al host Render staging, no el SHA runtime atendiendo esa solicitud ni una traza APIM/G6. No se llamó al deployment main/Production.

También se pidió el documento HTML de /catalogo con la misma búsqueda/página; devolvió HTTP 200 y su HTML inicial quedó en “Buscando productos…”. Una navegación Playwright de este agente a esa URL no completó ni produjo snapshot, por lo que esa llamada no mostró el estado hidratado ni su interacción. Las capturas manuales posteriores descritas abajo sí documentan el empty state, la CTA y el retorno visible. No se atribuye la espera de Playwright a un fallo de la app ni a protección Vercel.

## Retest visual manual de OPEN-03 — 08/12 Lima

Capturas suministradas por Giuliano desde el Preview QA:

- **23:14:57 Lima, antes:** [vacío + CTA](open03-preview-before-2026-12-08-231457.png). La barra de URL muestra `/catalogo?q=G6%20QA%20Marketplace%20Desempate&page=2&pageSize=1`; se ven la búsqueda activa, “2 productos”, el estado “ESTA PÁGINA YA NO TIENE PRODUCTOS” y la acción “Volver a la primera página”. Network está filtrado por products y muestra una fila con status 200; no se abre el detalle de la respuesta.
- **23:15:13 Lima, después:** [primera página](open03-preview-after-2026-12-08-231513.png). La barra de URL muestra la misma búsqueda con `page=0&pageSize=1`; se ven el chip de búsqueda, “2 productos” y una tarjeta de producto. Network muestra una fila products con status 200; no se abre el detalle de la respuesta. La secuencia reportada corresponde al regreso visible a la primera página conservando la búsqueda.

Giuliano reportó el X-Request-Id `1e418f5e-8e64-4ebd-bfc1-bc123ab6713f` para el retest. La captura no muestra ese ID, y no hay base para asociarlo al GET page 2 o al GET page 0 ni para afirmar el body/headers de ninguna respuesta. Queda pendiente correlacionar ese ID con una solicitud exacta y obtener sus detalles; esta limitación no borra la evidencia visual de OPEN-03.

## Validación local nueva — datos MOCK/fixture

Se agregó [`issue61.spec.ts`](../../../../../src/catalog/issue61.spec.ts), que lee el fixture local con `q=running`, `brandIds=mock-brand`, `sort=NAME_DESC`, tamaño 4. Verifica páginas 0–3 (`totalElements=16`, `totalPages=4`, cuatro productos por página), 16 IDs únicos y page 5 vacía preservando `{ number: 5, size: 4, totalElements: 16, totalPages: 4 }`. El resultado cubre extremos, metadatos y duplicados **solo en MOCK**.

La suite local [`catalog-g6-contract.e2e-spec.ts`](../../../../../test/catalog-g6-contract.e2e-spec.ts) usa un servidor HTTP sintético, no G6. Su caso de página 1 verifica que G1 `page=1&pageSize=1` se traduzca a G6 `pagina=2&tamanio=1` y responda total 2/páginas 2. Se añadió una secuencia **SIMULADA** para la misma página: timeout upstream → reintento → 200, conservando page 1 y sus metadatos. La misma suite ejercita respuestas upstream 401/403/429/503 y timeout, sin atribuirlos a G6 ni al servicio publicado.

Comprobaciones locales repetidas en la rama integrada con develop `816141eba2fcb1a8be8ae2f9cd0ab487128f1e59` (merge commit local `82f2695`):

- `issue61.spec.ts`, `catalog-h4.spec.ts`, `issue60.spec.ts`: **27/27 PASS**.
- `test/catalog-g6-contract.e2e-spec.ts`: **16/16 PASS**, listener/upstream sintético en loopback.
- `npm run test:catalog:h4:checks`: **PASS**.
- `tsc --noEmit --strict` focal para `issue61.spec.ts`: **PASS**.
- `git diff --check`: **PASS**.

El binding nativo de SWC faltaba en el `node_modules` disponible; las suites Jest focales se ejecutaron con un transformador temporal basado en `typescript.transpileModule`. No se generó Prisma ni se cambiaron dependencias. La suite más amplia `test/catalog.e2e-spec.ts` no pudo cargar porque falta `.prisma/client/default`; el intento no generó archivos ni tocó el checkout compartido. ESLint no estaba instalado en el `node_modules` disponible, por lo que no se ejecutó.

## Pendientes que mantienen el gate abierto

- La dependencia formal [Backend #49](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/49) sigue abierta; su PR [#560](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/560) está abierta, no Draft y mergeable. El registro permite revisión sin merge automático; no se presenta como aceptada.
- El [Backend #273](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/273) ya está fusionado y el código contempla acceso `public-read-only`; las respuestas de staging aquí citadas no acreditan el `PRODUCTOS_BASE_URL` ni el modo efectivo del proveedor runtime.
- Falta correlación por request entre el BFF y APIM/G6 para las lecturas citadas. La tanda FE→BFF del 07/12 no vincula un SHA runtime del Backend. En esta nueva tanda, Render confirma el deploy/SHA staging `f7e508f`; sus IDs siguen siendo del BFF y no vinculan APIM/G6.
- OPEN-03 tiene evidencia visual manual del Preview: vacío controlado, CTA explícita y retorno visible a page 0 con búsqueda conservada. Sigue pendiente asociar el X-Request-Id informado a la solicitud exacta y verificar sus detalles de respuesta; tampoco hay correlación APIM/G6.
- Los fallos/timeouts nuevos son locales y sintéticos; no sustituyen una respuesta negativa/timeout real de G6 ni una inyección autorizada en su entorno.

En este corte se consultaron en modo lectura metadata/deploys/logs de Render staging y metadata/config filtrada de Vercel; se hicieron solo los tres GET directos a Render y un GET a la API del Preview QA. Las dos capturas manuales se suministraron por Giuliano. La herramienta Vercel para leer la URL protegida puede crear/reutilizar un share link temporal. No se cambió protección, env, deployment, alias ni servicio; la única lectura de metadata Production fue para reclasificar el deployment histórico, sin solicitudes HTTP a ese deployment. No se cambió estado/labels ni se enviaron comentarios de issues.
