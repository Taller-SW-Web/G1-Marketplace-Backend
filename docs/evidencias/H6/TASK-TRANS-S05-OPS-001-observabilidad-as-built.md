# Evidencia — `TASK-TRANS-S05-OPS-001` (BE #224): Observabilidad, Alerta con Owner/Umbral y Arquitectura As-Built

**Responsable:** @andreus710 (Andres Morales) · **Revisor:** @LeonidasGarcia (Leonidas Garcia)  
**Repositorio:** `Taller-SW-Web/G1-Marketplace-Backend` · **Fecha:** 2026-12-01

---

## 1. Tres Pilares de Observabilidad Implementados

### 1.1 Logs estructurados (sin PII ni secretos)
- **Middleware de acceso (`src/http/access-log.middleware.ts`):** emite 1 evento JSON estructurado por petición (`event: "http_access"`, `requestId`, `method`, `route` normalizado, `status`, `elapsedMs`). Excluye deliberadamente URLs crudas, query strings, headers de autenticación y cuerpos.
- **Eventos de negocio/integración:**
  - `CatalogRequestInterceptor` (`event: "catalog_error"`, `requestId`, `code`, `diagnostic`, `status`, `durationMs`).
  - Webhooks de Ventas (`shipment_webhook_processed`, `shipment_webhook_persistence_failed`).
  - Consumidor RabbitMQ (`security-user-event-consumer.service.ts`).

### 1.2 Métricas operativas (`GET /metrics` protegido)
- **Implementación:** `src/observability/http-metrics.registry.ts`, `src/observability/metrics.controller.ts`, `src/observability/alert-evaluator.ts` y `src/observability/observability.module.ts`, alimentados automáticamente desde `access-log.middleware.ts`.
- **Formatos soportados:**
  - **JSON (`GET /metrics`):** `service`, `collectedAt`, `uptimeSeconds`, `memoryRssBytes`, `http.totalRequests`, `http.errors5xx`, `http.window15m` (**ventana móvil de 15 min** para evitar dilución de picos recientes), `http.statusClasses` (`2xx/3xx/4xx/5xx`), `http.latencyMs` (`p50`, `p95`, `p99`) y `http.routes` (cardinalidad acotada a 100 rutas normalizadas).
  - **Prometheus (`GET /metrics?format=prometheus` o `Accept: text/plain`):** `g1_process_uptime_seconds`, `g1_process_resident_memory_bytes`, `g1_http_requests_total`, `g1_http_error_5xx_rate_15m`, `g1_http_request_duration_ms`, `g1_http_route_requests_total`.
- **Seguridad (fail-closed):** exige header `X-Metrics-Token` validado en tiempo constante (`timingSafeEqual`) contra `METRICS_API_KEY` (`HTTP 503` si no está configurada, `HTTP 401` si el token es ausente/inválido), `Cache-Control: no-store`, sin PII, sin secretos y sin consultas a BD.

### 1.3 Trazas y correlación end-to-end
- **Cabeceras unificadas:** `X-Correlation-Id` (oficial) sincronizado con `X-Request-Id`.
- **Cadena verificada:**
  1. Frontend (`G1-Marketplace-Frontend`): propaga trazo W3C y prefijo APIM (`#140`).
  2. Azure APIM (`azure-apim/policies/api-policy.xml`): conserva o genera UUID en `X-Correlation-Id` / `X-Request-Id` y lo refleja en respuesta y errores.
  3. Backend BFF (`src/http/request-id.middleware.ts` + `access-log.middleware.ts`): conserva el identificador en cada log JSON y cabecera de respuesta.
  4. Integraciones: correlacionado en G6 Productos, webhook de Ventas (`PED-2026-90013`) y consumidor RabbitMQ (`#317`).

---

## 2. Alerta Automática con Owner y Umbrales

- **Workflow:** `.github/workflows/observability-alert.yml` (ejecución cada 15 minutos vía `schedule` en `main` y bajo demanda vía `workflow_dispatch`).
- **Owner asignado:** `@andreus710` (Andres Morales).

| Señal vigilada | Endpoint | Umbral de alerta | Acción automática |
| :--- | :---: | :--- | :--- |
| Disponibilidad HTTP | `GET /health` | `HTTP != 200` (tras 1 reintento de 5 s) | Abre/actualiza Issue `[ALERTA-OPS]` asignado a `@andreus710` + falla run |
| Conectividad BD | `GET /health` | `database.connected != true` | Abre/actualiza Issue `[ALERTA-OPS]` asignado a `@andreus710` + falla run |
| Latencia de salud | `GET /health` | `elapsedMs > 3000 ms` (configurable en `workflow_dispatch`) | Abre/actualiza Issue `[ALERTA-OPS]` asignado a `@andreus710` + falla run |
| Disponibilidad métricas | `GET /metrics` (`X-Metrics-Token`) | `/metrics` no disponible (`HTTP != 200`, timeout o JSON inválido) | Abre/actualiza Issue `[ALERTA-OPS]` asignado a `@andreus710` + falla run |
| Tasa de errores 5xx (15m) | `GET /metrics` (`window15m`) | `window15m.error5xxRate > 5%` con `window15m.totalRequests >= 20` | Abre/actualiza Issue `[ALERTA-OPS]` asignado a `@andreus710` + falla run |

- **Artefacto archivado:** `backend-observability-alert-report` (`observability-alert-report.json`, retención 30 días).

---

## 3. Arquitectura As-Built Desplegada (H5 / H6)

```mermaid
flowchart LR
  U["Usuario / Navegador"] --> FE["Frontend Next.js (Vercel)<br/>g1-marketplace-frontend.vercel.app"]
  FE --> APIM["Azure APIM (Consumption)<br/>apim-g1-marketplace-20.azure-api.net"]
  APIM <--> REDIS["Upstash Redis (External Cache)<br/>MISS/HIT TTL 60s"]
  APIM --> BFF["Backend NestJS BFF (Render)<br/>g1-marketplace-backend.onrender.com"]
  BFF <--> PG["PostgreSQL 16 (Render)<br/>marketplace-db (Prisma)"]
  BFF --> G6["G6 Productos (Azure APIM)<br/>apim-g6-productos-chile.azure-api.net"]
  BFF --> G7["G7 Auth / Usuarios (Render)<br/>OIDC/JWKS + client_credentials"]
  BFF --> G5["G5 Ventas / Postventa (Render)<br/>g5-api-gateway.onrender.com"]
  BFF --> BREVO["Brevo SMTP/API<br/>Notificaciones C-001 / C-002"]
  G7 -.->|"Eventos RabbitMQ"| BFF
  G5 -.->|"Webhook envíos H-05"| BFF
  GH["GitHub Actions<br/>keep-alive + observability-alert"] --> BFF
```

- **URLs productivas vigentes:**
  - Frontend (Vercel `main`): `https://g1-marketplace-frontend.vercel.app`
  - Gateway G1 (Azure APIM): `https://apim-g1-marketplace-20.azure-api.net`
  - Backend BFF (Render `main`): `https://g1-marketplace-backend.onrender.com`

---

## 4. Backups, Migraciones y Rollback Verificado

### 4.1 Migraciones de base de datos (Prisma)
- Política estricta de **migraciones aditivas** (nunca `DROP COLUMN` / `DROP TABLE` destructivos en el mismo corte que el código que los usa).
- Ejecución automática en arranque de contenedor (`Dockerfile`: `./node_modules/.bin/prisma migrate deploy && node dist/main.js`) y validación previa en CI sobre PostgreSQL 16 desechable (`cicd.yml` + `backend-ci.yml`).

### 4.2 Estrategia de Backups (`marketplace-db`)
- Respaldo lógico bajo demanda antes de migraciones críticas mediante `pg_dump --format=custom --no-owner` usando la conexión TLS (`?sslmode=require`) sin almacenar credenciales en el repositorio.
- Datos sensibles (sesiones, correos de notificación) persistidos cifrados con AES-256-GCM (`authTagLength: 16`, commit `2f9fd70`).

### 4.3 Rollback ensayado y Runbook (`BE #289`)
1. Si `[ALERTA-OPS]` se dispara o `/health` devuelve `!= 200` / `database.connected: false`:
   - Revisar logs JSON en Render (`HttpAccess`, `CatalogRequestInterceptor`) filtrando por `requestId`.
   - Si el fallo proviene del último despliegue en `main`: en Render → `g1-marketplace-backend` → **Deploys** → **Rollback to this deploy** sobre el último SHA estable conocido.
   - Verificar `GET /health` → `HTTP 200` (`status: UP`, `database.connected: true`) y `GET /metrics` → tasa 5xx normalizada.
2. **Evidencia de ensayo real (27/11/2026):**
   - Rollback ensayado en Render (`g1-marketplace-backend`) con retorno confirmado a Deploy `#30` Live (`bcac2f6`):
     - Pre-verificación (`17:42:13 Lima` / `22:42:13 UTC`): `HTTP 200` · `X-Request-Id: 8b3e5052-b9e0-47bb-b393-5c8959dc1571`.
     - Post-verificación (`18:07:45 Lima` / `23:07:45 UTC`): `HTTP 200` · `X-Request-Id: 900c3dc8-6e9d-43db-81e0-13d758c0a10a`.
