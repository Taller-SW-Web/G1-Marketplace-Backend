# Evidencia OWASP A06 y A02 · Componentes Vulnerables, Secretos y Criptografía

- **Responsable:** Diego Espinoza (`@DiesmEsp`)
- **Categorías OWASP Top 10 (2021):**
  - **A06:2021 — Vulnerable and Outdated Components**
  - **A02:2021 — Cryptographic Failures** (incluye gestión de secretos y cifrado autenticado `AES-GCM`)
- **Rama / SHA verificado:** `develop` ([`454e976`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/454e976eb1a380e7d545371625700b693c25c2ff))
- **Fecha y hora UTC:** `2026-12-10T00:11:35Z`

---

## 1. A06:2021 · Componentes Vulnerables y Desactualizados

| Control | Workflow / Configuración | Qué verifica | Resultado en `develop` (`454e976`) |
|---|---|---|---|
| **npm audit + OSV Scanner + Licencias** | [`.github/workflows/security-gates.yml`](../../../../.github/workflows/security-gates.yml) | Vulnerabilidades en dependencias NPM y licencias compatibles en cada PR y push a `develop`/`main`. | **PASS** — [Run 48437477894](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48437477894) (`SCA (npm audit + OSV) y Licencias`) |
| **Trivy + SBOM CycloneDX** | [`.github/workflows/cicd.yml`](../../../../.github/workflows/cicd.yml) | Escaneo de vulnerabilidades con Trivy sobre la imagen construida en CI (`ci-scan`, `push: false`) para el candidato de producción y generación de SBOM en formato CycloneDX. | **PASS** — [Run 48437477877](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48437477877) (`4. Imagen Docker, Trivy y SBOM CycloneDX`) |
| **Dependabot** | [`.github/dependabot.yml`](../../../../.github/dependabot.yml) | Monitoreo automático y PRs periódicos de actualización de dependencias (`npm` y `github-actions`). | **Activo** en el repositorio |

---

## 2. A02:2021 · Fallos Criptográficos y Secretos

| Control | Ubicación / Workflow | Qué garantiza | Resultado |
|---|---|---|---|
| **Secret Scan (Gitleaks)** | [`.github/workflows/security-gates.yml`](../../../../.github/workflows/security-gates.yml) | Escaneo continuo de código y todo el historial Git para impedir fuga de claves, tokens o credenciales. | **PASS** — [Run 48437477894](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48437477894) (`Secret Scan (Gitleaks código + historial)`) |
| **Cifrado autenticado `AES-GCM` (`authTagLength`)** | [`src/auth/session.store.ts`](../../../../src/auth/session.store.ts) y [`src/notifications/c001-email.service.ts`](../../../../src/notifications/c001-email.service.ts) | Fija explícitamente `authTagLength: 16` tanto al cifrar (`createCipheriv`) como al descifrar (`createDecipheriv`) con `aes-256-gcm`, evitando aceptación de etiquetas truncadas. | **Implementado y verificado** en suite unitaria y `SAST (Semgrep + SARIF)` **PASS** ([Run 48437477894](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48437477894)) |
| **Protección de endpoints operativos** | [`src/observability/metrics.controller.ts`](../../../../src/observability/metrics.controller.ts) | Comparación en tiempo constante (`timingSafeEqual`) para `X-Metrics-Token` y respuesta *fail-closed* si `METRICS_API_KEY` no está configurada. | **PASS** en `observability.spec.ts` |

---

## 3. Enlaces de verificación en CI (Ruleset `develop-governance-h5`)

- **Security Gates (`SAST`, `Secret Scan`, `SCA`, `Quality Gate`):** https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48437477894
- **CI-CD (`Imagen Docker, Trivy y SBOM CycloneDX`):** https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48437477877
