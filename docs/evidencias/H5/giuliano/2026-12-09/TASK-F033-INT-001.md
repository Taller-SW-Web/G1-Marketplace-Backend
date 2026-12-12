# TASK-F033-INT-001 — corte de integración G-MAIL

**Fecha:** 2026-12-09 · **Issue:** [Backend #162](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162)

Este registro consolida la evidencia publicada hasta el 4/12. No cambia el estado de #162 ni declara cerrado G-MAIL. No se ejecutaron pruebas, requests ni envíos para prepararlo.

## Contrato y configuración

- La especificación funcional [F-033](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/funcional/F-033-generar-plantilla-correo.md) está aprobada para planificación; eso no acredita el contrato completo de integración.
- La ficha [C-001](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/ui/comunicaciones/C-001-correo-confirmacion-pedido.md) conserva estado **En revisión**. Jim confirmó que se genera después de verificar `PAGADO` para el mismo pedido. La ficha aún deja decisiones de payload, copy/legal, recomendaciones, logo y proveedor/matriz de clientes abiertas.
- La ficha [C-002](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/ui/comunicaciones/C-002-correo-actualizacion-despacho.md) conserva estado **En revisión**. Ventas publicó H-05, pero siguen pendientes la entrega autenticada, reintentos y responsable de I-05; la lista final de estados/copy y el catálogo de incidencias también requieren decisión.
- Las credenciales, destinatarios y valores privados de configuración no se reproducen aquí. La configuración puntual de una ventana QA no equivale al cierre documentado de G-MAIL.

## Evidencia separada

| Nivel | Caso | Qué quedó observado | Límite |
|---|---|---|---|
| Local / mock | Mailpit, fixtures y CI de #352/#381 | Render HTML/texto y reglas de envío; tests de transporte usan dobles, incluidos HTTP de error y timeout simulado. | No es un envío real ni cierra la integración con señales de Ventas. [#163](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/163#issuecomment-7196541019) |
| Proveedor real con fixtures | Runner local, 26/11 | Brevo aceptó los dos fixtures con HTTP 201. | Prueba de aceptación del proveedor desde el runner; no demuestra el flujo de pedido/evento desplegado. [#164](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/164#issuecomment-7184289777) |
| Integración real C-001 | Staging, 4/12 | Ventas simuló el pago del pedido QA; se observó `PAGADO`, un correo recibido y una reconsulta de la misma operación sin segundo envío. Sebastián validó esta evidencia. | Positivo y deduplicación de C-001; no hubo cobro real. No cubre `ANULADO`, discrepancia de pedido, error del proveedor ni timeout autorizado. [Ejecución](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7423348009) · [Revisión](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7424032336) |
| Integración real C-002 | Render, 26/11 | Para `DESPACHADO`, Brevo devolvió HTTP 201; después de reenviar el mismo `eventId`, se confirmó un solo correo en el buzón QA. | Evidencia histórica del corte `f17896d7`; la revisión posterior no la atribuye al SHA live actual. No demuestra C-002 en el corte actual ni error/timeout autorizado. [Resultado](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7204545580) · [Alcance histórico](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7224416501) |

La guía reproducible de local/mock y el detalle de configuración sin valores secretos están en [G-MAIL-MAILPIT-LOCAL.md](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/develop/docs/evidencias/H5/G-MAIL-MAILPIT-LOCAL.md). La aceptación independiente del renderer de H5 en #161 no aprueba el contrato G-MAIL ni completa #162 ([revisión](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/161#issuecomment-7229196079)).

## Pendiente para liberar el gate

1. Publicar el contrato/configuración aprobados de G-MAIL: fuente y payload autorizados por C-001/C-002, autenticación, owner, entorno y comportamiento de reintento/conciliación.
2. Ejecutar en una ventana y entorno autorizados los negativos y el timeout de transporte, además del negativo de negocio C-001; adjuntar resultados sanitizados y distinguirlos de dobles/Mailpit.
3. Acreditar el SHA/configuración vigente para C-002 antes de atribuirle al corte actual el resultado histórico.
4. Completar la revisión aplicable de QA de seguridad en [Backend #163](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/163) y mantener la trazabilidad de documentación en [Backend #164](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/164).

Con la evidencia disponible hay positivos reales parciales para ambos flujos, pero no la matriz autorizada completa ni el cierre de contrato/configuración. #162 sigue **open / Bloqueado**.
