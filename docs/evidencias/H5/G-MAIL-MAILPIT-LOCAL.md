# G-MAIL · Guía de C-001 y C-002 en Mailpit y Brevo

El comando local renderiza un pedido sintético con las plantillas F‑033. Envía C‑001 después de verificar `PAGADO` y C‑002 en `DESPACHADO`. El fixture `ENTREGADO` registra `skipped`. El [registro inicial de Mailpit](g-mail-mailpit-local.json) corresponde al alcance ensayado antes de acordar este cambio.

Este documento cubre la entrega de documentación de [BE #164](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/164). La revisión independiente y la evidencia del flujo integrado se registran con [BE #162](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162), [FE #82](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/82) y [BE #163](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/163).

## Trazabilidad

| Alcance | Referencia | Implementación y evidencia |
| --- | --- | --- |
| F-033 · render server-side | [Spec funcional](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/funcional/F-033-generar-plantilla-correo.md), [contrato interno](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/contrato-api/F-033-generar-plantilla-correo.md) y [componentes React](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/componentes-react/F-033-generar-plantilla-correo.md) | [Render del snapshot](../../../src/notifications/email-template.ts) y [pruebas de render](../../../src/notifications/email-template.spec.ts). El PR expone funciones internas de TypeScript. Por decisión del PO para H5, el endpoint `POST /internal/v1/notifications/render` y la capa React quedan fuera del corte; [FE #81](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/81#issuecomment-7227727083) queda para priorización posterior. No se creó una ruta HTTP de render. |
| C-001 · Confirmación de compra | [Ficha visual C-001](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/ui/comunicaciones/C-001-correo-confirmacion-pedido.md) · [frame Figma de referencia](https://www.figma.com/design/k6JZRdgbO7YtZXeFqygE8p/Mockups?node-id=147-1262) | Snapshot `ORDER_CONFIRMATION` con `PAGADO`. Diseño de correo revisado en [FE #156](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/156); el frame de Figma enlazado conserva copy/estado `Creado` y no se toma como aprobación del contenido C-001. |
| C-002 · Aviso de despacho | [Ficha visual C-002](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/ui/comunicaciones/C-002-correo-actualizacion-despacho.md) | Snapshot `SHIPMENT_UPDATE` con `DESPACHADO`. La fecha estimada se omite si no llega. El render contempla otros estados de la spec y el adaptador de entrega comercial filtra el envío a `DESPACHADO`; la ficha aún no tiene enlace Figma verificable. |
| G-MAIL · selección de transporte y ensayo | [Adaptador](../../../src/notifications/commercial-mail-transport.ts), [entrega](../../../src/notifications/commercial-mail-delivery.ts) y [runner de fixtures](../../../scripts/demo-commercial-mail.ts) | [Pruebas de entrega](../../../src/notifications/commercial-mail-delivery.spec.ts), [CI del PR #352](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/352/checks) y recibos de Brevo de esta guía. |

La página [Comunicaciones por correo](https://www.figma.com/design/k6JZRdgbO7YtZXeFqygE8p/Mockups?node-id=1-8) contiene el frame C-001. En la inspección de metadata y captura del 6/12/2026 revisé [C-001 / Desktop / Principal](https://www.figma.com/design/k6JZRdgbO7YtZXeFqygE8p/Mockups?node-id=147-1262) y el frame de [pendientes/decisiones de diseño](https://www.figma.com/design/k6JZRdgbO7YtZXeFqygE8p/Mockups?node-id=154-144). El principal muestra «Tu pedido fue creado» y `Estado: Creado`; queda como referencia rastreable, no como copy aprobado para el disparador vigente después de `PAGADO`. La página de correo no presenta un frame C-002 identificable; su ficha mantiene Figma pendiente.

La aceptación visual de plantillas con fixtures está registrada en [FE #156, comentario #7122354433](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/156#issuecomment-7122354433) y el [informe de Mailpit con 11 capturas](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/323#issuecomment-7122203279). El informe cubre escritorio, móvil, imágenes bloqueadas, preheader y texto plano con fixtures. No es aprobación del frame Figma cuyo estado indica `Creado`.

## Reproducción con Mailpit

Arrancar Mailpit con la interfaz y API en loopback. El envío usa `POST /api/v1/send` de la API HTTP de Mailpit.

```bash
docker run --rm --name marketplace-mailpit -p 127.0.0.1:8025:8025 axllent/mailpit:v1.34.0
```

También se puede usar el binario oficial: `mailpit --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025`.

En Backend, con las dependencias del proyecto instaladas:

```bash
MAIL_PROVIDER=mailpit MAILPIT_BASE_URL=http://127.0.0.1:8025 npm run mail:demo
npm run test:unit -- --runTestsByPath src/notifications/email-template.spec.ts src/notifications/commercial-mail-delivery.spec.ts
```

El script imprime identificadores de captura para los dos envíos y el resultado de los tres casos. Abrir el buzón en `http://127.0.0.1:8025` y revisar las partes HTML y texto plano de cada mensaje. Se puede consultar cada mensaje con `GET /api/v1/message/{ID}`.

| Variable | Uso en el ensayo |
| --- | --- |
| `MAIL_PROVIDER` | Selección explícita de `mailpit` |
| `MAILPIT_BASE_URL` | Origen HTTP de loopback. Por defecto `http://127.0.0.1:8025` |
| `MAIL_FROM` | Remitente de prueba. Por defecto `marketplace@example.invalid` |
| `MAIL_DEMO_TO` | Destinatario de prueba. Por defecto `qa-marketplace@example.invalid` |
| `MAIL_TIMEOUT_MS` | Espera máxima de la solicitud, por defecto 3000 ms |

El transporte local limita las direcciones a `.invalid` y requiere un entorno distinto de producción. Una falla o un timeout se reportan al operador. Mailpit puede haber aceptado el mensaje antes de una pérdida de respuesta, por lo que el script evita reenvíos automáticos.

Las pruebas simulan la consulta del detalle de Ventas y el sobre de H‑05. Cubren respuestas `CREADO` y `ANULADO`, lectura de otro pedido, consultas concurrentes del mismo `PAGADO`, repetición del mismo `eventId` de `DESPACHADO` y omisión de `ENTREGADO`. La deduplicación del ensayo vive en memoria por ejecución.

## Ensayo de entrega con Brevo

El adaptador usa `POST https://api.brevo.com/v3/smtp/email` por HTTPS. El cuerpo contiene remitente, destinatario, asunto, HTML y texto plano. La clave se envía en la cabecera `api-key`. [API de Brevo](https://developers.brevo.com/reference/send-transac-email)

| Variable | Configuración |
| --- | --- |
| `MAIL_PROVIDER` | `brevo` para el ensayo con Brevo. `mailpit` para la alternativa local. |
| `BREVO_ENABLED` | El adaptador exige el valor exacto `true` para enviar. El ejemplo queda en `false`. |
| `BREVO_API_KEY` | Obligatoria y sin valor por defecto. Inyectar la clave de QA en el entorno local y la clave independiente del servicio desde Render. |
| `BREVO_SENDER_EMAIL` | Obligatoria y sin valor por defecto. Usar la dirección verificada en Brevo. |
| `MAIL_DEMO_TO` | Buzón QA autorizado. Solo lo usa el runner de fixtures. |
| `MAIL_TIMEOUT_MS` | Opcional. Entero de 100 a 30 000 ms. Por defecto, 3000 ms. |

En la copia del Backend, con las dependencias de desarrollo instaladas, cargar estas variables en el entorno e iniciar el ensayo. Si se usa un `.env` local ignorado por Git, Node puede cargarlo directamente. Usar solo una de estas dos formas por corrida:

```bash
# Variables ya cargadas en el entorno del proceso
npm run mail:demo

# O tomar las variables del .env local
node --env-file=.env -r ts-node/register scripts/demo-commercial-mail.ts
```

La salida registra ambiente, hora UTC, estado y resultado. En un envío aceptado incluye el HTTP observado y `messageId`. Comprobar recepción en el buzón QA y en spam. Para desactivar Brevo, aplicar `BREVO_ENABLED=false` al entorno efectivo del proceso. Con `MAIL_PROVIDER=brevo`, cualquier valor distinto de `true` se rechaza antes de emitir la solicitud.

### Brevo con datos de prueba, 26 de noviembre de 2026

La prueba local usó los mismos fixtures de pedido y despacho y un buzón QA. La API real de Brevo aceptó ambos envíos. Hora de recepción de la respuesta en Lima (UTC−05:00):

| Caso | Hora | HTTP observado | ID devuelto por Brevo |
| --- | --- | --- | --- |
| C-001, consulta `PAGADO` | 00:25:24.015 | 201 | `<202611260525.30344937202@smtp-relay.mailin.fr>` |
| C-002, aviso `DESPACHADO` | 00:25:24.814 | 201 | `<202611260525.22205990788@smtp-relay.mailin.fr>` |

`ENTREGADO` se omitió. La primera corrida del día (00:11) obtuvo los IDs `<202611260511.31953027233@smtp-relay.mailin.fr>` y `<202611260511.18107084015@smtp-relay.mailin.fr>`. El script de esa corrida solo capturaba que la respuesta era 2xx. La prueba confirma la aceptación por el proveedor. Queda la verificación de recepción en el buzón y la integración de los disparadores en el despliegue.

## Diagnóstico y recuperación

| Resultado | Qué revisar |
| --- | --- |
| `BREVO_DISABLED` | El interruptor está apagado o no contiene `true`. En una prueba de apagado, este es el resultado esperado. |
| `BREVO_API_KEY_REQUIRED`, `BREVO_SENDER_REQUIRED`, `BREVO_RECIPIENT_INVALID` | Confirmar la presencia de la variable de entorno, la dirección verificada y el buzón QA. Mantener valores y destinatarios fuera de logs y evidencias compartidas. |
| `MAIL_TIMEOUT_INVALID` | Confirmar el rango de `MAIL_TIMEOUT_MS`. |
| `BREVO_HTTP_401` o `BREVO_HTTP_403` | Revisar la clave del entorno y las restricciones de la cuenta que aplica Brevo. El 401 por IP del ensayo anterior quedó superado para la prueba local del 26/11. |
| `BREVO_HTTP_429` o `BREVO_HTTP_5xx` | Registrar hora y estado, y revisar la cuota o disponibilidad del proveedor. El adaptador realiza un solo intento. |
| `BREVO_TIMEOUT`, `BREVO_UNAVAILABLE` o `BREVO_INVALID_RESPONSE` | La aceptación puede ser incierta. Correlacionar con el registro de Brevo antes de repetir para evitar duplicados. |
| HTTP 201 y `messageId` | Brevo aceptó la solicitud. Registrar si se recibió el mensaje y revisar su contenido en el buzón. |

Los errores HTTP y el timeout tienen pruebas con dobles. La aceptación HTTP 201 de la tabla anterior se observó contra Brevo con fixtures locales. La CI y los resultados del 26/11 corresponden al código de prueba publicado en [`fd87942`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/fd87942ffab31acd54770d94bd71684fad37685e).

## Señales y deduplicación para la integración

| Correo | Señal acordada | Datos para el render | Identidad de entrega propuesta |
| --- | --- | --- | --- |
| C-001 | La consulta de detalle de Ventas confirma `PAGADO` para el mismo pedido. | `orderId`, momento acreditado para la confirmación, total de la orden en PEN y líneas cuando estén disponibles en el snapshot autorizado. | Tipo de aviso y `orderId`, de forma que consultar de nuevo el mismo pedido no dispare un segundo correo. Leo debe confirmar la ruta o método, el contrato y el origen de la fecha. |
| C-002 | Webhook H-05 de Ventas con `data.publicStatus=DESPACHADO`. | `data.orderId`, `timestamp` del evento y `data.estimatedDeliveryDate` cuando esté disponible. El renderer recibe el tipo `SHIPMENT_UPDATE` y el estado `DESPACHADO`. | Tipo de aviso y `eventId`. El [inbox de #357](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/357) ya persiste el evento. El [borrador #365](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/365) crea `shipment_mail_notice` con referencia única por evento. |

El destinatario se resuelve a partir de una fuente autorizada vinculada al pedido. El DTO de detalle actual de Ventas carece de correo. La cola propuesta guarda el ID del evento sin destinatario. El registro persistente de intentos y el uso de la clave de entrega quedan pendientes de conectar con `NotificationDelivery`. La deduplicación del runner actual se limita a la sesión de prueba.

## Homologación C-001 en staging · 4 de diciembre de 2026

La [corrida C-001 de #162](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7423348009) usó el Preview `qa/c001-staging`, Backend `5daff653641b5e131ac4d8d21fc614946869413f` y Render deploy `dep-dc9f42nlot8c73c5f3g0`. Ventas simuló el pago: el pedido sintético `PED-2026-00116` quedó `PAGADO` por S/ 94,90, sin cobro real.

| Hora Lima | Observación | Identificador |
| --- | --- | --- |
| 15:12:03 | BFF recuperó la operación original, HTTP 200; Ventas confirmó `PAGADO`. | `requestId` `8af57e69-a37b-45cb-b872-f2d488c770d9` |
| 15:12:06 | Brevo aceptó el envío C-001, HTTP 201. | Entrega `ce5cd445-224d-45d6-9b9d-35d045d0fdb9` |
| 15:23:04 | Reconsulta del mismo checkout, HTTP 200; el buzón conservó un solo correo (conteo 1 → 1). | `requestId` `be1d386d-6b69-4e9e-9c21-54aac68eb745` |

El [informe con cuatro capturas saneadas](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/b46b0a6e24ce57d38f6b1430307ae30bb7160c62/docs/evidencias/H5/giuliano/2026-12-04-c001/README.md) documenta los requests y la recepción. Sebastian validó el escenario y el conteo 1 → 1 en [#162, comentario #7424032336](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7424032336). La pantalla de reconsulta rotulada «entorno local» se anota en el informe como discrepancia de interfaz; la evidencia de entorno procede del deploy y las trazas descritas, no de ese rótulo.

## Evidencia C-002 en Render · corte histórico

La [evidencia de #162, comentario #7204545580](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7204545580) registra `DESPACHADO` para `PED-2026-90001`: Brevo HTTP 201 a las 17:08:37 Lima y un solo mensaje en el buzón después de reenviar el mismo `eventId` a las 17:09:12. La conciliación posterior identifica que este resultado pertenece al corte `f17896d7ee24876ffd33db1bb7dd91d65623ed37` y no acredita el SHA live actual ([#162, comentario #7224416501](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7224416501)).

## Evidencia que falta del despliegue

- C-001 staging `PAGADO` y reconsulta sin duplicado ya están comprobados y validados por Sebastian; no repetir esa operación para actualizar la guía.
- C-002 tiene entrega/deduplicación histórica reportada, pero no se verificó que ese resultado corresponda al SHA live actual. La documentación no lo atribuye al despliegue de C-001 ni a un corte posterior.
- Los negativos/timeout de transporte en entorno autorizado, la revisión independiente de QA de seguridad y el cierre completo del contrato G-MAIL conservan su seguimiento en [BE #162](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162) y [BE #163](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/163). No se enviaron correos ni requests durante esta actualización.
- La ficha visual C-001 ya tiene el enlace verificable al frame [C-001 / Desktop / Principal](https://www.figma.com/design/k6JZRdgbO7YtZXeFqygE8p/Mockups?node-id=147-1262), y esta guía lo enlaza. Ese frame aún muestra `Creado`, mientras el disparador aceptado y la evidencia de staging de #162 son `PAGADO`; queda resolver esa discrepancia de diseño/copy sin editar Figma sin aprobación. En la página [Comunicaciones por correo](https://www.figma.com/design/k6JZRdgbO7YtZXeFqygE8p/Mockups?node-id=1-8) no se identificó un frame C-002, por lo que su referencia visual sigue pendiente. La recepción C-001 y la deduplicación 1→1 fueron validadas por Sebastian en [#162, comentario #7424032336](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7424032336); esto no resuelve por sí solo el entregable visual/documental de #164.
- La revisión independiente de esta guía corresponde a Sebastian. La nota local actualiza la trazabilidad/evidencia y no declara cerrados #162, #163, #164 o FE #82.

## C-001 desde checkout

El backend toma el destinatario de `contact.email`, ya validado en el DTO del checkout y enviado también a Ventas. Antes de llamar a Ventas, conserva ese correo cifrado y asociado al `checkoutOperationId` y al cliente, para que siga disponible si la confirmación de pago llega en una consulta posterior. No persiste el correo en texto plano.

Solo cuando G1 consulta a G5 y recibe `PAGADO` para el mismo `pedidoId`, una transacción cambia la operación `SUBMITTED → SUCCEEDED` y encola `ORDER_CONFIRMATION` con clave única `c001:<pedidoId>`. `ANULADO`, `CREADO`, una discrepancia de IDs o un timeout no producen correo. El worker envía al `contact.email` guardado; no hay destinatario ni operación QA fija.

| Variable | Uso |
| --- | --- |
| `C001_EMAIL_ENABLED` | `false` por defecto. Activar cuando Brevo y la clave estén configurados. Debe estar activo antes de enviar el pedido para conservar su destinatario. |
| `C001_EMAIL_ENCRYPTION_KEY` | Clave dedicada de 32 bytes en Base64 canónico. Guardar en el gestor de secretos y mantenerla estable para leer operaciones y entregas pendientes. |
| `BREVO_ENABLED`, `MAIL_PROVIDER`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` | Transporte de Brevo. Requiere `BREVO_ENABLED=true` y `MAIL_PROVIDER=brevo`. |
| `G1_WEB_ORIGIN` | Origen HTTPS usado para el enlace al pedido en el correo. |

Aplicar `20261203000100_checkout_confirmation_email` con el despliegue. La columna nueva es nullable para no bloquear operaciones existentes; las operaciones ya enviadas antes del cambio no tienen destinatario cifrado y no recibirán C-001 retroactivamente. Para la prueba productiva, introducir el buzón QA autorizado en el campo de correo del checkout. En el positivo comprobar el mismo `pedidoId`, `PAGADO`, una entrega `SENT` y recepción; en el negativo, `ANULADO` y cero entregas/correos. No registrar el correo ni datos personales en la evidencia.

La entrega usa cifrado AES-256-GCM, deduplicación por `pedidoId` y el worker reclama el intento antes de contactar Brevo. Si el resultado del proveedor es incierto, no se reintenta automáticamente para evitar duplicados; se concilia con Brevo antes de cualquier reenvío manual. Las pruebas PostgreSQL usan un doble de Brevo.

### Conciliar una respuesta perdida de C-001 (QA aislada, #165)

Un intento reclamado sin respuesta queda `PENDING`, con `attemptCount=1`, `lastAttemptAt` y sin recibo. Los nuevos envíos de C-001 llevan la etiqueta opaca `c001-<NotificationDelivery.id>` en el [POST de Brevo](https://developers.brevo.com/reference/send-transac-email), sin agregar datos de contacto ni de la orden a la etiqueta. El worker no vuelve a enviar ese intento.

El operador puede consultar una sola entrega ya intentada mediante el [registro de eventos de Brevo](https://developers.brevo.com/reference/get-email-event-report). En el entorno del proceso, usar `NODE_ENV=test`, `H3_ALLOW_TEST_DATABASE_WRITES=true`, `TEST_DATABASE_URL` de `marketplace_h3_test` desechable en loopback (distinta de `DATABASE_URL`), y sólo la cuenta de correo de QA autorizada (`MAIL_PROVIDER=brevo`, `BREVO_ENABLED=true`, clave de QA desde el canal seguro). No arranca el backend ni carga `.env` por su cuenta.

```sh
npm run mail:c001:reconcile:qa -- <delivery-id-qa>
```

- `reconciled`: un único registro `requests` con la misma etiqueta, fecha compatible con el intento y `messageId` válido. Se guarda el recibo y la hora local de conciliación en la misma fila (`SENT`); no hay otro `POST`, no se altera el pedido y no acredita recepción en el buzón.
- `unconfirmed` / `lookup_unavailable`: sin evidencia positiva, con varias coincidencias o con consulta fallida, la entrega sigue pendiente. No restablecer el contador ni reenviar. Los intentos anteriores al etiquetado no se pueden conciliar con este comando; tampoco se cambia su estado por ausencia de etiqueta o por expiración de los registros.
- `not_pending` / `contended`: no hay intento pendiente que coincida o otro proceso ya cambió la fila. No se sobrescribe un resultado existente. El comando sólo imprime el estado de la comprobación, sin recibos, destinatarios, cuerpos ni claves.

Validación de #165 con dobles: `npm run test:unit -- --runTestsByPath src/notifications/c001-email.service.spec.ts src/notifications/commercial-mail-delivery.spec.ts`. El doble acepta el `POST`, pierde la respuesta y posteriormente devuelve el registro por etiqueta: un `POST` total y un `GET` de conciliación. Esta prueba no habilita el proveedor ni sustituye la homologación de [Backend #167](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/167).
