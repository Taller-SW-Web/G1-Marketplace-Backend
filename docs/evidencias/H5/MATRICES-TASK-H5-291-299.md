# H5 · matrices de integración y trazabilidad (#291 / #299)

**Corte inicial:** 24/11/2026 · **Propósito:** plan verificable y estado offline. Las actualizaciones al final enlazan la evidencia posterior. Las celdas `LOCAL` y `PIN` conservan el alcance de sus pruebas.

## Fuentes fijadas y leyenda

| Módulo | Fuente revisada | Alcance local comprobable |
|---|---|---|
| G6 Productos y Ofertas | OpenAPI `0.7.0-rc.3`, repo de docs commit `40524e96c6973f84d74160076781702fe2a3da19`, blob `e094988f0f0d92a7a4241c1dc30a5e50d9ff709a` | Extracto offline #293 (6/6); adaptadores sintéticos locales separados para precio/disponibilidad (10/10). Pin/adaptadores no acreditan homologación, grants ni runtime G6. |
| G7 Seguridad y Usuarios | OpenAPI `1.0.0`, commit `1b8f2e35448075a6c396b70fdd4ec1d5b1aa9201` | Prism local y dobles HTTP de G1; no prueban JWT/grants, persistencia ni correo de G7. |
| G5 Ventas y Postventa | M1 OpenAPI `1.10.0` y M2 `1.6.0`, commit `95325de5b9b1db44fcfb92e945256b604f0a86f7` | Snapshot offline sanitizado #295; no compara upstream al ejecutar ni prueba adaptadores G1. |
| G2 Despacho y Entrega | Contrato Markdown fijado al commit `2bd99a23df22329d42ca9806b4debe9adcc05999` | Ya existen adaptadores `g2-shipping-quotes.provider.ts` y `g2-tracking.provider.ts` con specs `LOCAL`; no es OpenAPI y sigue pendiente homologación `REAL` (`#119` / `#298`). |

`LOCAL` = prueba solo con HTTP local/Prism/doble. `PIN` = aserción sobre snapshot estático; no es comportamiento. `BLOCKED` = sin adaptador/contrato estructurado o depende de coordinación externa. `NOT-COVERED` = caso válido aún sin test en el conjunto inspeccionado. `N/A` = no aplica semánticamente. `401/403` en una operación pública se marca `N/A`; no se extrapola de otra ruta. `REAL` = observado contra entorno desplegado/sandbox autorizado con SHA y traza.

## #291 · operación × caso

| Módulo / operación | Positivo | Vacío | 4xx | Timeout | 5xx | Duplicado | 401/403 | Test / límite |
|---|---|---|---|---|---|---|---|---|
| G6 `GET /categorias` y `GET /productos` (catálogo y búsqueda) | LOCAL | LOCAL | LOCAL: entrada 400 y proveedores 401/403 mapeados a 503 | LOCAL: búsqueda | LOCAL: 503 | N/A | LOCAL: rechazo técnico de proveedor, no autorización REAL | `test/catalog-g6-contract.e2e-spec.ts`; `test/catalog.e2e-spec.ts`. Solo simulador HTTP local; corrida Actions `#298` pendiente. |
| G6 `GET /productos/por-slug/{slug}` (detalle) | LOCAL + REAL parcial | N/A | LOCAL + REAL parcial: `404 SKU_NOT_AVAILABLE` en prod (`4ebc1ae`); payload inválido→502, slug inválido→400 | LOCAL: timeout proveedor→504 | LOCAL: 401 proveedor→503; 403 no cubierto | N/A | LOCAL (`client_credentials` opcional para catálogo) | `test/catalog-public-detail.e2e-spec.ts`; `src/catalog/real-wishlist-catalog.spec.ts`. En prod (`4ebc1ae` / `f123ce7`) se verificó carrito y wishlist contra G6. |
| G6 `GET /productos/{productoId}` | PIN + LOCAL | N/A | PIN: códigos declarados | LOCAL (wishlist timeout) | PIN: 500/503 declarados | N/A | PIN: 401/403 declarados | `test/g6-pinned-openapi.spec.ts`; `test/wishlist-g6.e2e-spec.ts`. |
| G6 `GET /precios/skus/{sku}` (precio) | PIN + LOCAL + REAL parcial | N/A | PIN + LOCAL: mapeos y precio expirado (409) | LOCAL: timeout a 504 acotado | LOCAL: error sintético | N/A | LOCAL: scope JWT estricto + `client_credentials` | `src/catalog/g6-commerce.adapter.spec.ts`, `src/checkout/external/g6-checkout.provider.spec.ts`, `src/orders/providers/g6-reorder-commerce.provider.spec.ts`, `test/wishlist-g6.e2e-spec.ts`. En prod `GET /api/wishlist` devolvió `200 OK` (`f123ce7`); falta corrida Actions `#298`. |
| G6 `GET /inventario/disponibilidad/comercial` | PIN + LOCAL + REAL parcial | N/A | PIN + LOCAL + REAL parcial (`404 SKU_NOT_AVAILABLE` en `MUL-43`, `4ebc1ae`) | LOCAL: timeout sin reintento | LOCAL: `INDETERMINADO` fail-closed | N/A | LOCAL: scopes de comercio | Mismas suites + `src/catalog/g6-availability.mapper.spec.ts`. Carrito/wishlist probados en prod; falta corrida Actions `#298`. |
| G6 `POST /api/v1/promociones/evaluar` | LOCAL | N/A | LOCAL: cupón inválido reintenta sin código | LOCAL: timeout→unavailable fail-closed | LOCAL: HTTP no-OK / totales inconsistentes | N/A | LOCAL: scope `promociones:evaluar` y gates | `src/checkout/external/g6-promotions.adapter.spec.ts`; `src/checkout/external/marketplace.gateway.g6.spec.ts`. Pendiente corrida `#102` / `#298`. |
| G7 `POST /auth/registro` | LOCAL | N/A | LOCAL: 409/422 de ejemplos Prism | NOT-COVERED | PIN/NOT-COVERED | LOCAL: 409 de contrato | N/A | `node --test test/g7-prism-contract.test.mjs`; `test/g7-integration-real.test.mjs`. |
| G7 `POST /auth/login` | LOCAL | N/A | LOCAL: 401 Prism | NOT-COVERED | PIN/NOT-COVERED | LOCAL: 401; 403 N/A | N/A | Misma suite Prism; no usa credenciales reales en CI. |
| G7 `POST /auth/otp/solicitar` | LOCAL | N/A | LOCAL: 429 Prism (`Retry-After`) | NOT-COVERED | PIN/NOT-COVERED | N/A | N/A | `test/g7-prism-contract.test.mjs`; `test/g7-integration-real.test.mjs`; falta corrida `429` en `#214`. |
| G7 `POST /auth/otp/verificar` | LOCAL | N/A | LOCAL: 401/410 Prism | NOT-COVERED | PIN/NOT-COVERED | LOCAL: 401; 403 N/A | N/A | Misma suite Prism; respuestas de ejemplo. |
| G7 `POST /auth/verificar-correo` | LOCAL: 204 | N/A | LOCAL: 410 expirado/usado | NOT-COVERED | PIN/NOT-COVERED | N/A | N/A | `test/g7-prism-contract.test.mjs`; no correo ni estado G7 persistido. |
| G7 `POST /auth/verificar-correo/reenviar` | LOCAL: 202 | N/A | LOCAL: 429 Prism | NOT-COVERED | PIN/NOT-COVERED | N/A | N/A | Misma suite; sin entrega real en CI. |
| G7 `POST /auth/refresh` / `POST /auth/logout` | LOCAL | LOCAL: logout 204 | LOCAL: refresh/logout 401 | NOT-COVERED | PIN/NOT-COVERED | LOCAL: reutilización Prism | LOCAL: 401 | Prism más `test/auth-g7.e2e-spec.ts`; `src/auth/g7-session.service.spec.ts`; reacciones `usuario.*` (`#316`) en `LOCAL` + Postgres 16. |
| G7 `POST /password/recuperar` / `POST /password/restablecer` | LOCAL | LOCAL: recuperación 202 neutral / reset 204 | LOCAL: 401/410/422/429 Prism | NOT-COVERED | PIN/NOT-COVERED | NOT-COVERED | N/A | Prism y `test/password-reset-g7.e2e-spec.ts`. |
| G7 `GET /auth/.well-known/jwks.json` | LOCAL + **REAL (`47727746407`)** | N/A | N/A | NOT-COVERED | LOCAL: 503 Prism | N/A | N/A | Suite Prism; corrida `REAL` (`scope=g7-jwks`, `#298`, `83c132f`) devolvió `200` en `364 ms` (`h5-298-e67ccf4f-50ad-439b-82bd-822d24d8b828`). G7 confirmó `kid` `mjorpqaOV8Yh3izXYLnfY2OnO3zBQe3DgH9dXrOXnjk`; **criterio de correlación G7 abierto/parcial** porque el eco de `X-Correlation-Id` sigue pendiente en `TEC-OBS #94` (`#298` permanece abierta). |
| G7 `GET /password/politica` | LOCAL | N/A | NOT-COVERED | NOT-COVERED | NOT-COVERED | N/A | N/A | Suite Prism valida solo respuesta positiva local. |
| G7 `POST /auth/token` / introspección | LOCAL + **REAL (`48227703402`)** | N/A | LOCAL: firma/grant inválido | LOCAL: presupuesto/deadline token | LOCAL: `Ocp-Apim-Subscription-Key` ausente | LOCAL: coalesce concurrente | LOCAL: scopes requeridos | `src/auth/g7.client.spec.ts`, `test/g7-introspection.e2e-spec.ts`, `g7-sales-token.provider.spec.ts`, `g7-dispatch-token.provider.spec.ts`. En `48227703402` (`09/12 04:20Z`), `POST /api/v1/auth/token` devolvió **`200 REAL`**. |
| G7 `GET /usuarios/{id}` | LOCAL | N/A | LOCAL: 401 Prism | NOT-COVERED | PIN/NOT-COVERED | N/A | LOCAL: 401; 403 no cubierto | Suite Prism; lectura REAL pendiente de cuentas QA G7. |
| G7 `GET`/`POST /usuarios/{id}/direcciones` | LOCAL (`GET` prod `200 []`) | LOCAL / REAL (`200 []`) | LOCAL: deadline/status mapeados | LOCAL: `ERR_CANCELED` → `504 SALES_TIMEOUT` | **BLOCKED en REAL**: `POST` dio `503 ADDRESS_SERVICE_UNAVAILABLE` (`06/12 05:32 UTC`) | N/A | BLOCKED en creación | `src/checkout/external/marketplace-gateway-address-deadline.spec.ts`. Bloquea `FE #102` y pedido propio de `FE #103`. |
| G5 M1 `POST /api/v1/pedidos` (crear/idempotencia) | PIN + LOCAL | N/A | PIN + LOCAL: `SALES_REQUEST_INVALID` / `409` idempotencia | LOCAL: `deadlineAt` + respuesta perdida sin reintento | PIN + LOCAL: `503` y `Retry-After` | PIN + LOCAL: `Idempotency-Key` UUID v4 | PIN + LOCAL: token técnico G7 | `src/checkout/external/g5-sales.provider.spec.ts`, `test/checkout-orders.integration-spec.ts`. Checkout `develop` tiene adapter; corrida `REAL` bloqueada por direcciones G7 (`#102`). |
| G5 M1 `GET /api/v1/pedidos/me` | PIN + LOCAL + **REAL** (`4ebc1ae`) | PIN + LOCAL | PIN + LOCAL: filtro inválido | LOCAL: timeout | PIN + LOCAL: `503` | N/A | PIN + LOCAL: bearer de usuario | `src/orders/providers/g5-orders.provider.spec.ts`. En producción `GET /api/orders/me` devolvió `200 REAL` (`06/12 04:22–04:28 UTC`). |
| G5 M1 `GET /api/v1/pedidos/{pedidoId}` | PIN + LOCAL + **REAL** (`200 PAGADO` titular en `00110`, `08/12 04:17Z`) | N/A | PIN + LOCAL + **REAL parcial** (`404 ORDER_NOT_FOUND` vía BFF en `4ebc1ae`) | LOCAL: timeout y `Retry-After` | PIN + LOCAL: error sintético | N/A | PIN + LOCAL + **REAL** (`401` directo, `403` no titular directo en `00110`, `08/12 04:17Z`, y `403` vía BFF) | `src/orders/providers/g5-orders.provider.spec.ts`, `g5-orders-provider.reorder.spec.ts`, `g5-sales.provider.spec.ts`. Corrida `REAL` en `#298` (`08/12 04:17:49.196Z`, `g1-298-7ee63d17-25ef-46f8-898b-f0e5321d26cf`) acreditó `200 PAGADO` (`886 ms`), `403` no titular y `401` sin token. |
| G5 M1 `POST /api/v1/webhooks/ventas/envios` → receptor G1 | **LOCAL + REAL** (`#320`); `DESPACHADO` aceptado al primer intento en `PED-2026-00127` ([FE #103](#resultado-de-fe-103-del-0812-utc)) | N/A | LOCAL: auth/schema inválidos (`test/shipment-webhook-correlation.e2e-spec.ts`) | **REAL + LOCAL**: timeout + reintento automático (`90012`) | **REAL + LOCAL**: `503 → 200` (`90013`) + PostgreSQL 16 (`prisma-shipment-event.sink.spec.ts`) | **REAL + LOCAL**: `200 outcome=duplicate` y 1 fila en `shipment_event_inbox` (`00109`, `06/12`) | **REAL + LOCAL**: `401 WEBHOOK_UNAUTHORIZED` (`26/11 16:26 UTC`) | `src/webhooks/ventas/shipment-webhook.spec.ts`, `prisma-shipment-event.sink.spec.ts`, `test/ventas-shipment-webhook.postgres.e2e-spec.ts`. Issue `#320` cerrada por `@saire22`. |
| G1 → Brevo · correo C-002 (`F-035`) | **REAL**: HTTP `201` de Brevo y recepción en buzón QA para `PED-2026-00127` | N/A | NOT-COVERED | NOT-COVERED | NOT-COVERED | NOT-COVERED para el correo | NOT-COVERED para este tramo | [Traza y extracto del correo](#resultado-de-fe-103-del-0812-utc). Apertura del enlace con sesión titular sin verificar. |
| G5 M2 `POST /api/v2/csat` | PIN (`BE #525` fusionada en `develop`) | N/A | PIN: `400`/`403`/`409`/`422` | BLOCKED en `REAL` (espera `#197`) | PIN | PIN: `409 CSAT_ALREADY_SUBMITTED` | PIN + autorización en G5 | `test/g5-pinned-openapi.spec.ts` en `develop`; implementación CSAT `O-009` fusionada en `develop` (`BE #525`, `b6c933e`) y publicada en APIM QA rev. 10; pendiente prueba integrada con pedido entregado en `#197`. |
| G2 `POST /api/v1/cotizaciones` | LOCAL + **REAL (`48227703402`)** | N/A (distritos cubiertos requeridos) | LOCAL: distritos no cubiertos / payload inválido | LOCAL: timeout proveedor | LOCAL: `503` → `G2_SHIPPING_PROVIDER_UNAVAILABLE` | N/A | LOCAL: fail-closed sin scope / fuera de checkout G6 (`G2_SHIPPING_AUTH_UNAVAILABLE`) | `src/checkout/external/g2-shipping-quotes.provider.spec.ts`. En `develop` (`f7e508f`), run `48227703402` (`09/12 04:20 UTC`) devolvió `200 EXACTA` (`PEN`, `costoEnvio=8`, `plazoEstimadoDiasHabiles=2`, `a171d2f3-fb22-4923-bf0b-1b199d1a987b`). |
| G2 `GET /api/v1/seguimientos/pedidos/{idPedido}` | LOCAL + **REAL parcial UI (`200` al cargar la ruta en `#103`)** | LOCAL: `404` sin despacho mapeado | LOCAL + **REAL** (`404 ORDER_NOT_FOUND` vía BFF, `4ebc1ae`) | LOCAL: error de red/timeout → `503 TRACKING_UNAVAILABLE` | LOCAL: contrato inválido / `5xx` | N/A | LOCAL + **REAL parcial** (`401`/`403 ORDERS_ACCESS_DENIED` vía BFF en `00109`, `4ebc1ae`) | `src/orders/providers/g2-tracking.provider.spec.ts`. Vista positiva como titular `NOT-COVERED` en la corrida de `00127`; falta corrida `#298`. [Alcance de FE #103](#resultado-de-fe-103-del-0812-utc). |
| G2 `POST /api/v1/integraciones/despachos/eventos` → G5 | **REAL parcial (`#320`, `PED-2026-00109`)**: el outbox registró ambos eventos como `ENVIADO` al primer intento (respuesta de clase 2xx) | N/A | NOT-COVERED | NOT-COVERED | NOT-COVERED | NOT-COVERED | NOT-COVERED | La coincidencia de `idEvento` entre el outbox de G2 y la recepción en G5 acredita continuidad del evento. El timeout, el `503 → 200` y el duplicado corresponden a la fila del webhook G5 → G1. Para este tramo no se crea consumidor ni webhook G1 directo desde G2. |

Los status `PIN` se contrastan solo en snapshot local. La prueba HTTP G6 usa un servidor local que devuelve respuestas sintéticas; Prism sirve ejemplos del contrato G7. Ninguno es un run REAL ni se usa para cerrar un gate externo.

## #299 · trazabilidad F ↔ test ↔ comando reproducible

Los comandos son recetas para reproducir pruebas locales, no identificadores de una ejecución nueva. `MOCK/LOCAL` describe su frontera. Los IDs no implementados conservan `—` y su bloqueo en lugar de heredar cobertura de una pantalla o contrato. Para una corrida registrada del corte de develop, véase [VERIFICACION-DEVELOP.md](VERIFICACION-DEVELOP.md); es una verificación histórica, no un run por fila ni del commit de esta rama.

| F | Funcionalidad | Test existente | Comando reproducible | Estado / traza |
|---|---|---|---|---|
| F-001 | Registro | `test/account-g7.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/account-g7.e2e-spec.ts` | LOCAL; no correo REAL. |
| F-002 | Inicio de sesión / MFA | `test/auth-g7.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/auth-g7.e2e-spec.ts` | LOCAL; sesión contra dobles. |
| F-003 | Cierre de sesión | `test/auth-g7.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/auth-g7.e2e-spec.ts` | LOCAL; no acredita revocación G7. |
| F-004 | Solicitud de recuperación | `test/recovery-qa.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/recovery-qa.e2e-spec.ts` | LOCAL; no correo REAL. |
| F-005 | Restablecimiento | `test/password-reset-g7.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/password-reset-g7.e2e-spec.ts` | LOCAL; tokens sintéticos. |
| F-006 | Inicio/categorías/destacados | `test/catalog.e2e-spec.ts`; `test/catalog-g6-contract.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/catalog.e2e-spec.ts test/catalog-g6-contract.e2e-spec.ts` | MOCK + HTTP local controlado; no deployment G6. |
| F-007 | Búsqueda | `test/catalog.e2e-spec.ts`; `test/catalog-g6-contract.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/catalog.e2e-spec.ts test/catalog-g6-contract.e2e-spec.ts` | MOCK + HTTP local; búsqueda vacía cubierta. |
| F-008 | Filtros | `test/catalog.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/catalog.e2e-spec.ts` | MOCK; contrato G1, no runtime G6. |
| F-009 | Ordenamiento | `test/catalog.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/catalog.e2e-spec.ts` | MOCK; contrato G1. |
| F-010 | Paginación | `test/catalog.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/catalog.e2e-spec.ts` | MOCK; incluye página vacía. |
| F-011 | Detalle de producto | `test/product-detail.e2e-spec.ts`; `test/catalog-public-detail.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/product-detail.e2e-spec.ts test/catalog-public-detail.e2e-spec.ts` | MOCK + doble HTTP local; no G6 desplegado. |
| F-012 | Precio/oferta | `test/product-commerce.e2e-spec.ts`; `test/openapi-contract.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/product-commerce.e2e-spec.ts test/openapi-contract.e2e-spec.ts` | BFF MOCK; el upstream G6 precio queda bloqueado. |
| F-013 | Variantes | `test/product-commerce.e2e-spec.ts`; `test/catalog-public-variants.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/product-commerce.e2e-spec.ts test/catalog-public-variants.e2e-spec.ts` | MOCK/HTTP local; sin afirmar adaptador REAL de variantes. |
| F-014 | Disponibilidad | `test/product-commerce.e2e-spec.ts`; `test/openapi-contract.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/product-commerce.e2e-spec.ts test/openapi-contract.e2e-spec.ts` | BFF MOCK; upstream G6 provisional, no recorrido REAL. |
| F-015 | Productos relacionados | `test/product-commerce.e2e-spec.ts`; `test/openapi-contract.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/product-commerce.e2e-spec.ts test/openapi-contract.e2e-spec.ts` | MOCK; no fuente REAL homologada. |
| F-016 | Agregar ítem al carrito | `test/cart.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/cart.e2e-spec.ts` | LOCAL con datos sintéticos. |
| F-017 | Cambiar cantidad | `test/cart.e2e-spec.ts`; `src/cart/cart.service.spec.ts` | `npm run test:e2e -- --runTestsByPath test/cart.e2e-spec.ts` | LOCAL; validación de cantidad y concurrencia propia. |
| F-018 | Quitar ítem | `src/cart/cart.service.spec.ts` | `npm run test:unit -- --runTestsByPath src/cart/cart.service.spec.ts` | Unit local; idempotencia propia, no servicio externo. |
| F-019 | Visualizar carrito | `test/cart.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/cart.e2e-spec.ts` | LOCAL; snapshot sintético. |
| F-020 | Fusionar carrito anónimo | `src/cart/cart.service.spec.ts` | `npm run test:unit -- --runTestsByPath src/cart/cart.service.spec.ts` | Unit local; no prueba recorrido de navegador/G7. |
| F-021 | Mover carrito a favoritos | `src/cart/cart.service.spec.ts` (`moveItemToWishlist`) | `npm run test:unit -- --runTestsByPath src/cart/cart.service.spec.ts` | Unit local; no HTTP E2E enlazada a F-021. `wishlist-handoff.integration-spec.ts` cubre la dirección contraria (favorito → carrito), no se atribuye a esta F. |
| F-022 | Dirección de envío | `test/checkout.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/checkout.e2e-spec.ts` | Doble/Prism local; G-ADDRESS REAL pendiente. |
| F-023 | Resumen/cotización de envío | `test/checkout.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/checkout.e2e-spec.ts` | MOCK; G2 cotización REAL pendiente. |
| F-024 | Cupón/promoción | `test/checkout.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/checkout.e2e-spec.ts` | MOCK; G6 beneficios REAL pendiente. |
| F-025 | Preparar pago / revalidar stock | `test/checkout.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/checkout.e2e-spec.ts` | MOCK/dobles; no cobra ni acredita reserva G6. Existe además una suite PostgreSQL opt-in, no ejecutada aquí. |
| F-026 | Crear orden | `test/checkout.e2e-spec.ts`; provider offline `g5-sales.provider.spec.ts` | `npm run test:e2e -- --runTestsByPath test/checkout.e2e-spec.ts` · provider en worktree #295: `npx jest --runInBand --runTestsByPath src/checkout/external/g5-sales.provider.spec.ts` | Checkout sigue MOCK/dobles y no llama al provider; suite de provider (5/5) usa servidor sintético. G5 REAL bloqueada por mapeo persistido/idempotencia. PostgreSQL opt-in no ejecutado. |
| F-027 | Confirmar orden | `test/checkout.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/checkout.e2e-spec.ts` | MOCK; éxito final requiere respuesta autoritativa G5. |
| F-028 | Historial de pedidos | `test/orders.e2e-spec.ts`; provider G5 M1 aislado | `npm run test:e2e -- --runTestsByPath test/orders.e2e-spec.ts` · ver además tests G5 en worktree #295 | MOCK por defecto; mapeo G5 preparado y probado con doble local, no acredita roles/datos ni ejecución REAL. |
| F-029 | Filtrar historial | — | — | GAP; no se encontró test/consumidor G5 en el backend actual. |
| F-030 | Detalle de pedido | — | — | BLOCKED; falta adaptador G5 M1.3. |
| F-031 | Reordenar compra | — | — | BLOCKED; falta recorrido/contrato de consumo G5 y su cobertura. |
| F-032 | Seguimiento de despacho | `src/orders/providers/g2-tracking.provider.spec.ts` | `npx jest --runInBand --runTestsByPath src/orders/providers/g2-tracking.provider.spec.ts` | LOCAL + REAL parcial vía BFF/UI. Positivo como titular sin verificar. [FE #103](#resultado-de-fe-103-del-0812-utc). |
| F-033 | Generar plantilla de correo | — | — | BLOCKED; no se afirma proveedor ni test de correo. |
| F-034 | Enviar confirmación asíncrona | — | — | BLOCKED; faltan contrato/canal acordados; no RabbitMQ. |
| F-035 | Actualización de despacho | `src/webhooks/ventas/shipment-webhook.spec.ts` | `npx jest --runInBand --runTestsByPath src/webhooks/ventas/shipment-webhook.spec.ts` | LOCAL + REAL para recepción del webhook y del correo C-002. Apertura del enlace con sesión titular sin verificar. [FE #103](#resultado-de-fe-103-del-0812-utc). |
| F-036 | Agregar favorito | `test/wishlist.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/wishlist.e2e-spec.ts` | LOCAL; no integración externa. |
| F-037 | Visualizar favoritos | `test/wishlist-handoff.integration-spec.ts` (lectura/listado; PostgreSQL opt-in) | `npm run test:integration` | LOCAL; requiere DB aislada y `H3_ALLOW_TEST_DATABASE_WRITES=true`. No se ejecutó ni se considera run de esta matriz. |
| F-038 | Quitar favorito | `test/wishlist.e2e-spec.ts` | `npm run test:e2e -- --runTestsByPath test/wishlist.e2e-spec.ts` | LOCAL; propiedad/idempotencia cubiertas. |
| F-039 | Mover favorito al carrito | — | — | GAP/BLOCKED; no declarar implementado el alcance original por el handoff actual. |
| F-040 | Evaluación post-entrega / CSAT | — | — | BLOCKED; falta adaptador G5 M2.7. |

### Correlación y criterio de run

- #291 y #299 permanecen abiertas hasta registrar los runs de integración y trazabilidad pendientes.

- El middleware `src/http/request-id.middleware.ts` conserva un `X-Request-Id` seguro o genera UUID y lo devuelve. Algunas suites comprueban además la cabecera y el paso `X-Correlation-Id` hacia el doble G6.
- `src/http/access-log.middleware.ts`, montado globalmente después del middleware de request-id, emite `http_access` al terminar cada respuesta con `requestId`, método, plantilla estática de ruta, status y duración. No registra URL cruda, query, cabeceras ni cuerpos. Las pruebas unitarias cubren plantilla, fallback, status y datos sensibles; `test/health.e2e-spec.ts` captura el evento desde `configureApp` para `/live` (200) y una ruta inexistente (404) con Supertest en proceso local. Es una comprobación `LOCAL` del logger, no un run de feature de negocio ni evidencia REAL.
- Esta instrumentación no crea runs para rutas no ejecutadas: F-029, F-030–F-034, F-039 y F-040 conservan sus estados GAP/BLOCKED. F-035 conserva una prueba LOCAL, pero la entrega REAL sigue BLOCKED. La trazabilidad completa F↔test↔run de #299 permanece parcial hasta registrar runs identificables para cada feature operativa y mantener explícitas las no cubiertas.
- Antes de declarar una fila corrida, registrar SHA de código, comando exacto, entorno LOCAL/MOCK o REAL, resultado/casos y run CI. Para REAL, agregar además autorización, proveedor/SHA y traza sanitizada. No guardar tokens, PII ni bodies reales.
- Ningún run de este documento habilita caché, activa adapters G5/G2, o autoriza G7, APIM, RabbitMQ o carga k6.

## Actualización del corte 24/11/2026

- Suites repetidas offline: `node --test scripts/h5-matrices.test.mjs` **2/2**; `node --test scripts/performance/k6/k6-static.test.mjs` **4/4** en la rama del PR #356; `npm run test:apim-policy` **6/6**; G6 pinned **6/6**; adaptadores G6 de precio/disponibilidad **10/10**; provider G5 M1 **5/5**, provider de historial **3/3**; receptor webhook **9/9**. Typechecks de los worktrees G5/G6/webhook pasan. Son verificaciones separadas con snapshots o dobles locales, no un run REAL conjunto.
- APIM: sigue pendiente decisión de header público `X-Request-Id` (BFF) frente a `X-Correlation-Id` (policy APIM/interfaz interna G1→G6). No se cambió el contrato, no se inventó alias y no se activó caché (`no-store`/TTL 0).
- RabbitMQ: análisis offline de `docs/checklists/H5-ASYNC-002-BLOQUEADO.md` confirma contrato borrador sin aceptación Marketplace, acuerdo de broker ausente y política de ack/retry/DLQ/idempotencia sin cerrar. No se añadieron dependencias, consumidor ni fixtures de tráfico.
- #301/#302: el test estático valida sintaxis, guardas loopback/IP literal, modo MOCK/opt-in, endpoints de lectura y umbrales p95 <800 ms / error <1%; no se ejecutó perfil k6. #306 requiere runner, entorno y ventana autorizados.
- #149: ocho capturas locales V-011–V-014 desktop/móvil documentadas en el worktree frontend; fixtures, sin backend/cobro. No alteran los estados REAL de las matrices.

## Cotejo de integraciones del 02/12/2026

| Issue | Operación y resultado observado | Entorno y referencia | Pendiente |
|---|---|---|---|
| [#298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298) | Los cuatro módulos permanecen **SIN EJECUTAR** en Actions. El runner se comprobó localmente, incluido el caso sin respuestas HTTP, que ahora conserva el reporte y devuelve exit 1. | Workflow activo en `main`, corte `79f7d50`. [Workflow y corridas](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/workflows/real-sandbox-integration.yml) · [Corte #471](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/471) | Confirmar casos, rutas, entornos y provisionamiento autorizado del runner por módulo. Un health o un rechazo sin JWT acreditan esos casos. Para una operación de negocio, registrar su resultado propio. |
| [#316](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/316) | Se cotejaron los nombres publicados por G7 y la cobertura local de `usuario.bloqueado`, `usuario.desactivado` y `usuario.roles_cambiados`. La prueba del servicio también conserva cobertura del alias anterior. | [Contrato de nombres confirmado por G7](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/316#issuecomment-7230871151) · [Implementación #389](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/389) | En QA, enlazar publicación, consumo, estado de sesión y efectos en carrito/favoritos según el evento. Comparar la cuenta intervenida con una cuenta de control y registrar el SHA desplegado. |
| [#320](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/320) | El receptor de Marketplace registró **503 → 200 y una fila** para el mismo evento de despacho. El duplicado explícito tiene cobertura local del receptor. | Evidencia de G1 en Render, deploy QA `dep-dc4sctl6e07s738fl4ag`, 27/11/2026. [Informe #435](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/e906e064462ae2520f2b95f737537f905d787f3f/docs/evidencias/H5/informe-po-392-27nov.md#32-reintento-idempotente-del-webhook-de-ventas) | Vincular Despacho, Ventas y Marketplace con la identidad del evento y el mapeo por intento. Adjuntar resultado de un duplicado explícito en el entorno acordado y constatar que deja un solo efecto. |

La traza de #320 corresponde al pedido de prueba `PED-2026-90013` y al evento `bd6997af-7e55-4211-a422-ded2f49b307a`. Cada intento tiene un identificador de correlación distinto en Marketplace. Se conservan los dos para que Ventas y Despacho puedan cotejarlos.

| Hora UTC | HTTP del receptor | Correlación registrada por Marketplace |
|---|---:|---|
| 18:13:17.856 | 503 | `5580e7a6-1d31-447d-8aa0-205d354b84c0` |
| 18:13:23.317 | 200 | `46afff8f-c550-426b-ba61-532791c2d9fd` |

La evidencia de #320 se puede vincular a [Frontend #103](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/103) cuando se observe el resultado del mismo evento en la interfaz. La recepción del correo F-035 y la prueba de F-034 de [Frontend #102](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/102) requieren evidencia del transporte correspondiente. #291 sigue abierta hasta incorporar los casos pendientes por operación, entorno y SHA.

Pruebas de Backend ejecutadas sobre la base `b77b757` más los cambios de este corte.

- Runner de #298 y estructura de la matriz, **8/8**. `node --test scripts/verify-real-sandboxes.test.mjs scripts/h5-matrices.test.mjs`.
- Eventos de #316, **31/31**. `npm run test:unit -- --runTestsByPath src/security-events/security-user-event.spec.ts src/security-events/security-user-reaction.service.spec.ts src/security-events/security-user-event-recovery.spec.ts`.
- Receptor HTTP de #320, **2/2**. `npm run test:e2e -- --runTestsByPath test/shipment-webhook-correlation.e2e-spec.ts`.

Las tres ejecuciones son locales. Usaron fixtures o dobles y no contactaron a los proveedores.

## Seguimiento de P2 del 05/12/2026

Cotejo en GitHub y revisión del código de `develop` en [`2fbbf9a`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/2fbbf9adf5665502881af156e86f41d78a219e2b).

| Issue | Estado de la evidencia | Dato que falta para incorporar el resultado a la matriz |
|---|---|---|
| [#298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298) | **SIN EJECUTAR** en Actions para G6, G7, G5 y G2. El workflow manual está en `main`. Cubre lectura de catálogo en G6, JWKS y rechazo sin JWT en G7, y disponibilidad y rechazo sin JWT en G5/G2. [Workflow](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/workflows/real-sandbox-integration.yml) | Empezar con el primer sandbox que se confirme. Registrar entorno, versión de contrato, operación, código HTTP e ID de correlación por caso. G5 y G2 requieren casos separados para acreditar sus operaciones de negocio. |
| [#316](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/316) | **LOCAL**. El preflight con PostgreSQL 16 en `a57035c` comprobó invalidación de sesiones, purga de los datos del titular, preservación del historial de checkout y aislamiento de la cuenta de control. Las unitarias cubren también baja y cambio de rol. [Preflight local](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/316#issuecomment-7206400461) | Evidencia de publicación desde G7, recepción en Marketplace y efecto observado por cada evento en el entorno de QA. |
| [#320](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/320) | **Cerrada** el 06/12/2026 a las 03:39:02 UTC. En `90013`, Ventas confirmó el reintento automático `503 → 200` con el mismo `eventId`. En `00109` se cotejó el recorrido **Despacho → Ventas → Marketplace**. El reenvío controlado obtuvo HTTP `200` con `outcome=duplicate` y el inbox conservó una fila. | [Evidencia de cierre revisada por Saire](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/320#issuecomment-7450862379). |

Validación de este corte en el entorno local con dobles. `node --test scripts/verify-real-sandboxes.test.mjs scripts/h5-matrices.test.mjs` pasó **8/8**.

### Cotejo de #320 con Ventas para el pedido de prueba PED-2026-90013

Horas del 27/11/2026 en UTC. Las llegadas a Ventas corresponden a la confirmación de Michael Orosco compartida por Diego. Los resultados de Marketplace se cotejaron con [el informe de #435](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/e906e064462ae2520f2b95f737537f905d787f3f/docs/evidencias/H5/informe-po-392-27nov.md#32-reintento-idempotente-del-webhook-de-ventas).

| Hora UTC | Tramo | Resultado |
|---|---|---|
| 18:13:15 | Despacho → Ventas | Ventas recibió `EN_CAMINO` (`e359d48f…`) y lo mapeó a `DESPACHADO`. |
| 18:13:17.856 | Ventas → Marketplace | El primer intento de `DESPACHADO` (`bd6997af-7e55-4211-a422-ded2f49b307a`) obtuvo `503`. |
| 18:13:23.317 | Ventas → Marketplace | Ventas reintentó automáticamente con el mismo `eventId`. Marketplace devolvió `200 accepted` y verificó una fila en el inbox. |
| 18:13:46 | Despacho → Ventas | Ventas recibió `ENTREGADO` (`95d8efef…`) y lo mapeó a `ENTREGADO`. |
| 18:13:49.187 | Ventas → Marketplace | `ENTREGADO` (`fec559bb-8d93-438f-9861-344b72be2275`) obtuvo `200 accepted` al primer intento. |

Para este pedido, el tramo Ventas → Marketplace se cotejó por `eventId` y hora. Los identificadores de correlación de la tabla del 02/12 son de Marketplace. Ventas incorporó su correlación por intento el 03/12 y señaló el caso `00109` como ejemplo posterior. Ventas confirmó que ninguno de los avisos se repitió después de ser aceptado.

### Cotejo de #320 entre Despacho, Ventas y Marketplace para el pedido PED-2026-00109

Horas del 04/12/2026 en UTC (03/12 en Lima). El cotejo usa el extracto sanitizado del outbox de G2 compartido por Michael Orosco, la recepción registrada por Ventas y los logs de aplicación de [Marketplace en Render](https://dashboard.render.com/web/srv-db05v0navr4c73e9mnug/logs). En el primer tramo, G2 y Ventas enlazan cada evento por su `idEvento`. En el segundo, Ventas y Marketplace coinciden por `eventId` y `correlationId`. Marketplace registró `shipment_webhook_processed`, `outcome=accepted` y un HTTP `200` en la ventana de cada aviso.

| Aviso | Outbox de Despacho | Recepción en Ventas | `eventId` de Ventas → Marketplace | `correlationId` del intento | Marketplace |
|---|---|---|---|---|---|
| `DESPACHADO` | `EN_CAMINO`, `b8c05a42-8798-4c03-a64e-215197c39d8e`. Generado 02:37:53, envío confirmado 02:38:14.93. | 02:38:14, mapeado a `DESPACHADO`. | `7912cb54-ac7e-43c0-9839-d497c6112804` | `g5-h05-0033e95e-dd09-4f11-af53-d72fdcf26e00` | Aceptado al primer intento, 02:38:15.752. |
| `ENTREGADO` | `ENTREGADO`, `ee874f04-1dae-4308-88c9-63b53d6d92ba`. Generado 02:44:06, envío confirmado 02:44:16.13. | 02:44:15, mapeado a `ENTREGADO`. | `20744c0c-05b2-415b-9a52-01b07b768c66` | `g5-h05-250bf0b6-b22e-4a6d-84f5-87c7790bb9cf` | Aceptado al primer intento, 02:44:20.137. |

El outbox de G2 dejó ambos eventos como `ENVIADO` al primer intento. Ese estado acredita una respuesta de la clase `2xx`. El outbox no guarda el código exacto ni envía una cabecera de correlación separada en este recorrido.

Ventas marca el aviso como entregado al recibir un `2xx`. Para la prueba pendiente, Jim autorizó usar el receptor desplegado con el acuerdo H-05 y un evento sintético ya aceptado. La prueba consiste en una sola repetición del mismo `eventId`, sin provocar fallos en Render. Michael opera la repetición desde Ventas si está disponible.

Antes de dar la señal de reenvío, confirmar el `eventId` sintético y verificar con una consulta de solo lectura que existe una fila para ese `event_id` en `shipment_event_inbox`. Después, registrar HTTP `200`, `duplicate: true`, `eventId`, `correlationId`, hora UTC y el conteo final. El resultado esperado es **1 fila antes y 1 después**. Saire revisa la evidencia para el cierre. [Cobertura local del duplicado](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/2fbbf9adf5665502881af156e86f41d78a219e2b/test/shipment-webhook-correlation.e2e-spec.ts#L74-L104)

Michael confirmó que el `PED-2026-00109` y el aviso `DESPACHADO` son sintéticos de QA. El pedido se creó con una cuenta de pruebas, pago simulado y despacho de prueba.

### Validación del duplicado de #320

Reenvío autorizado del aviso sintético ya aceptado `7912cb54-ac7e-43c0-9839-d497c6112804` al receptor de Marketplace desplegado en Render. Ventas programó un solo reenvío con el mismo evento y payload a las `01:45:44 UTC` del 06/12/2026. Las horas del reporte de Ventas se normalizaron desde GMT−5 y se cotejaron con [los logs del receptor](https://dashboard.render.com/web/srv-db05v0navr4c73e9mnug/logs).

| Hora UTC | Observación | Evidencia |
|---|---|---|
| 01:38:46.107 | Conteo previo de `shipment_event_inbox` filtrado por `event_id`. | **1 fila**, consulta de solo lectura en Render PostgreSQL. |
| 01:46:09 | Ventas reportó un primer intento sin respuesta. | `g5-h05-c7e40e09-436d-421d-bd96-e6d5f2700576`. Los logs de Marketplace consultados no contienen un procesamiento con ese ID. |
| 01:46:17.977 | Marketplace procesó el reintento automático con `outcome=duplicate`. El acceso HTTP se registró a las 01:46:17.978 con estado `200`. | `g5-h05-675a8b09-1b77-493c-993e-6feaef9895eb`. El código del receptor transforma ese resultado en `data.duplicate: true`. [Implementación del receptor](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/2fbbf9adf5665502881af156e86f41d78a219e2b/src/webhooks/ventas/shipment-webhook.service.ts#L69-L76) |
| 01:53:52.820 | Conteo posterior con el mismo filtro. | **1 fila**, consulta de solo lectura en Render PostgreSQL. |

Ventas confirmó la recepción del `2xx` del intento automático. El caso acredita la detección del duplicado y la persistencia de una sola fila para ese evento. [Evidencia y solicitud de revisión a Saire](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/320#issuecomment-7449561599)

### Evidencia complementaria para la revisión de #320

- **Despacho y Ventas.** Las tablas de `00109` y `90013` recogen los extractos sanitizados compartidos por Michael. Para `00109` constan la emisión en el outbox de Despacho, la recepción en Ventas y la aceptación en Marketplace. En Despacho → Ventas el identificador común es `idEvento`. En Ventas → Marketplace coincide el par `eventId` y `correlationId` de cada aviso desde el 03/12.
- **Dos correlaciones para el reintento del 27/11.** El `503` quedó con `5580e7a6-1d31-447d-8aa0-205d354b84c0` y el `200` con `46afff8f-c550-426b-ba61-532791c2d9fd`. Son identificadores de Marketplace para dos solicitudes distintas. Se enlazan por el mismo `eventId` `bd6997af-7e55-4211-a422-ded2f49b307a`, el pedido de prueba y la secuencia UTC confirmada por Ventas. Ventas aún no registraba una correlación por intento en ese corte. [Informe de #435](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/e906e064462ae2520f2b95f737537f905d787f3f/docs/evidencias/H5/informe-po-392-27nov.md#32-reintento-idempotente-del-webhook-de-ventas)
- **Negativo en el receptor desplegado.** El 26/11 a las 16:26 UTC, el control con credencial ausente o incorrecta devolvió `401 WEBHOOK_UNAUTHORIZED` y no creó filas. Request IDs `09bc0254-3a0f-409b-8317-a6509fd603c6` y `440ac45f-452b-402d-a545-7152840cdf31`. El `400` con un mensaje inválido tiene cobertura E2E local. [Registro primario de #318](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/318#issuecomment-7202913749) · [Prueba local de negativo](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/2fbbf9adf5665502881af156e86f41d78a219e2b/test/shipment-webhook-correlation.e2e-spec.ts#L107-L130)
- **Timeout y recuperación en integración.** El 26/11 Ventas reportó que el primer intento agotó el tiempo de espera y que el reintento automático entregó los eventos. Marketplace verificó siete eventos únicos en el inbox. El 27/11, para `PED-2026-90012`, el primer intento quedó sin respuesta a las 05:32:08 UTC y el reintento a las 05:32:20 UTC con el mismo `eventId` dejó una fila. Son observaciones del entorno desplegado. Una prueba con un umbral de timeout inducido y medido requeriría un escenario separado. [Timeout reportado en #318](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/318#issuecomment-7202913749) · [Traza de #435](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/e906e064462ae2520f2b95f737537f905d787f3f/docs/evidencias/H5/informe-po-392-27nov.md#32-reintento-idempotente-del-webhook-de-ventas)

### Insumos de G5 para checkout, evaluación postentrega y lectura de pedidos

Fuente de las trazas y condiciones de G5: respuesta de Michael Orosco compartida por Diego. Los pedidos y pagos de los casos descritos son de prueba.

| Issue | Evidencia o insumo confirmado | Siguiente verificación de G1 |
|---|---|---|
| [Frontend #102](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/102) | El 04/12/2026 en UTC, Ventas registró `PED-2026-00110` como `CREADO` a las 02:10:39 y `PAGADO` a las 02:10:45. Pago simulado confirmado, S/ 94.90. El mismo pedido y total figuran en la UI de Marketplace. Para `PED-2026-00115`, Ventas registró `CREADO` a las 02:35:23 y `ANULADO` a las 02:35:28 por `PAGO_NO_COMPLETADO`, con pago rechazado. [Evidencia de UI y logs](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/69#issuecomment-7417836903) | Incorporar los casos de éxito y rechazo. Completar el recorrido asignado con cupón, doble clic, timeout, recuperación y F-034 asíncrona. |
| [Backend #197](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/197) | G5 confirmó que `PED-2026-00109` quedó `ENTREGADO` y sigue sin CSAT en Postventa. Su API usa `POST /api/v2/csat` y el segundo envío devuelve `409 CSAT_ALREADY_SUBMITTED`. En `90013` ya se observó ese rechazo tras registrar puntaje 5. | La consulta de solo lectura a G1 no encontró un prompt del `00109` en `post_delivery_prompts`. Verificar cómo se habilita el prompt antes de probar desde Marketplace. Una llamada directa a Postventa cubre solo el caso del proveedor. Michael puede verificar el registro después de la prueba. |
| [Backend #298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298) | G5 autorizó `GET /api/v1/pedidos/PED-2026-00110` en `https://g5-api-gateway.onrender.com` con el token de la cuenta QA A de G7. Se espera `200 PAGADO` para la titular, `403` con otra cuenta y `401` sin token. G5 usa su Render compartido con pedidos sintéticos. | El runner vigente de G5 cubre disponibilidad y rechazo sin JWT. La lectura funcional autorizada requiere una ejecución específica y su propio reporte con entorno, SHA, HTTP y correlación. |

**Comprobación REAL de G5 sin token, 06/12/2026 04:02:44 UTC.** Una llamada directa al GET autorizado del pedido sintético `00110` devolvió `401 Unauthorized`. La respuesta incluyó el mismo `X-Correlation-Id` enviado, `g1-298-5ae65e16-b6d1-44db-be1f-cb2cef0228e4`. Quedan por ejecutar los casos autenticados `200 PAGADO` y `403` y la corrida en Actions.

### Corte actualizado de despliegues y P2 del 06/12/2026

Actualización tras los cortes en [`984caaa`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/984caaa) (`develop`, PR #523), [`d89622c`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/d89622c) (`main`, PR #524), [`f123ce7`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/f123ce7) (PR #522 en Render `dep-dcaesk3rjlhs739ofef0`) y Frontend `main` [`4ebc1ae`](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/commit/4ebc1aedee88f4c4ce0633ebd207d296db61efe1) (`https://g1-marketplace-frontend.vercel.app`):

| Tramo / Issue | Estado al 06/12/2026 | Evidencia observada / límite |
|---|---|---|
| [BE #320](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/320) (`F-035`) | **Cerrada (REAL parcial en webhook)** | Acreditados `DESPACHADO` / `ENTREGADO` en `00109`, reintento `503 → 200` en `90013`, duplicado `200` (`outcome=duplicate`, 1 fila en inbox) y `401 WEBHOOK_UNAUTHORIZED`. |
| [FE #103](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/103) (`F-032` / `F-035`) | **REAL parcial en despliegue** (`05:43 UTC`) | En `4ebc1ae` + `f123ce7`: `GET /api/orders/PED-2026-00109/tracking` devolvió `401` sin sesión, `403 ORDERS_ACCESS_DENIED` con cuenta no titular, `404 ORDER_NOT_FOUND` para pedido inexistente y `200` en `/mis-pedidos/PED-2026-00109/seguimiento`. Quedan pendientes el positivo titular UI de `F-032` y la captura de buzón de `F-035`. |
| [BE #214](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/214) / `F-016`, `F-020`, `F-021`, `F-028`, `F-036`–`F-039` | **REAL parcial en producción** (actualizado `08/12 UTC`) | En `4ebc1ae`/`f123ce7` (`06/12`): carrito, fusión, `move-to-wishlist`, `GET /api/orders/me` y `GET /api/wishlist`. En `df8bd04`/`52fb4a4` (`08/12`): **`429 RATE_LIMITED`** (`15:02:36.842Z`), **Favoritos `F-036`–`F-038` con A/B, móvil, `Deshacer` limpio y `401`** y **`F-039` (`200` simple, `422` variante y `401`)** tras habilitar `H3_WISHLIST_CART_ENABLED=true` ([acta](diego/QA-PROD-214-FAVORITOS-AB-429.md)). Pendientes: validar en producción el selector modal de `FE #252` al promover `FE PR #253` y completar `F-040` (`BE PR #525` + prompt QA). Por ello `BE #214` permanece abierta. |
| [FE #102](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/102) (`F-022`–`F-027`, `F-034`) | **BLOCKED en alta de dirección G7** (`05:32 UTC`) | En producción (`4ebc1ae`), `GET /api/checkout/delivery-addresses` devolvió `200 []`, pero `POST /api/checkout/delivery-addresses` devolvió `503 ADDRESS_SERVICE_UNAVAILABLE` hacia G7, bloqueando la creación de pedido propio para el E2E de checkout/F-034 y para generar pedido propio en FE #103. |
| [BE #298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298) y [BE #316](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/316) | **BLOCKED por coordinación externa** | `#298` tiene `401 Unauthorized` directo en `00110` (`G5`), pero `200`/`403` de G5, el JWKS de G7 en Actions y las reacciones `usuario.*` de `#316` siguen pendientes de URLs, secretos y ventana de G7/sandboxes. |

### Complemento del 06/12 · #291, paso 3

Producción: Frontend `4ebc1ae` → APIM `/v1` → Backend `d89622c`. Complemento del seguimiento de QA del 06/12.

| Operación | Resultado y evidencia | Pendiente |
|---|---|---|
| G7 · Lectura de direcciones en checkout (#102) | **REAL**. `GET /api/v1/checkout/delivery-addresses` → `200` con una dirección guardada. Request ID `f0b93346-f987-4964-8e3b-7d9f133ad844`. | El `503 ADDRESS_SERVICE_UNAVAILABLE` del alta sigue documentado como bloqueo del POST. La lectura permitió continuar la prueba con una dirección existente. |
| G6/G2 · Cotización (#102) | **REAL** vía BFF. `POST /api/v1/checkout/quotes` → `200`, S/ 79.90 de subtotal y S/ 8.00 de envío, total S/ 87.90. Request ID `2db93bce-86f2-45cd-8969-7f27ec016724`. | La homologación directa por módulo de #298 requiere su propia corrida. |
| G6 · Cupón (#102) | **REAL parcial vía API**. A las 19:35–19:45 UTC, `POST /api/v1/checkout/benefits` → `200` con `SAVE20` sin aplicar y total de S/ 87.90 (request ID `c0f28fd8-878b-4a52-8edf-da125aa45b28`). [Reporte de FE #102](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/102#issuecomment-7463243858). | Adjuntar la traza sanitizada del cupón aplicado antes de acreditarlo. Faltan la captura del resumen, doble clic, timeout y recuperación, y correo F‑034. |
| G5 · Estado de pedidos (#102) | **REAL vía UI**. Los pedidos sintéticos `00110 PAGADO` y `00115 ANULADO` coinciden con la traza previa de Ventas. | El E2E de creación y el GET directo del titular de #298 siguen pendientes. |
| G2/G5 · Seguimiento (#103) | **REAL parcial en despliegue**. Controles publicados: `401` sin sesión, `403 ORDERS_ACCESS_DENIED`, `404 ORDER_NOT_FOUND` y `200` al cargar la ruta de seguimiento. [FE #103](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/103). | Adjuntar la traza sanitizada de `202 TRACKING_NOT_READY` antes de acreditarlo. Faltan el positivo con un pedido despachado y la verificación del correo F‑035. |

La inspección de Leo confirmó que checkout y pedidos heredan el timeout predeterminado de `forward-request` en APIM rev4. La inspección acredita la configuración de APIM; el timeout E2E requiere ejecutar la prueba controlada de #102.

### Complemento del 08/12 UTC (07/12 Lima) · #316 reacciones asíncronas REAL

Ventana coordinada con G7 sobre `g1-marketplace-backend` en producción (`dff3886`, incluye [PR #534](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/534) y [PR #536](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/536), único consumidor activo en CloudAMQP). Ver detalle sanitizado en [evidencia REAL de #316](diego/TASK-H5-ASYNC-004-REACCIONES-REAL.md).

| Issue / caso | Estado al 08/12 UTC | Evidencia observada / límite |
|---|---|---|
| [BE #316](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/316) (`usuario.roles_cambiados`, `usuario.bloqueado`, `usuario.desbloqueado`, `usuario.desactivado`, `usuario.reactivado`) | **REAL (en ventana coordinada)** | Tras confirmar conexión con `usuario.creado` (`71cec279-9f41-4cf2-adc2-a19bd786aec0`), G7 emitió sobre **Cuenta C** `286a283c-5d46-4e21-b657-00dacae18afc` (`roles_cambiados` → `ROLE_CHANGED`, `1/1/1 → 0/0/0`), `c634d148-0c26-4ba7-bcb6-73124953b7a5` (`bloqueado` → `BLOCKED`, `1/1/1 → 0/0/0`), `05d9e024-f63d-434f-9ac2-fd71d8460774` (`desbloqueado` → `ACTIVE`), `0fe821ef-93fa-483b-badf-148302ffb4fa` (`desactivado` → `DEACTIVATED`, `1/1/1 → 0/0/0`) y `4a0b17f3-e4d2-4c19-bcdb-11dbb07f405b` (`reactivado` → `ACTIVE`). **Cuenta B** (control) permaneció intacta en todos los pasos (`0` filas en `security_user_states`). Límite: ventana temporal con G7 apuntando al broker aislado de G1 (revertida al cierre); preservación de `checkout_operations` y carrera concurrente `stale` cubiertas en PostgreSQL 16 desechable (`PR #534`). |

### Complemento del 08/12 UTC · `#214` (`429`), `#298` (`G7 JWKS`/`G5`) y Favoritos A/B (`F-036`–`F-039`)

Actualización en producción (`FE df8bd04` → `BE 52fb4a4` / `dep-dcbp49b1i5ls73c47io0`). Ver detalle sanitizado en [acta `08/12`](diego/QA-PROD-214-FAVORITOS-AB-429.md).

| Issue / caso | Estado al 08/12 UTC | Evidencia observada / límite |
|---|---|---|
| [BE #214](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/214) · OWASP A07 (`429`) y usuarios A/B | **REAL (en revisión de cierre)** | `POST /api/v1/auth/login` con correo sintético: 5× `401` seguidos por **`429 RATE_LIMITED`** en `1 ms` (`15:02:36.842Z`, `requestId: 8bc798b3-4b9d-43b6-8267-12061d1a977c`). Aislamiento A/B acreditado en `/favoritos` (`15:17–15:18Z`). Quedan vinculados los resultados `REAL` de `#298` y `#316`. |
| `F-036`, `F-037`, `F-038` (Favoritos en prod) | **REAL parcial (A/B, Deshacer y `401`)** | Verificados vacío (`d70332d2-...`), alta `201` (`e005da30-...`), móvil responsive, aislamiento **A/B** (`d6c3e0b8-...` / `e91b7858-...`), traza limpia **F‑038** (ítem existente `681d6769-...` → `DELETE 204` `bd928b4b-...` → **Deshacer** `POST 201` `96f86982-...` → `GET 200` `fb7ab59e-...`) y controles **`401`** sin sesión (`6cb9bd38-...`, `fef9fe79-...`, `b0e5f0be-...`). Timeouts/5xx G6 cubiertos en CI (`BE #478`/`FE #218`). |
| `F-039` (Mover favorito al carrito) | **REAL parcial (`200`, `422` y `401`)** | Habilitado `H3_WISHLIST_CART_ENABLED=true` en Vercel Production: verificado **`200 OK`** en producto simple (`adidas Messi Club`, `c3f0ccc2-ab97-4f90-8b1c-8fe03efe3c56`), **`422`** en multivariante (`7d4b1c7e-...`) y **`401`** sin sesión (`30753ffc-...`), conservando el favorito. Modal selector de variantes (`FE PR #252`) pendiente de promover `FE PR #253` a `main`. |
| [BE #298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298) (`G7`, `G5`, `G6`, `G2`) | **REAL parcial / abierta por eco G7 (`TEC-OBS #94`)** | G7 JWKS `200` ([47727746407](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47727746407), `364 ms`), G7 `POST /api/v1/auth/token` `200`, G5 `00110` manual (`200 PAGADO`/`403`/`401`), G6 promociones `200` y G2 cotización `200` ([48227703402](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48227703402)). **Se mantiene `#298` abierta** hasta resolver el eco de correlación de G7 en `TEC-OBS #94`. Ver detalle del `09/12 UTC` abajo. |

### Complemento del 09/12 UTC · Cierre de integración REAL #298 (G2, G5, G6 y G7)

Evidencia consolidada en [`#298#issuecomment-7540252848`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298#issuecomment-7540252848) y [`#291#issuecomment-7540253267`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/291#issuecomment-7540253267) sobre `develop` (`f7e508f`, PR `#558` fusionada):

| Módulo | Origen | Operación / resultado | Hora UTC | Correlación / traza |
|---|---|---|---|---|
| **G2 · Despacho** | Actions (`48227703402`) | `POST /api/v1/cotizaciones` (`Breña`) → **`200`**, `EXACTA`, `PEN`, `costoEnvio=8`, `plazoEstimadoDiasHabiles=2` (`2171 ms`). | `04:20:26.031Z` | `a171d2f3-fb22-4923-bf0b-1b199d1a987b` (devuelta). Intentos previos aclarados: timeout `20 s` por arranque en frío en `48120459726` (`0da15a3a-...`), `502` en `48226259786` (`3e9fba1a-...`) y `503` en `48227139134` (`2c8e8a77-...`). |
| **G6 · Productos** | Actions (`48227703402`) | `GET /api/v1/promociones?canal=MARKETPLACE&vigentes=true` → **`200`**, `itemCount=1` (`1627 ms`). | `04:20:28.202Z` | `07dad789-2a82-4528-89a0-850d26960af4` (devuelta). También pasó en `48120459726` (`69eece4e-...`). |
| **G7 · Seguridad** | Actions (`47727746407` / `48227703402`) | `GET /seguridad/v1/auth/.well-known/jwks.json` → **`200`** (`364 ms`) y `POST /api/v1/auth/token` → **`200`**. | `07/12 01:15Z` / `09/12 04:20Z` | `h5-298-e67ccf4f-50ad-439b-82bd-822d24d8b828`. G7 confirmó `kid` `mjorpqaOV8Yh3izXYLnfY2OnO3zBQe3DgH9dXrOXnjk`; **criterio de correlación G7:** el endpoint respondió `200` con `kid` válido, pero el eco de `X-Correlation-Id` por parte de G7 sigue pendiente en `TEC-OBS #94` (por ello `#298` permanece abierta). |
| **G5 · Ventas** | Corridas manuales | `GET /api/v1/pedidos/me` (`200`) y `GET /api/v1/pedidos/PED-2026-00110` (`200 PAGADO` titular `886 ms`, `403` no titular, `401` sin token). | `08/12 04:17:49.196Z` | `g1-298-7ee63d17-25ef-46f8-898b-f0e5321d26cf` (devuelta). |

### Resultado de FE #103 del 08/12 UTC

[Frontend #103](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/103) cerró como completada el 09/12 a las `00:32:50 UTC`. El pedido `PED-2026-00127` se creó desde el Preview de QA con pago simulado. H-05 y C-002 se probaron en producción, donde apunta el receptor único de G5. [Evidencia publicada en la issue](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/103#issuecomment-7534996770).

| Tramo / caso | Estado | Evidencia y alcance |
|---|---|---|
| G5 → G1 · H-05 `DESPACHADO` | **REAL** | G5 generó el aviso a las `18:53:21 UTC`. Render registró `shipment_webhook_processed`, `outcome=accepted`, a las `18:53:22 UTC`, en el primer intento. `eventId` `5d3ce8ec-0138-425c-8105-cde4df8a1208`; `correlationId` `g5-h05-e719001e-235a-4e28-b32a-10fdae2828e4`. El timeout, reintento, duplicado y negativo del webhook conservan la evidencia separada de [BE #320](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/320#issuecomment-7450862379). |
| G1 → Brevo → buzón QA · F-035 | **REAL para recepción** | Para el mismo evento, `C002QaWorker` registró `sent` y Brevo respondió `201` a las `18:53:24 UTC`. La captura del buzón muestra el pedido `PED-2026-00127`, el estado «Despachado», la actualización a la 1:53 p. m. de Lima y el botón «Ver seguimiento». El extracto sanitizado está en el comentario de QA. |
| F-032 · seguimiento como titular | **REAL parcial para controles previos; `NOT-COVERED` para el positivo de `00127`** | Se conservan `401`, `403`, `404` y `200` al cargar la ruta del [corte anterior](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/103#issuecomment-7452492972). La cuenta titular de `00127` quedó desactivada y la vista positiva con estado `DESPACHADO` quedó sin verificar. El `202 TRACKING_NOT_READY` queda fuera de la evidencia acreditada de este corte. |
| F-035 · apertura del enlace | **`NOT-COVERED`** | Se observó el botón en el correo. La apertura y el destino con sesión titular quedaron sin verificar por la desactivación de la cuenta. |

Las filas de `#291` y `#299` conservan el estado de cada caso según su evidencia. La recepción del correo y el cierre de FE #103 mantienen los límites de UI documentados arriba.
