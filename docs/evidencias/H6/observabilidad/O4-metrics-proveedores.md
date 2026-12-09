# Evidencia O4 · Métricas de llamadas a proveedores en `/metrics`

- **Responsable:** Diego Espinoza (`@DiesmEsp`)
- **Categoría:** Observabilidad · O4 (`Métricas del BFF`)
- **Rama / entorno:** `feat/h6-o3-o4-observability` → `develop` (pruebas locales con registro en memoria)
- **Fecha y hora UTC:** `2026-12-09T21:58:41Z`

## Qué se implementó

1. Se extendió [`src/observability/http-metrics.registry.ts`](../../../../src/observability/http-metrics.registry.ts) con `recordExternalCall(module, statusCode, durationMs)` para medir llamadas salientes a **`G5`**, **`G6`** y **`G7`**:
   - En **JSON (`GET /metrics`):** sección `externalModules.{G5,G6,G7}` con `totalCalls`, `errors` (`5xx` o fallo de transporte/timeout), `avgDurationMs`, `maxDurationMs` y `lastStatusCode`.
   - En **Prometheus (`GET /metrics?format=prometheus`):** series `g1_external_calls_total{module=...}`, `g1_external_call_errors_total{module=...}` y `g1_external_call_duration_avg_ms{module=...}`.
2. Se instrumentaron las llamadas salientes en:
   - [`src/health/health.service.ts`](../../../../src/health/health.service.ts) (sondas de `/ready` para `G5`, `G6`, `G7`)
   - [`src/auth/g7.client.ts`](../../../../src/auth/g7.client.ts) (`G7`)
   - [`src/csat/csat.gateway.ts`](../../../../src/csat/csat.gateway.ts) (`G5`)
   - [`src/catalog/real-wishlist-catalog.ts`](../../../../src/catalog/real-wishlist-catalog.ts) (`G6`)
3. Se conserva la protección *fail-closed* existente de [`src/observability/metrics.controller.ts`](../../../../src/observability/metrics.controller.ts) (`X-Metrics-Token` contra `METRICS_API_KEY`, `Cache-Control: no-store`).

## Pruebas automáticas

- **Unitarias:** `npm run test:unit -- --runTestsByPath src/observability/observability.spec.ts src/health/health.service.spec.ts src/auth/g7.client.spec.ts src/csat/csat.gateway.spec.ts` → **4/4 suites, 15/15 PASS** (verifica contadores, errores, latencia promedio/máxima y salida Prometheus para `G5`, `G6` y `G7`).
- **Typecheck:** `npm run typecheck` → **PASS** (`exit code 0`).
