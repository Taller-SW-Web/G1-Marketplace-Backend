# Entregas de Diego: favoritos y CSAT

Actualización: [correcciones, 425 pruebas y lista de issues para revisión local](evidencias/H4/diego/CORRECCIONES-REVISION.md). El corte anterior de 399 pruebas se conserva como evidencia histórica.

Corte: 28/10/2026. Baseline: `origin/develop` `cd0b93a1949aa7b08ecc3495dc5a1224d51dbe14`.
Responsable: Diego Espinoza. Revisor funcional/QA: Fernando Saire; seguimiento/reestimación: Jim Segovia.

Revisiones concretas: [Backend #239](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/239) está listo para revisión; [SPECS #15](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/pull/15) conserva su estado propio. Ninguno de estos enlaces implica por sí mismo merge, aprobación ni cierre automático. Commits históricos de implementación: favoritos `8017739`, CSAT/pruebas `1ce075e`. Trazabilidad actual de F-036: [documento de cierre](evidencias/H4/diego/F036-DOCUMENTACION-2026-11-05.md).

## Qué está implementado

- F-036/F-038 reutilizan alta y eliminación propias, unicidad y validación del catálogo. Se rechazan queries de selección de dueño y cuerpos de DELETE. Undo usa un alta nueva y revalida elegibilidad; no recupera la fecha anterior.
- F-037 conserva orden `createdAt DESC,id DESC`, no-store, lista vacía confirmada y favoritos retirados. El adaptador G6 nuevo obtiene detalle, marca, precio vigente y disponibilidad comercial sin persistir catálogo externo.
- F-039 conserva `POST /api/v1/wishlist/items/{productId}/add-to-cart`: cada acción explícita suma una unidad y conserva favorito/createdAt. Reutiliza transacción y bloqueo del carrito; errores no dejan escrituras parciales. No se agregó `move-to-cart`. La spec revisada en SPECS requiere revisión independiente.
- **Consultar elegibilidad en lista y detalle.** Usar `GET /api/v1/orders/{orderId}/csat` con el token G7 del titular. La respuesta es privada y sin caché. G5 confirma titularidad y estado ENTREGADO. El BFF crea ELIGIBLE si todavía no hay invitación y devuelve `{ "eligible": true }` para ELIGIBLE o SHOWN. SUBMITTED y DISMISSED devuelven `false`. La lista consulta una vez por cada pedido ENTREGADO que corresponda mostrar. Un fallo técnico oculta la acción y permite reintentar la consulta.
- **Registrar presentación.** Cuando «Evaluar» esté visible en la lista o el detalle, llamar a `POST /api/v1/orders/{orderId}/csat/shown` con el mismo JWT, sin cuerpo. El BFF pasa ELIGIBLE → SHOWN y fija `shownAt` a la hora del primer acuse. Responde 204 también si ya estaba SHOWN, sin cambiar la fecha. El frontend espera ese 204 antes de enviar la evaluación. «Ahora no» oculta la invitación en la lista durante la sesión y conserva «Evaluar» en el detalle. No cambia el estado persistente.
- **Enviar evaluación.** `POST /api/v1/orders/{orderId}/csat` requiere SHOWN, revalida titularidad y entrega y traduce GOOD/REGULAR/BAD a 5/3/1. Un 201 de Ventas o su duplicado canónico 409 reconcilia el estado local a SUBMITTED y conserva `shownAt`. Timeout, fallo de transporte o 5xx durante el envío devuelven 502 `RESULT_UNCERTAIN`. En ese caso la interfaz conserva el borrador y muestra «Resultado por confirmar», sin reintento automático. Un fallo de la consulta previa devuelve 503 sin enviar la evaluación.
- Vía APIM, las rutas equivalentes empiezan por `/v1/orders/`. El OpenAPI de la PR describe ambas operaciones de invitación. La publicación en el gateway se verifica en QA antes de conectar las vistas al entorno.

## Configuración y condiciones para integración REAL

La configuración de ejemplo deja las capacidades nuevas apagadas. Los flags registran una decisión operativa, no demuestran integración.

**Favoritos G6:** `WISHLIST_SOURCE=real`, `WISHLIST_G6_APPROVED=true`, `WISHLIST_G6_VERSION=0.6.0-rc.3` y `WISHLIST_G6_REVISION=a7778ec1a22811c1213a94ef096ab905911342cc`. Catálogo usa `PRODUCTOS_AUTH_MODE=public-read-only`; Pricing e Inventory usan `WISHLIST_COMMERCE_AUTH_MODE=client-credentials`, `G7_TOKEN_URL`, `G7_APIM_SUBSCRIPTION_KEY` y `PRODUCTOS_CLIENT_SECRET` privado. La clave APIM se envía a G7 en `Ocp-Apim-Subscription-Key`, sin exponerla a G6 ni al navegador. El BFF solicita conjuntamente `precios:leer` e `inventario:disponibilidad:leer` para `modulo-marketplace`; no reenvía identidad humana a G6. Requiere además origen HTTPS, timeout entre 100 y 5000 y allowlist de medios. No hay fallback a fixtures en modo real.

La adición requiere además `WISHLIST_G6_QUANTITY_APPROVED=true`. Para `ENVIO_DOMICILIO`, el contrato no exige `fulfillment_ref`; G1 envía sólo `mode` y nunca inventa ubicación. La consulta envía la cantidad total deseada y devuelve `binding=false`: no reserva inventario.

Fuente: [OpenAPI G6 fijado](https://github.com/Taller-SW-Web/G6-Productos-Ofertas-docs/blob/a7778ec1a22811c1213a94ef096ab905911342cc/contratos/http/openapi.yaml), versión 0.6.0-rc.3. Usa `/api/v1/productos/{id}`, `/precios/skus/{sku}`, disponibilidad comercial GET y verificación POST. Variantes muestran el mínimo de los precios autorizados; no se elige un SKU arbitrario. `INDETERMINADO` se conserva como `UNDETERMINED`; los errores técnicos producen 503 y nunca se convierten en agotado.

**Checkout G6 (propuesta, sin prueba REAL):** fija contrato G6 `0.7.0-rc.3` (`40524e96c6973f84d74160076781702fe2a3da19`, blob `e094988f0f0d92a7a4241c1dc30a5e50d9ff709a`) y consulta `/api/v1/precios/skus/{sku}?canal=MARKETPLACE` y `/api/v1/inventario/disponibilidad/comercial/verificar`. Reutiliza audiencia `api-productos` y scopes existentes `precios:leer` e `inventario:disponibilidad:leer`; no copia secretos. La verificación es no vinculante (`binding=false`) y no reserva stock. Para homologación, el precio G6 debe coincidir con el fixture vigente; envío y beneficios siguen viniendo de `G5_FIXTURE`/MOCK, por lo que el total es mixto y no debe presentarse como REAL. El encendido requiere aprobación separada de integración, precio y cantidad, además de la ventana aprobada; los defaults permanecen MOCK y no se hicieron llamadas a proveedores.

**CSAT:** activar sólo después de homologar I-03/I-04/G-PROMPT y acordar un productor legítimo de prompts SHOWN. Requiere `CSAT_ENABLED=true`, `CSAT_INTEGRATION_APPROVED=true`, `CSAT_PROMPT_APPROVED=true`, `CSAT_SALES_BASE_URL` y `CSAT_POSTVENTA_BASE_URL` como orígenes HTTPS. Se transporta únicamente el JWT humano validado; G5 vuelve a validar titularidad. La identidad técnica no sustituye al comprador. Las URLs HTTP loopback se admiten sólo fuera de producción.

Entrada: sentimiento obligatorio, hasta 10 motivos únicos en MAYUSCULAS_CON_GUIONES_BAJOS (máximo 50 caracteres por motivo), comentario opcional hasta 1000 caracteres sin controles. No se aceptan clienteId, canal ni puntuación elegidos por el navegador. Motivos/comentario se traducen a texto legible para G5; no se guardan en PostDeliveryPrompt ni se registran en logs.

## Entregas y revisiones

| Entrega | Resultado de este corte | Revisión / pendiente concreto |
|---|---|---|
| E0 | Rama desde baseline vigente, archivo local preservado, SWC diagnosticado, matriz 28 y cambio F-039 preparado | Fernando: contrato conservar favorito; Jim: trazabilidad. |
| E1 | PostgreSQL 16 desechable, cadena de 4 migraciones y redeploy probados; guard G7 reutilizado | Historial/esquema de nube sigue fuera de alcance; revisión de #204 por sus responsables. |
| E2 | Alta/idempotencia/ownership y adaptador de elegibilidad preparados | G-AUTH/I-01, grants y positivo/negativo/timeout REAL. |
| E3 | Proyección comercial y retirado/vacío/error probados localmente | Revisar proyección/precio mínimo de variantes y proveedor desplegado. |
| E4 | Quitar y restaurar con nueva identidad/fecha probados | Validación frontend/UX de G-UNDO en despliegue. |
| E5 | Conservar favorito, stock, variantes, concurrencia y rollback probados | Aceptar cambio de spec y volver a comprobar dependencia #86 con evidencia REAL. |
| E6 | Matrices y casos preparados; revisión estática del consumidor frontend usa add-to-cart | Integración conjunta, UI desplegada, trazas, DAST y revisión independiente pendientes. |
| E7 | CSAT y persistencia local probados; reestimación preliminar registrada | Confirmar datos de equipo/eventos/carga para #219. |
| E8 | Adaptadores preparados y apagados | I-03/I-04/G-PROMPT, proveedor efectivo y validación REAL/despliegue pendientes. |

Cada entrega se revisa al terminar; dividir bloques mayores de dos sesiones. Mantener una única entrega en implementación y otra en revisión. Balance semanal al retomar trabajo, sin automatización creada: revisar avance, hallazgos, gates y estimación restante. No cerrar tareas por completar un prototipo.

Plantilla por revisión: objetivo/issues → cambios y SHA → comandos/entorno/resultados → separación diseñado/local/REAL/despliegue → hallazgos/retest → veredicto del revisor → siguiente entrega. Si el revisor participó en la implementación, pedir otra revisión independiente. No se enviaron mensajes ni solicitudes de revisión a personas.

## Reproducir y revisar

```text
npm ci --no-audit --no-fund
npm run build
npm run typecheck
npm test
npm run test:diego:isolated
npm run docs:openapi
```

El ejecutor aislado crea un contenedor propio `postgres:16-alpine`, puerto efímero sólo loopback, contraseña sintética y sin volúmenes. Prueba migraciones (no db push), integración y sesiones G7 en dos bases de pruebas; elimina únicamente su contenedor al terminar. No acepta una URL de base compartida. En Codex Windows, SWC necesitó ejecución fuera del sandbox para materializar su caché nativa; no se cambió Jest ni el lockfile por este problema.

Evidencias: [resultados](evidencias/H4/diego/EVIDENCIA.md), [28 issues](evidencias/H4/diego/matriz-issues.md), [40 funciones](evidencias/H4/diego/seguimiento-h4.md), [reestimación](evidencias/H4/diego/reestimacion.md). El snapshot de estados GitHub no es un veredicto de QA. No hay prueba REAL externa ni despliegue acreditados en esta entrega.
