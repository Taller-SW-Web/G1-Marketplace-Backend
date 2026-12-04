# Evidencia — `TASK-TRANS-S03-OPS-002` (BE #217): Checkout/Idempotencia, Seguridad Token Titular/Técnico, CORS/CSRF, Carga/Umbrales y Traza Asíncrona

**Responsable:** @andreus710 (Andres Morales) · **Revisor:** @LeonidasGarcia (Leonidas Garcia)  
**Repositorio:** `Taller-SW-Web/G1-Marketplace-Backend` · **Fecha de verificación en vivo:** `2026-12-01T19:56:36Z` (14:56 Lima)  
**Entorno verificado:** `https://g1-marketplace-backend.onrender.com` (Render `main` Live)

---

## 1. Script Reproducible de Verificación (`scripts/verify-ops-217.mjs`)

Ejecutado sin secretos ni mutaciones contra el entorno publicado de G1:
```bash
node scripts/verify-ops-217.mjs
```

### Resultados en vivo (`2026-12-01T19:56:36.131Z` — **8/8 PASS**)

| Verificación | Ruta / Transporte | Resultado medido | `X-Request-Id` | Estado |
| :--- | :--- | :--- | :--- | :---: |
| Salud base | `GET /health` | `HTTP 200` (`399.90 ms`) | `35925e2f-1b49-4914-9dca-fdfca858734f` | ✅ PASS |
| Token titular ausente (Wishlist) | `GET /api/v1/wishlist` | `HTTP 401` · `Cache-Control: no-store, private` | `b5161766-6595-4b15-afd1-2e9b09c2c4c5` | ✅ PASS |
| Token titular ausente (Pedidos) | `GET /api/v1/orders/me` | `HTTP 401` · `Cache-Control: no-store, private` | `a66c039d-5013-468f-9429-4e27f0a75492` | ✅ PASS |
| Token titular malformado/inválido | `GET /api/v1/wishlist` (`Bearer invalid.jwt.signature`) | `HTTP 401` | `0f6ef864-f8df-4593-a97a-1a1b140361a1` | ✅ PASS |
| Token técnico (`client_credentials` G7 → G6 APIM) | `GET /api/v1/catalog/products?page=0&pageSize=1` | `HTTP 200` · `X-Catalog-Source: REAL` (`2299.37 ms`) | `20504a5a-7c9f-4e3d-bce4-a5b14fe2eff7` | ✅ PASS |
| CORS origen autorizado | `OPTIONS /api/v1/wishlist` (`Origin: https://g1-marketplace-frontend.vercel.app`) | `HTTP 204` · `ACAO: https://g1-marketplace-frontend.vercel.app` · `ACAC: true` | - | ✅ PASS |
| CORS origen no autorizado | `OPTIONS /api/v1/wishlist` (`Origin: https://evil-cors-probe.example`) | `HTTP 204` · `ACAO: null` (origen rechazado) | - | ✅ PASS |
| Carga controlada con umbrales | `20 reqs`, concurrencia `4` (`/health`, `/docs/specs`) | `20.19 RPS` · `p50: 183.22 ms` · **`p95: 220.87 ms`** (≤ 2000 ms) · `p99: 236.76 ms` · `0.00%` errores | - | ✅ PASS |

---

## 2. Separación de Seguridad: Token Titular vs Token Técnico y CORS/CSRF

- **Token titular (usuario final):**
  - Validado vía JWKS RS256 de G7 (`AUTH_JWKS_URL`) y sesión BFF cifrada en `SessionStore` con AES-256-GCM (`authTagLength: 16`, `src/auth/session.store.ts`).
  - Todas las rutas privadas (`/api/v1/wishlist`, `/api/v1/orders/*`, `/api/v1/auth/*`) devuelven `Cache-Control: no-store, private` (`src/http/configure-app.ts`) y rechazan con `HTTP 401` ausencia o firma inválida tanto en BFF como en Azure APIM (`api-policy.xml`).
- **Token técnico (servicio-a-servicio):**
  - Emitido exclusivamente desde el BFF mediante OAuth2 `client_credentials` (`modulo-marketplace` → `G7_TOKEN_URL`), nunca expuesto al navegador ni a respuestas del frontend.
  - Verificado en vivo contra el nuevo APIM de G6 (`https://apim-g6-productos-chile.azure-api.net`) con `HTTP 200 REAL` (`20504a5a-7c9f-4e3d-bce4-a5b14fe2eff7`).
- **CORS y protección CSRF según transporte:**
  - **CORS (demostrado en vivo por `scripts/verify-ops-217.mjs`):** `src/http/cors-options.ts` + `azure-apim/policies/api-policy.xml` aplican lista blanca estricta (`CORS_ORIGINS=https://g1-marketplace-frontend.vercel.app`) con `credentials: true`. La corrida en vivo verifica `OPTIONS` autorizado (`HTTP 204`, `ACAO === allowedOrigin`, `ACAC === 'true'`) y `OPTIONS` de origen no autorizado (`https://evil-cors-probe.example` → `HTTP 204`, `ACAO === null`, rechazando también wildcard `*`).
  - **CSRF (trazado en pruebas E2E negativas de cookie + `Origin`):** la corrida `scripts/verify-ops-217.mjs` solo ejecuta preflights `OPTIONS` (CORS); la protección negativa de **CSRF** sobre mutaciones con cookie de sesión está cubierta y verificada en CI (`npm run test:e2e`, job `auth-session` en `.github/workflows/auth-h4.yml` y `2. Integración (PostgreSQL 16)` en `.github/workflows/cicd.yml`) por `test/auth-g7.e2e-spec.ts`:
    - `test/auth-g7.e2e-spec.ts:261-274`: `POST /api/v1/wishlist/items` con cookie `g1_session` y `Origin` vacío (`''`) o no autorizado (`https://evil.test`) → rechazado con **`HTTP 403`** sin invocar elegibilidad ni BD.
    - `test/auth-g7.e2e-spec.ts:295-301` (`enforces CSRF and rejects token injection in bodies`): `POST /api/v1/auth/login` sin `Origin` → `403`; `POST /api/v1/auth/logout` con cookie y `Origin: https://evil.test` → `403`; `DELETE /api/v1/wishlist/items/ONLY-A` con cookie sin `Origin` → `403`.
    - Cookies de sesión emitidas con `HttpOnly` (verificado en `test/auth-g7.e2e-spec.ts:140`), `SameSite` y `Secure` en producción.

---

## 3. Checkout e Idempotencia

- **Diseño en BD (`prisma/schema.prisma`):**
  - Restricciones únicas en `checkout_operations`: `@@unique([customerId, idempotencyKey])` y `@@unique([customerId, orderIdempotencyKey])` garantizan que reintentos con el mismo `Idempotency-Key` no dupliquen órdenes en G5 Ventas.
- **Validación automatizada en CI (PostgreSQL 16 desechable):**
  - Suite E2E: `npm run test:cart-checkout:e2e` (`test/cart-checkout-integration.e2e-spec.ts`) + `test/checkout-orders-integration.spec.ts`, ejecutadas en cada PR por `cicd.yml` (`2. Integración (PostgreSQL 16)`) y `backend-ci.yml`.
- **Validación de integración real G5 (entorno QA):**
  - Fixture de prueba verificada en Render (`CHECKOUT_SALES_SOURCE=g5`, `sku: ADI-ENT22-AZU-M`, `shippingCents: 1000` / S/ 10,00) y flujo de órdenes reales validado en `GET /api/v1/orders/me` (`ORDERS_SOURCE=real`).

---

## 4. Carga con Umbrales Bloqueantes

- **Smoke continuo en CI (`BE #303`):** `.github/workflows/perf-smoke.yml` + `scripts/perf-smoke.mjs` (umbral bloqueante `p95 ≤ 1500 ms` y `errorRate ≤ 1%`, con prueba negativa confirmada a `1 ms` → `exit code 1`).
- **Corrida en vivo (`scripts/verify-ops-217.mjs`, 01/12/2026):**
  - `20` peticiones (concurrencia `4`) en `0.99 s` → **`20.19 RPS`**, `p50 = 183.22 ms`, **`p95 = 220.87 ms`**, `p99 = 236.76 ms`, **`0` errores (`0.00%`)**.

---

## 5. Traza Asíncrona (`X-Correlation-Id` / Inbox Idempotente)

- **Webhook de envíos Ventas (H-05):** `test/ventas-shipment-webhook.postgres.e2e-spec.ts` (validado en CI con PostgreSQL 16 desechable) acredita:
  - Ingesta idempotente en `shipment_event_inbox` (`duplicate: false` → `duplicate: true`, 1 sola fila durable).
  - Propagación de `X-Correlation-Id` entre intento fallido `503` (`shipment_webhook_persistence_failed`) y reintento exitoso `200` (`shipment_webhook_processed`).
  - Integración real registrada en producción para `PED-2026-90013` y `PED-2026-90001`.
- **Consumidor RabbitMQ de eventos de seguridad G7 (`#314`, `#317`):** `test/security-user-event-recovery.integration-spec.ts` acredita correlación en logs estructurados, métricas y recuperación idempotente en `security_user_event_inbox`.
