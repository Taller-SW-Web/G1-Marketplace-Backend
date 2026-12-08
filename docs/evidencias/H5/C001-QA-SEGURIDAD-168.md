# Backend #168 — QA de seguridad de C‑001

Evidencia para revisión de [#168](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/168), sin cambios funcionales. Dependencias cerradas: FE #83 y Backend #165, #206 y #217. Corte: `develop` `d81391ef1fd1f50ffa4c4c3e451631830debca17` ([PR #533](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/533) fusionada).

## Negativos y revisión de código

| Criterio | Evidencia en QA aislada |
| --- | --- |
| Carrera en outbox y replay | Confirmaciones y trabajadores concurrentes producen una sola fila `NotificationDelivery` y un solo intento. Tras revertir un insert fallido, releer la misma operación recupera `SUCCEEDED/PAGADO` sin crear otro pedido ni duplicar el envío. Un pedido no pagado o con referencia distinta no genera entrega. |
| Destinatario cifrado y claves fuera del repo | La [implementación](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/d81391ef1fd1f50ffa4c4c3e451631830debca17/src/notifications/c001-email.service.ts) usa AES-256-GCM y liga el cifrado al titular y a la operación o pedido. La suite de C‑001 en PostgreSQL comprueba que el destinatario no está en claro y que una fila inválida se suprime sin enviarla. Las variables de clave en `.env.example` están sin valor y el control Gitleaks de CI pasó. No se auditó el almacén de secretos de producción. |
| Timeout / respuesta perdida | Con dobles se cubren el timeout del transporte sin reenvío, el `503` que deja `PENDING` con un solo intento y la pérdida de la respuesta tras la aceptación. Hubo 1 `POST` del intento original y 1 `GET` de conciliación, sin otro envío. Sólo se registra el recibo en la fila original, sin cambiar la orden. Coincidencias ausentes, ambiguas o inválidas no cambian el estado. El comando de QA rechaza una configuración de producción o una BD no local antes de conectar ([retest de #165](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/165#issuecomment-7468638499)). |

- Unitarias del flujo y transporte: `npm run test:unit -- --runTestsByPath src/notifications/c001-email.service.spec.ts src/notifications/commercial-mail-delivery.spec.ts`. Suite en PostgreSQL 16 desechable: `npm run test:ventas:webhook:postgres`, **25/25** entre C‑001 y H‑05 en [CI de #533](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47727046457/job/146327619089); el [job en `develop`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47727979569/job/146330553259) también pasó. Ventas y Brevo son dobles.

## Escaneos del SHA integrado

- [Security Gates](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47727979595): Semgrep (SAST), Gitleaks (código e historial) y npm audit/OSV (SCA y licencias) aprobaron sus umbrales en `develop`. Los reportes están archivados en el run; no se adjuntan salidas crudas a la issue.
- [OWASP ZAP](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47727979603): baseline y cinco contratos OpenAPI en modo seguro sobre G1 efímero en loopback. Los JSON no registran alertas altas. El baseline conserva tres avisos medios (CSP, anti-clickjacking y SRI); no se presentan como resueltos. Este escaneo no cubre el proveedor externo, la custodia de claves de producción ni un checkout con credenciales reales.

**Alcance para revisión de Diego:** QA de seguridad de G1. No acredita envío/recepción REAL, despliegue en producción ni liberación de `I-02` / `G-MAIL`; la homologación sigue en [#167](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/167#issuecomment-7468873897). No hubo pedidos, envíos ni escaneos nuevos para preparar esta evidencia.
