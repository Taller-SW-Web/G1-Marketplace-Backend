# TASK-H5-HK-002 — actualización local del resumen F-006 a F-010

**Issue:** [Backend #328](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/328)
**Fecha:** 2026-12-06
**Propósito:** actualizar el resumen posterior a la observación de Sebastian del [comentario #7229197081](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/328#issuecomment-7229197081). Este archivo es evidencia local; no modifica la Issue ni los estados de las dependencias.

## Identidad del despliegue revisado

La metadata de Render mostró `g1-marketplace-backend` con deploy `dep-dcaq7ulg1s2s73c1d840` (`live`), commit BFF `d89622c6d6ba11e80afa6f40e32868f91003b6f0`, finalizado a las `2026-12-06T18:06:48.461111Z`. El corte APIM reportado previamente en las Issues es `bcac2f6b279954c43bfa067a773c6629c6bbc502`; GitHub lo reconoce como ancestro del commit desplegado (`320` commits adelante, `0` detrás). El proveedor en el árbol de ese commit sigue usando `createG6Auth`.

La metadata de Render y la relación de commits no exponen el valor efectivo de `PRODUCTOS_BASE_URL`, la configuración runtime ni una traza de APIM. La tanda de consultas públicas del 06/12 falló en DNS local antes de HTTP; por tanto, este resumen no presenta `d89622c` como SHA comunicado por una respuesta de runtime.

Separado de esa metadata BE, el corte de producción de Frontend reportado para el 07/12 fue Vercel READY dpl_9dievsioRncHS6Z8BKp2yF434nJi, source FE 4ebc1aedee88f4c4ce0633ebd207d296db61efe1. Las observaciones de API resumidas abajo atravesaron el proxy FE→BFF. El X-Request-Id de esas respuestas pertenece a esa ruta; no se convierte en SHA de Backend ni en correlation ID o traza de APIM. El proxy copia X-Catalog-Source, X-Request-Id y traceparent, y configura no-store, pero no se obtuvo evidencia de una correlación APIM upstream.

## Resumen por integración

| Issue | Evidencia revisada | Alcance reconocido y límite vigente | Situación que se conserva |
| --- | --- | --- | --- |
| [#45 F-006 Inicio](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/45) | Nuevo positivo por la ruta pública FE→BFF: HTTP 200/REAL/no-store, 11 categorías y ord-001 destacado, request 1d230255-9f32-4811-b800-7c314af51fe9; [artefacto 07/12](../../../H4/giuliano/2026-12-07/TASK-F006-INT-001-prod-proxy-retest.md). | Positivo actual por proxy; no aporta SHA de Backend, traza APIM ni negativos/timeout controlados para #45. No cubre el recorrido O-003 que corresponde a FE #28; la conformidad visual anterior de #28 no se extiende a ese criterio. | #45 permanece incompleta por negativos/timeout autorizados y trazabilidad G6/runtime; “Más vendidos” sigue fuera de H5 por decisión PO. |
| [#49 F-007 búsqueda](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/49) | El 07/12, por el proxy FE→BFF, el positivo de 2 productos, vacío, longitud 0 (respuesta no vacía; total=50) y rechazo de longitud 1 (INVALID_SEARCH_QUERY) dieron HTTP 200/400 con IDs devueltos. [Detalle](../../../H4/giuliano/2026-12-06/TASK-F007-INT-001-retest.md). | El proxy informó REAL; esos IDs no son trazas APIM y no se obtuvo SHA de Backend. | Positivos y negativo de longitud observados en este corte. Falta 503/timeout controlado/autorizado en G6 y trazabilidad upstream; #49 sigue incompleta. |
| [#53 F-008 filtros/precio](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/53) | El 07/12, por proxy FE→BFF, 0–100 y 0–60 devolvieron ambos productos; 0–45 devolvió solo ord-001, todo 200/REAL/no-store. [Detalle](../../../H4/giuliano/2026-12-06/TASK-F008-INT-001-apim-retest.md). | Los resultados concuerdan con precios conocidos de S/39.90 (ord-001) y S/49.90 (ord-002); no se obtuvo metadata del SHA Backend ni correlación APIM. | Los tres positivos están observados. Negativa/timeout coordinada y revisión independiente de gates restantes siguen pendientes; no se cambia estado. |
| [#57 F-009 desempate](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/57) | El 07/12, por proxy FE→BFF, NAME_ASC/NAME_DESC × páginas 0/1 devolvió cuatro 200/REAL/no-store; los dos homónimos conservaron ord-002 antes de ord-001. [Detalle](../../../H4/giuliano/2026-12-07/TASK-F009-INT-001-proxy-retest.md). | Evidencia limitada a esos dos homónimos y a la respuesta del proxy; no es traza APIM ni garantía de orden global. | Positivos repetidos en corte actual; faltan negativos/timeout controlados/autorizados y trazabilidad upstream. #57 sigue incompleta. |
| [#61 F-010 paginación](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/61) | El 07/12, por proxy FE→BFF, páginas 0/1 sin sort explícito dieron 200/REAL/no-store, total 2/2, ord-002 y ord-001; el GET actual fuera de rango dio 200/REAL, data vacía, page 2, total 2/pages 2, request d90b9e0e-6107-4c52-b236-55cab6840f9c. [Detalle](../../../H4/giuliano/2026-12-06/TASK-F010-INT-001-apim-retest.md). | Son resultados de la ruta FE→BFF, sin SHA Backend ni traza/correlation APIM. El click para volver a página 0 se documenta solo en FE #36. | Están observados los positivos 0/1 y el API fuera de rango por proxy; trazabilidad APIM, dependencia #49 y revisión independiente se mantienen pendientes. |

## Lectura para #328

Este resumen añade los positivos de producción observados el 07/12 por el proxy Frontend→BFF y conserva los límites de su fuente. No atribuye SHA de Backend ni correlación APIM a los request IDs del proxy, y no altera DoD, asignaciones, dependencias, aceptación ni estados de #45, #49, #53, #57 o #61. Los casos de implementación BE/FE y las demás tareas QA/DOC continúan bajo sus PRs e Issues correspondientes; esta actualización no los cierra ni acredita sus gates de forma agregada.

## Índice de evidencia FE hidratada — commit a9a8284e94181a1763f04638721acf289b827acb

El commit [FE a9a8284](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/commit/a9a8284e94181a1763f04638721acf289b827acb) agrega cinco notas desde el despliegue Vercel READY informado, sin cambiar estados de Issues:

- [FE #28 — Home](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/blob/a9a8284e94181a1763f04638721acf289b827acb/docs/evidencias/H4/giuliano/2026-12-07/TASK-F006-QA-001-prod-hidratada.md): positivo actual 200/REAL/no-store, 11 categorías y destacado ord-001; O-003 y negativos/timeout siguen fuera de este resultado.
- [FE #30 — búsqueda](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/blob/a9a8284e94181a1763f04638721acf289b827acb/docs/evidencias/H4/giuliano/2026-12-07/TASK-F007-QA-001-search-prod-hidratada.md): positivo, vacío y longitud inválida observados en la UI; no hubo 503/timeout controlados ni evidencia de SHA Backend o traza APIM; esos gates siguen en BE #49.
- [FE #32 — filtros](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/blob/a9a8284e94181a1763f04638721acf289b827acb/docs/evidencias/H4/giuliano/2026-12-07/TASK-F008-QA-001-filtros-prod-hidratada.md): se observaron rango, combinación, rango invertido y Escape móvil; negativos/timeout de G6 y gates FE #31/BE #53 siguen pendientes.
- [FE #34 — orden](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/blob/a9a8284e94181a1763f04638721acf289b827acb/docs/evidencias/H4/giuliano/2026-12-07/TASK-F009-QA-001-orden-prod-hidratada.md): NAME_ASC/NAME_DESC, páginas 0/1 y 400 INVALID_SORT; alcance limitado a dos homónimos, sin traza APIM ni test local de provider-spy ejecutado.
- [FE #36 — paginación](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/blob/a9a8284e94181a1763f04638721acf289b827acb/docs/evidencias/H4/giuliano/2026-12-07/TASK-F010-QA-001-paginacion-prod-hidratada.md): page 0/1, fuera de rango y click DOM de recuperación; Enter/Space no quedaron validados.

Las cinco Issues FE permanecen abiertas donde siguen faltando criterios, dependencias o revisión independiente; este índice solo apunta a evidencia y no constituye aceptación.

## Adenda: retest en staging después de promover develop — 06/12/2026

La nota anterior sobre los sondeos DNS fallidos queda superada para los criterios que se retestearon. Render muestra el servicio `g1-marketplace-backend-staging` en la rama `main`. Tras fallar el arranque del merge de develop #536 por formato no exacto de `G1_WEB_ORIGIN`, se corrigió esa variable sólo en staging y quedó live el deployment `dep-dcb38nojo6nc73d8of7g`, commit `dff3886a317341601f8e7a38088b9edf68891dd3`.

En ese corte, 17 GET de búsqueda, límites, cuatro rangos de precio, cuatro combinaciones de orden/página y tres páginas de paginación devolvieron los resultados esperados. Render registra todos los request IDs y statuses; la matriz completa está en [TASK-F006-F010-STAGING-RETEST-2026-12-06](TASK-F006-F010-STAGING-RETEST-2026-12-06.md).

La adenda acredita el positivo/vacío/límites de #49, los rangos de #53, el desempate de #57 y las páginas 0/1/fuera de rango de #61 en el BFF de staging actual. No acredita inyección controlada de fallo/timeout ni correlation ID de G6; tampoco prueba la UI del Preview. Por ello ninguna de estas cuatro issues se da por terminada con este retest; quedan listas para revisar los resultados alcanzados y siguen pendientes los gates de integración indicados.
