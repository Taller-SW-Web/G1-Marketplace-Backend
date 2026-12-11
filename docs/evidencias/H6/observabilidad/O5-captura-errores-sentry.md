# Evidencia O5 · Captura de errores del Frontend y del BFF con Sentry y alerta ante picos

- **Responsable:** Responsable de Observabilidad (G1 Marketplace)
- **Categoría:** Observabilidad · **O5** (`Errores del Frontend y del BFF` con Sentry + regla de alerta ante picos)
- **PRs de implementación:**
  - Backend: [G1-Marketplace-Backend#600](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/600) (`feat/h6-o5-sentry-error-capture`, CI 16/16 en verde)
  - Frontend: [G1-Marketplace-Frontend#275](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/275) (`feat/h6-o5-sentry-error-capture`, CI 6/6 en verde)
- **Fecha y hora UTC:** `2026-12-11T12:51:43Z` – `2026-12-11T13:27:11Z` (`07:51` – `08:27` hora Lima)

---

## 1. Qué se implementó

### Backend (BFF NestJS)
- [`src/observability/sentry-reporter.ts`](../../../../src/observability/sentry-reporter.ts): cliente oficial HTTPS de Envelopes de Sentry (`POST /api/<projectId>/envelope/` + `X-Sentry-Auth`) sin dependencias adicionales en producción, con validación estricta de DSN HTTPS, redacción automática de PII/secretos (`Bearer`, JWT, correos, cookies/tokens), parseo seguro de stack frames y degradación silenciosa si Sentry no responde o no está configurado.
- [`src/http/api-error.filter.ts`](../../../../src/http/api-error.filter.ts) y [`src/main.ts`](../../../../src/main.ts): reportan automáticamente excepciones `HTTP >= 500` (omitiendo errores 4xx esperados), `unhandledRejection` y `uncaughtException` (esperando el envío con límite acotado de tiempo antes de salir con código `1`) con etiquetas `service`, `route` (sin query), `method`, `http_status`, `request_id` y `error_code`.
- [`scripts/verify-sentry-o5.mjs`](../../../../scripts/verify-sentry-o5.mjs): herramienta opt-in de verificación controlada (`--count 1..10`) para validar el envío real a Sentry sin almacenar el DSN en el repositorio ni imprimir secretos en logs.

### Frontend (Next.js 16)
- `src/shared/observability/sentry-server.ts` (`server-only`) y `src/app/api/observability/client-errors/route.ts`: proxy same-origin `POST /api/observability/client-errors` con validación de `Origin` y `Sec-Fetch-Site`, límite de tamaño (`4096` bytes), allowlist de fuentes y rate limit (`30/min`). Mantiene `SENTRY_DSN` **exclusivamente en servidor** (nunca `NEXT_PUBLIC_`) y conserva intacta la política CSP `connect-src 'self'`.
- `src/shared/observability/client-error-reporter.ts`, `src/app/error.tsx`, `src/app/global-error.tsx` y `src/instrumentation.ts` (`onRequestError`): capturan errores de renderizado en cliente (con deduplicación de 5 s) y errores inesperados de servidor Next.js en runtime `nodejs`.

---

## 2. Configuración en Sentry y entornos Cloud (sin secretos)

| Componente | Proyecto Sentry | Variables configuradas (solo nombres) | Estado |
|---|---|---|---|
| Backend BFF (Render Producción `g1-marketplace-backend`) | `g1-marketplace-backend` (Node.js, ID `4512583017627648`) | `SENTRY_DSN`, `SENTRY_ENVIRONMENT` | Verificado en Render |
| Frontend Web (Vercel Producción `g1-marketplace-frontend`) | `g1-marketplace-frontend` (Next.js, ID `4512583036174336`) | `SENTRY_DSN` (`encrypted`, solo servidor, target `production`) | Verificado en Vercel |

### Regla de alerta ante picos configurada en Sentry
- **Monitor:** `O5 - Pico de errores BFF (>5 en 5m)` sobre `g1-marketplace-backend` (`All Environments`).
- **Métrica y ventana:** `Number of Errors` (`Errors`, `count`), intervalo `5 minutes`.
- **Umbrales:** prioridad **High** `> 5` errores en 5 min (prioridad **Medium** `> 3`), con resolución automática al normalizarse (`Default`).
- **Responsable y notificación:** asignado al responsable técnico de guardia Backend con notificación por correo electrónico conectada y enlazada al runbook [`runbook-alertas.md`](./runbook-alertas.md).

---

## 3. Pruebas automáticas y runs de CI

- **Backend PR [#600](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/600):** **16/16 checks PASS** ([Lint, Typecheck y Unitarias](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48658904333/job/149554157058), [Quality Gate Cobertura](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48658904359/job/149554157599), [Semgrep SAST](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48658904359/job/149554156907), [Gitleaks](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48658904359/job/149554157601), [OWASP ZAP Baseline](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48658904202/job/149554156556)).
  - Suite [`src/observability/sentry-reporter.spec.ts`](../../../../src/observability/sentry-reporter.spec.ts): valida parseo de DSN HTTPS, redacción de PII/secretos, formato NDJSON del envelope, fallo seguro ante red caída y filtrado `5xx` vs `4xx` en `ApiErrorFilter`.
- **Frontend PR [#275](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/275):** **6/6 checks PASS** ([Lint, Typecheck y Unitarias con cobertura](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/actions/runs/48664156111/job/149572680395), [Build, Compile y Test](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/actions/runs/48664156111/job/149573781332), [web + CSP](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/actions/runs/48664156223/job/149572680622), [e2e-cart-checkout](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/actions/runs/48664156281/job/149572680057), [performance](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/actions/runs/48664156136/job/149572680478)).
  - Suites `tests/server/sentry-observability.test.ts` y `tests/components/sentry-error-reporting.test.tsx`: validan bloqueo cross-site/origen no autorizado (`403`), límite de payload (`413`), reenvío a Sentry (`202`), `ErrorPage`/`GlobalError`, `onRequestError` y conservación de CSP (`tests/server/csp.test.ts`).

---

## 4. Verificación real en Sentry (captura de errores + ráfaga de pico + notificación)

Comando controlado ejecutado (DSN cargado solo en memoria de shell, nunca en código):

```powershell
node scripts/verify-sentry-o5.mjs --count 1   # verificación inicial BFF y Frontend
node scripts/verify-sentry-o5.mjs --count 7   # ráfaga de pico (>5 en 5m) sobre BFF
```

| Prueba | Proyecto Sentry | Entorno | Hora UTC | Resultado | `eventId` confirmado |
|---|---|---|---|---|---|
| Captura inicial BFF | `g1-marketplace-backend` | `staging` | `2026-12-11T12:51:43Z` | `HTTP 200` | `d2fa365d714a4c19b104b7463ea5cebc` |
| Captura inicial Frontend | `g1-marketplace-frontend` | `production` | `2026-12-11T12:51Z` | `HTTP 200` | `caeaf054e9fb44d4ac7e5028af4aaf26` |
| Ráfaga de pico BFF (7 eventos) | `g1-marketplace-backend` | `staging` | `2026-12-11T13:27:10Z` – `13:27:11Z` | `7/7 HTTP 200` | `da3671407f4446ff846f5b411bf86879`, `46f4c957fe5a4748b3123faf9b688a25`, `8c5821d0360544d29a25945491afe80a`, `6bff412bfd104b9baedab97d4da91bb6`, `fb1c7b38cfe74e12990ab9f4e13f0e26`, `36e15291d3b44ecc90f3eb972158ba74`, `27089a37415b422aa976513dcf82c283` |
| Notificación por correo Sentry | `g1-marketplace-backend` | — | `2026-12-11T13:24:14Z` | Recibida | `6ca583725268435a923400014d060fdb` |

### Capturas de evidencia (sanitizadas, sin DSN ni datos personales)

1. **Monitores activos en Sentry para ambos proyectos (Frontend y Backend) con errores capturados:**
   ![Monitores y proyectos FE + BFF en Sentry](./o5-sentry/01-sentry-proyectos-fe-bff.png)

2. **Listado *All Events* en `g1-marketplace-backend` mostrando los 8/8 eventos confirmados (sin PII, `User: (no value)`):**
   ![Eventos registrados en Sentry BFF](./o5-sentry/02-sentry-eventos-rafaga-bff.jpg)

3. **Notificación real recibida por correo desde Sentry para el proyecto `g1-marketplace-backend`:**
   ![Notificación de alerta Sentry recibida por correo](./o5-sentry/03-sentry-alerta-correo.png)
