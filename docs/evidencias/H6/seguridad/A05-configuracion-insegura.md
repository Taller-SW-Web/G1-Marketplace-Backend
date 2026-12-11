# A05 · Configuración de seguridad incorrecta (OWASP Top 10 2021) · cabeceras defensivas, CORS y ZAP

**Fecha:** 10/12/2026 (20:26 UTC / 15:26 Lima) · **Responsable:** Andrés Morales (`@andreus710`) · **Criterio:** Seguridad y desarrollo seguro OWASP (A05:2021 — Security Misconfiguration)

## Riesgo
Una configuración HTTP incompleta expone a los usuarios y a la API a ataques de degradación TLS (sin HSTS), clickjacking (sin `X-Frame-Options` ni `frame-ancestors`), fuga de información en `Referer`, abuso de capacidades del navegador (sin `Permissions-Policy`), manipulación de assets externos en `/docs` (sin SRI ni CSP) y acceso indebido desde orígenes no autorizados si CORS admite comodines o divulga `X-Powered-By`.

## Antes
Corte base revisado el 10/12/2026 antes de estos cambios (`develop` Backend `e5f4c09`, producción en vivo consultada entre 19:16 y 19:18 UTC):

- **Backend (`src/http/security-headers.middleware.ts` y `src/docs/docs.controller.ts`):**
  - Solo emitía `X-Content-Type-Options: nosniff` y `Cross-Origin-Resource-Policy: same-site` (además de `disable('x-powered-by')` y CORS por lista blanca `CORS_ORIGINS`).
  - **Faltaban en todas las respuestas del BFF:** `Strict-Transport-Security` (HSTS), `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options`, `Content-Security-Policy` y `Cross-Origin-Opener-Policy`.
  - **En `/docs` (Swagger UI):** las etiquetas `<link>` y `<script>` a `cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14` no incluían atributos `integrity` (SRI) ni `crossorigin="anonymous"`, y el documento HTML se servía sin `Content-Security-Policy` ni protección anti-clickjacking.
  - **OWASP ZAP Baseline previo** ([run `48602848507`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48602848507), `develop@e5f4c09`, 10/12/2026 17:22 UTC): **High: 0 · Medium: 3 · Low: 5 · Informational: 3** (`PASS: 60`, `WARN-NEW: 8`), con alertas medias en `10038` (CSP), `10020` (Anti-clickjacking) y `90003` (SRI × 3) y alerta baja `10063` (`Permissions-Policy`).
- **Frontend (`next.config.ts` y `src/proxy.ts`):**
  - Ya publicaba `Content-Security-Policy` con nonce por petición, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `poweredByHeader: false` y HSTS en el edge de Vercel.
  - **Faltaba:** `Permissions-Policy` y la declaración explícita de `Strict-Transport-Security` en `next.config.ts` para no depender únicamente del edge.

## Después

### Controles implementados
- **Backend — [PR #599](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/599) (`feat/h6-a05-security-headers`, commit `2eebd85`):**
  - `src/http/security-headers.middleware.ts`: emite en todas las respuestas:
    - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
    - `X-Content-Type-Options: nosniff`
    - `Referrer-Policy: no-referrer`
    - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
    - `X-Frame-Options: DENY`
    - `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'` (API JSON)
    - `Cross-Origin-Opener-Policy: same-origin` y `Cross-Origin-Resource-Policy: same-site`
  - `src/http/configure-app.ts` y `src/http/cors-options.ts`: `disable('x-powered-by')` verificado y CORS restrictivo que solo acepta orígenes explícitos de `CORS_ORIGINS` (o `origin: false` si está vacío, nunca `*`).
  - `src/docs/docs.controller.ts`: agrega hashes SRI `sha384` verificados y `crossorigin="anonymous"` a los 3 assets fijados de `swagger-ui-dist@5.17.14`, más `Content-Security-Policy` estricta basada en hashes SHA-256 (sin `'unsafe-inline'`, sin `'unsafe-eval'`, con `frame-ancestors 'none'`).
- **Frontend — [PR #274](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/274) (`feat/h6-a05-permissions-policy`, commit `894957c`):**
  - `next.config.ts`: agrega `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()` y `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` en `/:path*`, manteniendo `poweredByHeader: false`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY` y la CSP con nonce en `src/proxy.ts`.

### Comparativa de cabeceras (antes vs. después)

| Cabecera / Control | Backend antes (`e5f4c09`) | Backend después (`2eebd85`) | Frontend antes | Frontend después (`894957c`) |
|---|---|---|---|---|
| `Strict-Transport-Security` | Ausente | `max-age=31536000; includeSubDomains` | Solo edge Vercel | `max-age=63072000; includeSubDomains; preload` |
| `X-Content-Type-Options` | `nosniff` | `nosniff` | `nosniff` | `nosniff` |
| `Referrer-Policy` | Ausente | `no-referrer` | `strict-origin-when-cross-origin` (`no-referrer` en reset) | `strict-origin-when-cross-origin` (`no-referrer` en reset) |
| `Permissions-Policy` | Ausente | `camera=(), microphone=(), geolocation=(), payment=()` | Ausente | `camera=(), microphone=(), geolocation=(), payment=()` |
| `X-Frame-Options` | Ausente | `DENY` | `DENY` | `DENY` |
| `Content-Security-Policy` | Ausente | Estricta (`default-src 'none'` en API; hashes SHA-256 + `frame-ancestors 'none'` en `/docs`) | Nonce por petición (`src/proxy.ts`) + estricta en `/api/*` | Igual (mantenida y cubierta en tests) |
| `X-Powered-By` | Oculta (`disable`) | Oculta (`disable`) y verificada en test | Oculta (`poweredByHeader: false`) | Oculta (`poweredByHeader: false`) y verificada en test |
| CORS | Lista blanca `CORS_ORIGINS` | Lista blanca `CORS_ORIGINS` + test HTTP de rechazo a origen no autorizado | Mismo origen (proxy server-side) | Mismo origen (proxy server-side) |
| SRI en `/docs` (CDN) | Ausente (3 alertas Medium ZAP) | `integrity="sha384-..." crossorigin="anonymous"` en 3 assets | N/A | N/A |

### Comparativa OWASP ZAP Baseline (antes vs. después)

| Métrica / Hallazgo ZAP | Antes ([run `48602848507`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48602848507)) | Después ([run `48639565039`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48639565039)) |
|---|---|---|
| Riesgo **High** | **0** | **0** |
| Riesgo **Medium** | **3** (`10038` CSP, `10020` Anti-clickjacking, `90003` SRI × 3) | **0** |
| Riesgo **Low** | **5** (`10017`, `10063` Permissions-Policy, `90004` COEP/COOP/CORP) | **2** (solo `90004` COEP/CORP) |
| Riesgo **Informational** | 3 (`10109`, `10049`) | 3 (`10109`, `10049`) |
| Reglas en **PASS** | 60 (`WARN-NEW: 8`) | **65** (`WARN-NEW: 3`) |
| Reglas A05 en ZAP API Scan (`10035`, `10037`, `10038`, `10063`, `90003`) | `10038`/`10063`/`90003` con alertas en baseline | **Todas en PASS** |

## Pruebas automáticas y runs de CI

| Repo | Archivo | Qué demuestra | Run CI |
|---|---|---|---|
| Backend | `src/http/security-headers.middleware.spec.ts` | Verifica HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options`, CSP, COOP/CORP, ausencia de `X-Powered-By`, y por HTTP real que CORS permite el origen configurado y rechaza `https://evil.example` (GET y preflight OPTIONS) sin `*` | [CI/CD `48639564916`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48639564916) · [Backend CI `48639564920`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48639564920) · **PASS** |
| Backend | `src/http/cors-options.spec.ts` | Valida lista blanca de orígenes y desactivación (`origin: false`) cuando `CORS_ORIGINS` está vacía | [CI/CD `48639564916`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48639564916) · **PASS** |
| Backend | `test/docs.e2e-spec.ts` | Verifica que `GET /docs` entrega CSP estricta (`frame-ancestors 'none'`, sin `unsafe-inline`/`unsafe-eval`) y los 3 atributos SRI `sha384` + `crossorigin="anonymous"` | [Backend CI `48639564920`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48639564920) · **PASS** |
| Backend | DAST OWASP ZAP Baseline + API Scan | 0 alertas High y **0 alertas Medium** tras endurecer cabeceras y `/docs`; reporte archivado como artefacto `backend-owasp-zap-dast-report` | [DAST ZAP `48639565039`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48639565039) · **PASS** |
| Backend | Gates de seguridad (Semgrep SAST, Gitleaks, SCA, Trivy + SBOM) | Todos en verde sobre commit `2eebd85` | [Security Gates `48639564851`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48639564851) · **PASS** |
| Frontend | `tests/server/security-headers.test.ts` + `tests/server/csp.test.ts` | Verifica `poweredByHeader: false`, HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options`, CSP de `/api/*` y CSP con nonce (6/6 PASS) | [Frontend CI/CD `48639619681`](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/actions/runs/48639619681) · [Web `48639619869`](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/actions/runs/48639619869) · **PASS** |

### Cómo reproducirlo
```bash
# Backend
npm run test:unit -- --runTestsByPath src/http/security-headers.middleware.spec.ts src/http/cors-options.spec.ts
npm run test:e2e -- --runTestsByPath test/docs.e2e-spec.ts

# Frontend
npm run test:server -- tests/server/security-headers.test.ts tests/server/csp.test.ts
```

## Límites declarados
- El escaneo OWASP ZAP Baseline del pipeline corrió contra la instancia efímera propia de G1 (`http://127.0.0.1:10000`, nunca contra producción ni módulos de otros grupos).
- Las cabeceras nuevas en Render (`g1-marketplace-backend-staging` / `g1-marketplace-backend`) y Vercel (`g1-marketplace-frontend.vercel.app`) quedarán visibles en vivo al fusionar PR #599 y PR #274 en `develop` y promover a `main`.
- Permanecen 2 alertas de riesgo **Low** (`90004`: COEP y CORP en `/docs`/JSON), clasificadas como informativas de aislamiento Spectre en `.zap/rules.tsv`; no quedan alertas **High** ni **Medium**.
- No se incluyen secretos, tokens ni datos personales en este documento ni en los artefactos del pipeline.
