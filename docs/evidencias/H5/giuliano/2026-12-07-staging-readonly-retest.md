# Retest de solo lectura en staging — 7 de diciembre de 2026

Alcance: staging únicamente. No se cambiaron variables, configuración del servicio ni despliegues; se usó acceso temporal al Preview protegido y se revocó al terminar. No se envió correo, no se abrió el CTA y no se hicieron escrituras de datos.

## Backend de staging

- Render `g1-marketplace-backend-staging`, servicio `srv-dc92ocgjo6nc73ba61q0`. El SHA `83c132f69f7f0368da6d26d80c6a2524ff991d51` figura como `live`; el intento posterior del mismo SHA figura como `update_failed`.
- `GET /health` respondió HTTP `200`, `status: UP` y `database.connected: true` a las `2026-12-07T01:58:23Z`. El campo `environment` refleja `NODE_ENV=production`; el recurso consultado es el servicio Render de staging.
- `GET /internal/v1/notifications/render` respondió HTTP `404` y `Ruta no encontrada`. La ruta no está expuesta; no se enviaron cuerpos POST ni datos de plantilla.
- La respuesta de salud confirma disponibilidad en ese momento, pero no diagnostica el motivo del intento `update_failed`.

## Preview BFF de V-010

- El deployment Preview `qa/c001-staging`, SHA `46ae7bcfc3e63b40e71e30d171027abf30c30f0f`, estaba `READY`.
- Un GET anónimo a `/api/checkout/delivery-addresses` respondió HTTP `401`. No había sesión de aplicación en el navegador; este resultado confirma el control de acceso y no se interpreta como fallo del servicio de direcciones. La validación de V-010 con sesión QA contra el backend actual sigue pendiente.

## Inspección del correo C-001 recibido

- Se abrió en Gmail el mensaje existente de la corrida del 4 de diciembre, asociada en #162 al backend `5daff65`; no se repitió el envío. El asunto, el estado, la fecha, el resumen y la acción principal se leen en escritorio.
- A 390 px, el contenido y las celdas del resumen se recortan horizontalmente. El recurso del logo aparece como imagen no cargada y se muestra su texto alternativo. No se comprobó el estado HTTP del recurso y no se atribuye el fallo a SSO.
- Las capturas locales usadas para revisar el layout se eliminaron al cerrar la inspección; no se conservó el enlace de seguimiento ni se abrió el CTA. El mensaje inspeccionado es de un SHA histórico y no valida el código vigente en staging.

## Trabajo pendiente

- Repetir la revisión visual de escritorio y móvil después de desplegar la corrección de plantilla en staging.
- Comprobar el correo con recursos remotos disponibles y bloqueados, además de la parte de texto plano, sin reutilizar la operación C-001 ya contabilizada.
- Completar V-010 con una sesión QA autorizada y verificar estado vacío y reintento contra el SHA vigente de Render.
