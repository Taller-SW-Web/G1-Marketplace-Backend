# BE #45 — retest de Inicio en Render staging · 08/12/2026

## Resultado observado

Se consultó una vez el BFF de staging, sin credenciales ni cambios de configuración:

- Servicio: `g1-marketplace-backend-staging` (`srv-dc92ocgjo6nc73ba61q0`), URL `https://g1-marketplace-backend-staging.onrender.com`.
- Ruta: `GET /api/v1/catalog/home`.
- Hora: `2026-12-08T18:57:32Z`.
- Respuesta directa: HTTP `200`, `X-Catalog-Source: REAL`, `Cache-Control: no-store`, `X-Request-Id: 3ee6e49e-00bd-4bff-aec3-9174b2047a00`; 11 categorías y un destacado.
- Producto destacado: `G6 QA Marketplace Desempate`, slug `g6-qa-marketplace-ord-001`, ID `93f7f500-077d-432e-be98-31cb9ee0d66d` (selección QA aprobada por Jim; no es un ranking ni dato de ventas).

Render registró el mismo request ID y ruta en dos eventos de la instancia `srv-dc92ocgjo6nc73ba61q0-gh4fr`:

- `CatalogRequestInterceptor`: fuente `REAL`, HTTP `200`, `1439 ms`, log `98cc25a7-bbe9-4c03-be89-89f56b681d49`.
- `HttpAccess`: método `GET`, HTTP `200`, `1443 ms`, log `38e8a941-fb8f-46fc-a455-4d4030e06e52`.

El deploy que estaba `live` para ese servicio era `dep-dcc40ls9v7es73e4fh70`, commit `b6c933eda90fbcaf9ddd5d61dad525d87d794751` en `develop`. El deploy terminó el `2026-12-08T17:38:17Z`; el retest ocurrió después, en la instancia del mismo servicio staging. Los logs HTTP no incluyen el SHA dentro del evento; la asociación con ese deploy se basa en el metadata `live` del servicio y el intervalo temporal.

## Alcance y trazabilidad

Este retest acredita la respuesta REAL de Home con el destacado editorial QA esperado en Render staging. No hubo despliegue ni cambio de variables en esta actualización. El `X-Request-Id` correlaciona la respuesta con los logs del BFF; no es un identificador de correlación de APIM/G6. No se adjuntó un registro de APIM/G6 que enlace esta petición con la llamada aguas abajo.

Sebastián ya había dado conformidad independiente al resultado funcional del retest anterior en [BE #45, comentario 7229188487](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/45#issuecomment-7229188487), con la observación de que faltaba esa traza aguas abajo y metadata directa del SHA servido. Este retest agrega evidencia nueva de staging y metadata del deploy activo; no afirma una correlación APIM/G6 ni un SHA dentro del log por petición.

La evidencia visual disponible está separada en [FE #28, comentario 7227385890](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/28#issuecomment-7227385890), con conformidad independiente en [7229181200](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/28#issuecomment-7229181200). Corresponde al corte del 27/11 en la URL publicada de Vercel y reporta el destacado visible. No es una nueva comprobación de Preview ni vincula por metadata directa el SHA de Frontend al runtime. No se modificó Frontend en esta tarea; el retest independiente de Preview del 08/12 se documenta abajo.

El [registro previo del 27/11](../2026-11-27/TASK-F006-INT-001-verificacion.md) conserva su resultado histórico contra `g1-marketplace-backend.onrender.com`, sin el sufijo `-staging`. No se usó ese servicio para este retest.

## Decisiones y dependencias

- Jim aprobó el producto indicado solo como destacado editorial sintético de QA. El ranking «Más vendidos» sigue fuera de H5; no se consultó ni se inventó ranking.
- Jim permitió cerrar #49, #53, #57 y #61 por separado de #45. Esta evidencia no depende de sus cambios y no mezcla sus issues.
- La rama existente `evidence/giuliano-f006-featured-retest-20261127` no tiene un PR asociado. El PR #280 está abierto en otra rama y no recibe cambios de esta issue.
- La issue #45 permanece abierta para revisión y conserva su DoD, asignación y estado. Esta actualización no la cierra ni atribuye aceptación del revisor al autor.

## Verificación del artefacto

- `node --check scripts/catalog-h4/check-f006-featured-real.mjs`: PASS.
- `git diff --cached --check`: PASS.
- El commit original de esta evidencia agregó documentación; no modificó código ni configuración de servicios. Los checks de ese SHA se informan por separado.

## Corrección segura del checker · 08/12/2026

El default de `scripts/catalog-h4/check-f006-featured-real.mjs` apunta a Render staging (`https://g1-marketplace-backend-staging.onrender.com`); `localhost`, `127.0.0.1` y `::1` siguen permitidos para pruebas.

- `node --check scripts/catalog-h4/check-f006-featured-real.mjs`: PASS.
- `npm run test:unit -- --runTestsByPath src/catalog/issue45.spec.ts`: **4/4 PASS**. Jest no pudo cargar el binding nativo de SWC del `node_modules` compartido; el retest usó un transform temporal de TypeScript en `/tmp`. El sandbox bloqueó el socket local, así que la ejecución se autorizó para loopback y el upstream sintético escuchó solo en `127.0.0.1`; no hubo llamadas externas.
- `git diff --check`: PASS.
- El checker no se ejecutó contra ningún host. No se hicieron cambios de variables ni despliegues.

## Retest independiente de Vercel Preview · 08/12/2026

La Preview de Frontend `qa/c001-staging` se observó en [esta URL](https://g1-marketplace-frontend-6ydyoq48b-andres-projects-3859b690.vercel.app/), servida con el SHA FE [`7c0738785031c0a5e998a24105c645c953bcb955`](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/commit/7c0738785031c0a5e998a24105c645c953bcb955). Inicio terminó de cargar sin pantalla en blanco; se vieron el carrusel, categorías y la sección de productos.

Desde la Preview se observaron estas respuestas FE→BFF:

- `GET /api/catalog/home`: HTTP `200`, `X-Catalog-Source: REAL`, 11 categorías y un producto QA aprobado en `featuredProducts` (`g6-qa-marketplace-ord-001`). `X-Request-Id: f3f3128d-eea9-4ecb-be7b-98832c283270`; `Date: Tue, 08 Dec 2026 19:22:56 GMT`; duración `3647 ms`; `Cache-Control: no-store`; `traceparent: 00-aa90f6f55b414cf086c088661faed02a-d9eb1cf31ee849e1-01`.
- `GET /api/catalog/products?page=0&pageSize=48`: HTTP `200`, fuente `REAL`, 50 resultados. `X-Request-Id: 8d8010fb-101c-4c76-9003-8cd76a23002e`; mismo `Date`; duración `3484 ms`.

La UI mostró 10 productos habituales. No mostró el producto QA del arreglo de Home: `selection.ts` del SHA FE usa `QA_PATTERN`/`isShowcaseProduct` para excluirlo intencionalmente de las tarjetas visibles. Esto no se registra como fallo ni como si el producto QA hubiera aparecido en pantalla.

Esta comprobación cubre la navegación Preview y sus respuestas FE→BFF. Una consulta de solo lectura a los logs de Render staging encontró el mismo `X-Request-Id` en ambos eventos a las `19:22:56Z`:

- `CatalogRequestInterceptor`: `/api/v1/catalog/home`, fuente `REAL`, HTTP `200`, `durationMs=3059`.
- `HttpAccess`: `GET /api/v1/catalog/home`, HTTP `200`, `elapsedMs=3060`.

Ambos eventos pertenecen a la instancia `srv-dc92ocgjo6nc73ba61q0-gh4fr`. El deploy `dep-dcc40ls9v7es73e4fh70` estaba activo durante esa ventana y su metadata identifica el commit de Render `b6c933eda90fbcaf9ddd5d61dad525d87d794751`. Esto correlaciona la respuesta de la Preview con el BFF de staging y su commit de despliegue. Los eventos del BFF no registran el `traceparent` observado en la respuesta ni un ID de correlación/APIM de G6, así que no enlazan la llamada aguas abajo.

La lectura de logs de `/api/v1/catalog/home` entre `17:00Z` y `20:00Z` encontró respuestas `200`; no se observó un negativo o timeout de Home en esa ventana. La única entrada `CATALOG_TIMEOUT` visible fue para variantes a las `17:16:35.376Z` (request `93ba63d4-1505-4852-8706-daadd3bc8697`), correspondiente a otro caso y no acreditada como prueba de #45.

En la fecha de este retest no se observó una respuesta negativa/timeout de Home desde el Preview ni una traza web→BFF→G6. La corrida posterior de Render QA dedicado, documentada en [la evidencia SIMULADA](TASK-F006-INT-001-failure-recovery-simulation.md), completa la simulación de error/timeout/recuperación para Home sin alterar el staging compartido. No sustituye ni se presenta como traza REAL de G6/APIM.

## Consulta de la traza histórica del 27/11

La consulta de solo lectura al servicio staging actual no devolvió un evento para el request `97fe5ce7-b37c-4e72-8718-7e41e8a33740` de las `20:04:39Z` del 27/11. Render también devolvió `404` al consultar el deploy histórico `dep-dc4t1jh5efls73akful0` dentro del servicio `g1-marketplace-backend-staging`; este servicio fue creado el 04/12. El registro del 27/11 apunta al hostname `g1-marketplace-backend.onrender.com`, sin el sufijo `-staging`. No se consultó ese servicio fuera del alcance staging, por lo que no hay aquí una traza APIM/G6 recuperable para esa ejecución histórica.

## Evidencia complementaria SIMULADA · 08/12/2026

La [simulación de fallo/timeout/recuperación](TASK-F006-INT-001-failure-recovery-simulation.md) prueba las capas locales `CatalogService` → provider → upstream sintético y la ruta HTTP del `CatalogModule` desplegado en el servicio Render QA dedicado. No es una prueba contra G6/APIM ni aporta su traza; la simulación aceptada por Jim no requiere cambios de otros grupos.
