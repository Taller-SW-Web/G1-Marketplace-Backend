# Evidencia O3 · Readiness del BFF (`GET /ready`)

- **Responsable:** Diego Espinoza (`@DiesmEsp`)
- **Categoría:** Observabilidad · O3 (`Readiness del BFF`)
- **Rama / entorno:** `feat/h6-o3-o4-observability` → `develop` (pruebas locales con dobles HTTP / Prisma mockeado)
- **Fecha y hora UTC:** `2026-12-09T21:51:47Z`

## Qué se implementó

1. Se separó en [`src/health/health.controller.ts`](../../../../src/health/health.controller.ts) el chequeo rápido de salud (`GET /` y `GET /health`, solo PostgreSQL `SELECT 1` para no afectar el healthcheck de Render ni las alertas de `observability-alert.yml`) del chequeo de readiness completo en **`GET /ready`**.
2. En [`src/health/health.service.ts`](../../../../src/health/health.service.ts), `checkReadiness({ includeDependencies: true })` verifica en paralelo:
   - Base de datos PostgreSQL (`SELECT 1`).
   - Conectividad HTTP acotada (timeout `2500 ms` por defecto, configurable vía `READY_DEPENDENCY_TIMEOUT_MS`) hacia **G5** (`VENTAS_BASE_URL`), **G6** (`PRODUCTOS_BASE_URL`) y **G7** (`AUTH_JWKS_URL` exacta sin agregar `/` o `G7_API_URL`, enviando `Ocp-Apim-Subscription-Key` únicamente al origen APIM autorizado de G7 sobre HTTPS y sin exponer credenciales en la respuesta).
   - Devuelve `HTTP 200` (`status: "UP"`) cuando BD y dependencias configuradas responden con éxito **`2xx` (`response.ok`)**, y `HTTP 503` (`status: "DEGRADED"` o `"DOWN"`) cuando falla la BD o alguna dependencia configurada responde no-`2xx` (p. ej. `401`/`404`/`5xx`) o vence el timeout.

## Pruebas automáticas

- **Unitarias:** `npm run test:unit -- --runTestsByPath src/health/health.service.spec.ts` → **5/5 PASS** (incluye respuesta `200 UP` con G5/G6/G7 arriba, `503 DEGRADED` ante fallo/timeout/`401`/`404`, URL exacta de `AUTH_JWKS_URL` y omisión de clave APIM cuando el origen difiere).
- **E2E:** `npm run test:e2e -- --runTestsByPath test/health.e2e-spec.ts` → **6/6 PASS** (verifica separación entre `/health` y `/ready` y registro de `http_access`).
- **Typecheck:** `npm run typecheck` → **PASS** (`exit code 0`).
