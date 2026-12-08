# Evidencia REAL en producción · `BE #214` (`429` + A/B) y Favoritos `F-036`–`F-039` (`08/12/2026 UTC`)

- **Entorno verificado (08/12/2026 UTC):**
  - Frontend Production: `https://g1-marketplace-frontend.vercel.app` (`df8bd04`)
  - Backend Production (`g1-marketplace-backend`): `srv-db05v0navr4c73e9mnug`, deploy `dep-dcbp49b1i5ls73c47io0`, SHA `52fb4a4` (`main` tras PR #553)
  - Cuentas usadas: correo sintético inexistente para `429` y dos cuentas reales independientes con rol `CLIENTE` (**Cuenta QA A** y **Cuenta QA B**, omitiendo correos y `usuarioId` de la evidencia).

## 1. OWASP A07 · `429 RATE_LIMITED` en `POST /api/v1/auth/login` (`BE #214`)

Se enviaron 6 intentos consecutivos con un correo sintético inexistente y sin tocar cuentas reales:

| Intento | Hora UTC | HTTP | Código | Latencia Backend | `requestId` (Render) | `x-vercel-id` |
|---:|---|---:|---|---:|---|---|
| 1 | `15:02:33.007Z` | `401` | `CREDENCIALES_INVALIDAS` | `1075 ms` | `a07e566f-6798-4138-8f77-1f432471602b` | `gru1::iad1::t6cnk-1796742151533-fef9a6b10dbd` |
| 2 | `15:02:33.990Z` | `401` | `CREDENCIALES_INVALIDAS` | `437 ms` | `f3ee82f3-f561-4484-8995-4ff49558855b` | `gru1::iad1::j74gn-1796742153412-164ec6902171` |
| 3 | `15:02:34.909Z` | `401` | `CREDENCIALES_INVALIDAS` | `424 ms` | `1055e1bc-9e09-4778-9a3f-f52ef74e0d9d` | `gru1::iad1::fcmpl-1796742154277-96b1bab287e9` |
| 4 | `15:02:35.704Z` | `401` | `CREDENCIALES_INVALIDAS` | `375 ms` | `1ebe7282-c9aa-40d0-afe6-51abf26fc91b` | `gru1::iad1::m6xr2-1796742155190-3826f60a92c8` |
| 5 | `15:02:36.504Z` | `401` | `CREDENCIALES_INVALIDAS` | `348 ms` | `4c8b34a8-b60e-41db-a283-3a3b47f8a9a5` | `gru1::iad1::fcmpl-1796742156008-652be5328311` |
| 6 | `15:02:36.842Z` | **`429`** | **`RATE_LIMITED`** | **`1 ms`** | `8bc798b3-4b9d-43b6-8267-12061d1a977c` | `gru1::iad1::jphcx-1796742156699-cbdd3598ffe3` |

## 2. Favoritos `F-036`–`F-038` y aislamiento A/B en producción

| Caso | Cuenta | Operación observada | Hora UTC | HTTP | `requestId` (Render) | Resultado |
|---|---|---|---|---:|---|---|
| **F-037** vacío | Cuenta QA A | `GET /api/v1/wishlist` | `15:17:49.588Z` | `200` | `d70332d2-39bc-4871-acd4-5b7614a7f998` | Lista vacía (`0 productos`). |
| **F-038** quitar | Cuenta QA A | `DELETE /api/v1/wishlist/items/:productId` | `15:17:53.394Z` | `204` | `ce63bdea-1d8d-47fa-a258-56baaf1e1a3a` | Borrado registrado por separado, después del GET vacío. |
| **F-036** agregar | Cuenta QA A | `POST /api/v1/wishlist/items` | `15:17:57.408Z` | `201` | `e005da30-947a-4669-8b3c-590ddd681708` | Agregado producto disponible (`adidas Copa Pure 2 League FG`, `S/ 299.00`). |
| **F-037** listado + responsive | Cuenta QA A | `GET /api/v1/wishlist` | `15:18:00.828Z` | `200` | `ec0f87f5-19a3-4607-b454-374266ebc3a1` | `1 producto` en escritorio y en vista móvil responsive (botón compacto `Quitar`). |
| **F-037 / #214** aislamiento A/B | Cuenta QA B | `POST /api/v1/auth/login` + `GET /api/v1/wishlist` | `15:18:19.109Z` / `15:18:23.280Z` | `200` / `200` | `d6c3e0b8-a2c5-48fa-aca2-b4742d9d2865` / `e91b7858-ff99-4e58-be12-6ab5c4ec1831` | Cuenta QA B en sesión incógnito ve únicamente su propio favorito (`adidas Santos 18`, `S/ 34.90`) y **no** el de Cuenta QA A. |

## 3. Bloqueo observado en `F-039` (mover favorito al carrito en `/favoritos`)

- **Síntoma en producción (`df8bd04`):** en `/favoritos`, las tarjetas de producto `Disponible` no renderizan el botón *"Agregar al carrito"*.
- **Causa en código (`G1-Marketplace-Frontend`, `src/features/wishlist/add-server.ts`):** `wishlistCartEnabled()` exige `process.env.H3_WISHLIST_CART_ENABLED === "true"` en el entorno de Vercel; mientras esa variable no esté habilitada en Production, `FavoritesContent` recibe `cartEnabled={false}` y oculta la acción en UI aunque `POST /api/v1/wishlist/items/:productId/add-to-cart` exista en el BFF.
