# C-001 · Homologación en staging · 4 de diciembre de 2026

Ventas confirmó `PAGADO` para el pedido sintético `PED-2026-00116`, por S/ 94,90. Brevo aceptó el envío y se recibió un C-001 en el buzón QA. Al volver a consultar la misma operación del checkout, G1 devolvió `SUCCEEDED/PAGADO` y el buzón conservó un solo correo (`1 → 1`).

- Entorno: Preview de `qa/c001-staging` conectado al [Backend de staging](https://g1-marketplace-backend-staging.onrender.com). El parche de Frontend que permite configurar el método QA está en [`46ae7bc`](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/commit/46ae7bcfc3e63b40e71e30d171027abf30c30f0f).
- Backend: [`5daff65`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/5daff653641b5e131ac4d8d21fc614946869413f), [despliegue de staging](https://dashboard.render.com/web/srv-dc92ocgjo6nc73ba61q0/deploys/dep-dc9f42nlot8c73c5f3g0). `C001_EMAIL_ENABLED=true` y transporte Brevo.
- Ventas y Brevo se ejercitaron en staging. El pago fue simulado y no hubo cobro real. El caso valida la recepción de C-001 y la consulta sin reenvío para un pedido.

| Hora Lima | Hora UTC | Paso y comprobante |
| --- | --- | --- |
| 15:10:08 | 20:10:08 | `POST /api/v1/checkout/orders` devolvió `409 ORDER_CREATION_PENDING` tras 31,4 s. `requestId` `289eecfb-da94-431c-bf58-0f3f804a262e`. |
| 15:11:12 | 20:11:12 | Consulta de la operación original, HTTP `202`. `requestId` `735c04cd-de55-4df8-9199-3b750cf70fb5`. |
| 15:12:03 | 20:12:03 | Recuperación de la operación original, HTTP `200`. `requestId` `8af57e69-a37b-45cb-b872-f2d488c770d9`. Ventas confirmó `PAGADO`. |
| 15:12:06 | 20:12:06 | `C001EmailService` registró `sent`, HTTP `201` de Brevo, entrega interna `ce5cd445-224d-45d6-9b9d-35d045d0fdb9`. Se observó un correo en el buzón QA. |
| 15:15:45 | 20:15:45 | El enlace del correo abrió el detalle del mismo pedido. El `GET /api/v1/orders/:orderId` devolvió `200`. `requestId` `4933a8c8-0678-4339-969a-8abe958e6edc`. |
| 15:23:04 | 20:23:04 | `GET /api/v1/checkout/operations/:operationId` devolvió `200` para el mismo pedido `SUCCEEDED/PAGADO`. `requestId` `be1d386d-6b69-4e9e-9c21-54aac68eb745`. El conteo observado en el buzón se mantuvo en uno. |

El encabezado de la pantalla de reconsulta dice «entorno local». El `requestId` de esa consulta quedó registrado en el despliegue de staging. Los logs de `C001EmailService` muestran un evento de envío en la ventana revisada. Las capturas del correo muestran su contenido y el conteo del buzón fue verificado por Giuliano.

## Capturas

1. [C-001 recibido](01-c001-recibido.png).
2. [Detalle del pedido `PAGADO` desde el correo](02-detalle-pagado-desde-correo.png).
3. [Correo tras consultar el detalle](03-c001-tras-consultar-detalle.png).
4. [Reconsulta de la operación en `SUCCEEDED/PAGADO`](04-reconsulta-checkout-pagado.png).

La validación de los demás escenarios y del contrato G-MAIL se sigue en [Backend #162](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162).
