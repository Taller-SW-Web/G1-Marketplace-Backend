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

La evidencia visual disponible está separada en [FE #28, comentario 7227385890](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/28#issuecomment-7227385890), con conformidad independiente en [7229181200](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/28#issuecomment-7229181200). Corresponde al corte del 27/11 en la URL publicada de Vercel y reporta el destacado visible. No es una nueva comprobación de Preview ni vincula por metadata directa el SHA de Frontend al runtime. No se modificó ni se volvió a probar Frontend en esta tarea de Backend.

El [registro previo del 27/11](../2026-11-27/TASK-F006-INT-001-verificacion.md) conserva su resultado histórico contra `g1-marketplace-backend.onrender.com`, sin el sufijo `-staging`. No se usó ese servicio para este retest.

## Decisiones y dependencias

- Jim aprobó el producto indicado solo como destacado editorial sintético de QA. El ranking «Más vendidos» sigue fuera de H5; no se consultó ni se inventó ranking.
- Jim permitió cerrar #49, #53, #57 y #61 por separado de #45. Esta evidencia no depende de sus cambios y no mezcla sus issues.
- La rama existente `evidence/giuliano-f006-featured-retest-20261127` no tiene un PR asociado. El PR #280 está abierto en otra rama y no recibe cambios de esta issue.
- La issue #45 permanece abierta para revisión y conserva su DoD, asignación y estado. Esta actualización no la cierra ni atribuye aceptación del revisor al autor.

## Verificación del artefacto

- `node --check scripts/catalog-h4/check-f006-featured-real.mjs`: PASS.
- `git diff --cached --check`: PASS.
- Este commit agrega documentación; no modifica código ni configuración de servicios. Los checks del SHA se informan por separado.
