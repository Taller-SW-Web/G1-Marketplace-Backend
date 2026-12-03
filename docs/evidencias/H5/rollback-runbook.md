# Ensayo de rollback H5 · BE #289

**Registro parcial del ensayo realizado el 27/11/2026, hora Lima.** El comentario de BE #289 informa que Jim hizo Instant Rollback en Vercel y luego promovió nuevamente a `main` el despliegue asociado a FE #188. En Render, Jim realizó el rollback y regresó al corte actual; Andrés confirmó como estado final Live `bcac2f6` (Deploy #30). Este registro parcial no confirma el SHA intermedio del rollback ni relaciona cada comprobación `/health` con una fase. [BE #289](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/289)

**SHA final Live informado:** `bcac2f6` (Deploy #30). **SHA intermedio al que se hizo rollback:** pendiente de confirmar; no inferirlo del procedimiento previo ni de un corte anterior. La mención a `f17896d` en el procedimiento conservado abajo no se considera evidencia del SHA ejecutado en este ensayo. [Checklist del corte](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/23638be/docs/evidencias/H5/checklist-release.md)

### Verificaciones registradas

Andrés informó dos respuestas `/health` HTTP 200 con estado `UP`. La fuente no identifica a qué fase corresponde cada una ni el SHA activo en esos instantes; no se les asigna fase por inferencia.

| Fase | Hora Lima | SHA activo en esa comprobación | Resultado | `X-Request-Id` |
| --- | --- | --- | --- | --- |
| Sin asociar; pendiente de confirmar | 17:42:13 | No informado | HTTP 200, `UP` | `8b3e5052-b9e0-47bb-b393-5c8959dc1571` |
| Sin asociar; pendiente de confirmar | 18:07:45 | No informado | HTTP 200, `UP` | `900c3dc8-6e9d-43db-81e0-13d758c0a10a` |

Capturas de pantalla: pendientes de adjuntar. El comentario no documenta lecturas del pedido ni comprobaciones de variables; no se consideran verificadas aquí.

## Procedimiento original (referencia; no equivale al registro del ensayo)

Los horarios y pasos siguientes son el plan previo. El comentario de #289 confirma el rollback y el regreso, pero no permite completar todos los datos operativos.

1. **Antes.** En el entorno acordado, confirma que el SHA nuevo está **Live** y anota su enlace, el ajuste de Auto-Deploy y la línea base. Haz `GET /health` y lee `PED-2026-00092` por el BFF. Puedes usar **Mis pedidos** en Vercel con una sesión autorizada de la cuenta A. Registra hora, HTTP, estado y `requestId` si aparece. La referencia de la compra es `200` y `PAGADO`. Si la cuenta o el pedido no están disponibles, deja el motivo. [Compra de referencia](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/405)
2. **Rollback a la versión anterior (SHA de este ensayo pendiente de confirmar).** El procedimiento original indica **Manual Deploy → Deploy a specific commit** en Render y esperar **Live**. El issue no identifica el SHA intermedio ni confirma qué comprobación `/health` se hizo en esta fase. [Documentación de Render](https://render.com/docs/deploys)
3. **Regreso al corte actual.** El comentario de #289 informa que Jim volvió a desplegar el corte actual; Andrés confirmó como estado final Live `bcac2f6` (Deploy #30). No se registraron la hora ni el enlace de esta fase, el SHA activo durante cada comprobación `/health`, el estado de Auto-Deploy ni las lecturas del pedido o las variables. La hora límite de 10:15 pertenecía al plan previo y no describe el ensayo reportado.

**Comprobación en Render después de ambos redeploys.** `CHECKOUT_SALES_SOURCE=g5`, `CHECKOUT_ADDRESS_SOURCE=g7`, `ORDERS_SOURCE=real`, `G5_SALES_INTEGRATION_APPROVED=true`, `G5_CONTRACT_PRODUCT_FALLBACK_ENABLED=false`. Coteja también `CHECKOUT_G5_TEST_FIXTURE` y `PRODUCTOS_CLIENT_SECRET` con la configuración aprobada del corte. En la evidencia anota solo si se conservaron estos dos valores.

## Registro para completar

Entorno y URL del BFF __________ · SHA del deploy intermedio de rollback __________ · SHA del corte actual al regreso: `bcac2f6` (Deploy #30, estado final confirmado; hora de regreso pendiente)

| Fase | Hora Lima | SHA activo | HTTP `/health` | HTTP / estado del pedido | `requestId` | Variables | Enlace Render |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Antes | | | | | | | |
| Rollback en **Live** | | | | | | | |
| SHA nuevo en **Live** | | | | | | | |

Resultado del ensayo __________ · Estado final de Auto-Deploy __________ · Revisión de Jim __________
