# TASK-H5-CICD-008 (`BE #288`): Gobierno de repositorios BE y FE

- **Issue:** [BE #288](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/288)
- **Responsable:** `@DiesmEsp` (admin de ambos repositorios) · **Revisor:** `@saire22`
- **Repositorios cubiertos:**
  - `Taller-SW-Web/G1-Marketplace-Backend`
  - `Taller-SW-Web/G1-Marketplace-Frontend`
- **Fecha de aplicación:** 2026-11-26

---

## 1. Protección de rama `main` (`branches/main/protection`)

En Backend y Frontend se aplicó la protección clásica de `main` mediante la API de GitHub. Exige los checks de GitHub Actions de la tabla, una aprobación y revisión de CODEOWNERS, invalida aprobaciones obsoletas y bloquea force-push y borrado. También se aplica a administradores.

| Repositorio | Checks de `main` |
|---|---|
| `G1-Marketplace-Backend` | `Build, Compile y Test`, `SAST (Semgrep + SARIF)`, `Secret Scan (Gitleaks código + historial)`, `SCA (npm audit + OSV) y Licencias`, `Quality Gate (Cobertura Jest)`, `backend (22)`, `backend (24)` |
| `G1-Marketplace-Frontend` | `Build, Compile y Test`, `e2e-cart-checkout`, `web` |

---

## 2. Gobierno de rama `develop` (Repository Ruleset `develop-governance-h5`)

Aplicado mediante GitHub Repository Rulesets (`target: branch`, `enforcement: active`, `include: ["refs/heads/develop"]`):
- Reglas activas:
  - `deletion` (impide borrar `develop`)
  - `non_fast_forward` (impide force-push)
  - `pull_request` (`required_approving_review_count: 1`, `require_code_owner_review: true`, `dismiss_stale_reviews_on_push: true`)
  - `required_status_checks` (los checks listados en la tabla para cada repositorio)
- `bypass_actors`: rol `RepositoryRole` Admin (`actor_id: 5`, `bypass_mode: always`).
- **Nota operativa sobre `semantic-release`:** `.releaserc.json` en ambos repos apunta a `develop` usando `GITHUB_TOKEN`. Si en el siguiente push a `develop` `@semantic-release/git` requiere permisos adicionales bajo el ruleset, se recomienda agregar el actor `GitHub Actions` / `Deploy key` en Settings → Rulesets o usar un token con bypass en `RELEASE_TOKEN`.

---

## 3. `CODEOWNERS` en BE y FE

- **Backend:** [.github/CODEOWNERS](../../../.github/CODEOWNERS)
  - Propietarios por defecto: `@saire22 @andreus710 @JimSegovia @DiesmEsp`
  - Rutas específicas: `.github/` (`@andreus710 @DiesmEsp`), `prisma/` (`@LeonidasGarcia @saire22`), `src/security/` (`@andreus710 @JimSegovia`), `src/wishlist/` y `src/csat/` (`@DiesmEsp @saire22`), `src/checkout/` (`@LeonidasGarcia @saire22`), `src/orders/` (`@saire22 @LeonidasGarcia`), `src/webhooks/` (`@LeonidasGarcia @DiesmEsp`).
- **Frontend:** [.github/CODEOWNERS](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/blob/ci/h5-288-repo-governance/.github/CODEOWNERS)
  - Propietarios por defecto: `@saire22 @andreus710 @JimSegovia @DiesmEsp`
  - Rutas específicas: `.github/`, `src/features/wishlist/`, `src/features/checkout/`, `src/features/orders/`, `src/features/auth/`, `src/features/catalog/`.

---

## 4. Entorno `production` con aprobación manual

Configurado en ambos repositorios (`PUT /environments/production`):
- **Aprobadores requeridos (`required_reviewers`):** `@saire22` (`id: 168320005`), `@andreus710` (`id: 170478184`), `@DiesmEsp` (`id: 143339144`).
- **Política de ramas (`deployment_branch_policy`):** `protected_branches: true`.

**Pendiente en Frontend.** El [workflow CI-CD vigente en `main`](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/blob/main/.github/workflows/cicd.yml) invoca Vercel en el job `Deploy a Vercel + Smoke test`, con `environment: pruebas` y un disparador de despliegue limitado a pushes a `develop`. GitHub registra cero despliegues en el entorno `production` de Frontend. Falta conectar el flujo de Vercel a `environment: production` y verificar en una ejecución que GitHub espere la aprobación manual antes de llamar al hook de producción. [Entorno `production` de Frontend](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/settings/environments)

**Pendiente en Backend.** Render reporta que `g1-marketplace-backend` sigue la rama `main` con `autoDeploy: yes` y `autoDeployTrigger: commit`. La revisión exigida por la protección de `main` ocurre antes del merge. Una vez que cambia `main`, Render inicia su autodespliegue sin pasar por el entorno `production` de GitHub. El workflow CI-CD vigente en `main` referencia `pruebas` y GitHub registra cero despliegues de Backend en `production`. Para verificar una aprobación manual de despliegue, falta conectar un job a `environment: production`, desactivar el autodespliegue directo de Render en el corte coordinado y comprobar que el job espere la aprobación antes de invocar el hook de producción. [Servicio en Render](https://dashboard.render.com/web/srv-db05v0navr4c73e9mnug) · [Workflow Backend vigente en `main`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/main/.github/workflows/cicd.yml) · [Entorno `production` de Backend](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/settings/environments)

---

## 5. Verificación

- `GET /repos/Taller-SW-Web/G1-Marketplace-Backend/branches/main` → `protected: true`. La API de protección devolvió los siete checks exigidos, con revisión de CODEOWNERS y aplicación a administradores.
- `GET /repos/Taller-SW-Web/G1-Marketplace-Frontend/branches/main` → `protected: true`. La API de protección devolvió los tres checks exigidos, revisión de CODEOWNERS y aplicación a administradores.
- `GET /repos/Taller-SW-Web/G1-Marketplace-Backend/rulesets` → `develop-governance-h5` (`active`)
- `GET /repos/Taller-SW-Web/G1-Marketplace-Frontend/rulesets` → `develop-governance-h5` (`active`)
- `GET /repos/Taller-SW-Web/G1-Marketplace-Backend/environments/production` → `required_reviewers` configurado
- `GET /repos/Taller-SW-Web/G1-Marketplace-Frontend/environments/production` → `required_reviewers` configurado
- [FE #175](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/175) incorpora el disparador `pull_request` hacia `main` para `Build, Compile y Test`. Los workflows de `e2e-cart-checkout` y `web` ya incluyen `main`.
- En el [PR borrador de verificación hacia `main`](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/179/checks), GitHub marcó los tres checks como obligatorios (`isRequired: true`) y confirmó `SUCCESS` para los tres en el SHA `38c3d57`. Durante la ejecución, GitHub informó `mergeStateStatus: BLOCKED` con checks en curso. El PR también está en borrador. Queda pendiente la captura de la interfaz que muestre el motivo del bloqueo.
- En el [PR borrador de Backend hacia `main`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/404/checks), GitHub marcó los siete checks como obligatorios (`isRequired: true`) y registró `SUCCESS` para los siete en el SHA `081c1a8`. La API devolvió `mergeStateStatus: BLOCKED` mientras `Build, Compile y Test` seguía en curso y los otros seis contextos requeridos ya habían pasado. El PR también estaba en borrador. Queda pendiente la captura del motivo de bloqueo en la interfaz.

---

## Actualización del 1 de diciembre de 2026

Se consultaron las protecciones clásicas de `main`, las reglas efectivas de `develop`, la configuración de los repositorios y el historial de despliegues de `production` mediante la API de GitHub. Este corte actualiza los valores históricos de las secciones anteriores.

| Rama | Frontend | Backend |
|---|---|---|
| `develop` | 2 aprobaciones vigentes, 3 checks requeridos y descarte de aprobaciones obsoletas | 2 aprobaciones vigentes, 7 checks requeridos y descarte de aprobaciones obsoletas |
| `main` | 1 aprobación vigente y 3 checks requeridos. Protección clásica aplicada a administradores. | 1 aprobación vigente y 7 checks requeridos. Protección clásica aplicada a administradores. |

- En `develop`, ambos rulesets tienen `require_code_owner_review: false`. Los propietarios definidos en `CODEOWNERS` siguen recibiendo solicitudes automáticas cuando corresponda. El bypass de administrador previo sigue registrado en ambos rulesets. [Ruleset Frontend](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/settings/rules/28174823) · [Ruleset Backend](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/settings/rules/28174819)
- Auto-merge está habilitado como opción por PR en ambos repositorios. La protección clásica de `main` conserva el ajuste `require_code_owner_reviews: true`. La lista de propietarios aplicable se toma de la rama base. La unanimidad por lista de revisores está en piloto informativo. [SPECS PR #25](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/pull/25)
- Los entornos `production` de Backend y Frontend tienen tres revisores configurados. La aprobación del entorno de despliegue es independiente de la aprobación de la PR.

### Evidencia de despliegue

| Repositorio | Resultado verificado |
|---|---|
| Backend | El workflow de producción en `main` concluyó con éxito para `1bfd193082f82f1ddf16b75b4cd2f1b28212f707`. El historial del despliegue GitHub `8128985907` registra `waiting → queued → in_progress → success` en `production`. [Ejecución y job](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/46142222554/job/140970454559) |
| Frontend | GitHub devolvió cero despliegues en `production`. El despliegue observado `8078708739`, de `develop`, fue exitoso en `pruebas`. Falta acreditar la ejecución de Vercel con la aprobación manual de `production`. [Ejecución observada](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/actions/runs/45772207828/job/139747969216) |

### Evidencia adicional pendiente

Quedan pendientes la revisión independiente de la prueba de bloqueo que se documenta a continuación, las capturas de configuración indicadas al final y la corrida de producción de Frontend.

---

## Evidencia adicional para la revisión de #288

El 1 de diciembre se capturaron las páginas públicas de los rulesets `develop-governance-h5`. Las capturas muestran la rama objetivo y la configuración efectiva de revisión y checks. [Backend](capturas-gobierno/be288-backend-develop.png) · [Frontend](capturas-gobierno/be288-frontend-develop.png)

### Check obligatorio fallido en una PR lista para revisión

GitHub reportó `isDraft: false` y `mergeStateStatus: BLOCKED` para Backend PR #456 en `05943bf05aa0c5f95055158eb6b3d8a68a80a420`. `gh pr checks 456 --required` reportó `FAILURE` para `SCA (npm audit + OSV) y Licencias`, con los otros seis checks requeridos en `SUCCESS`. La PR también tenía revisión pendiente. La evidencia acredita el fallo de un check obligatorio y el estado bloqueado simultáneo, con la revisión como condición adicional de merge. [Captura del check](capturas-gobierno/be288-pr456-check.png) · [Job fallido](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/46695952091/job/142815880770)

OSV detectó `GHSA-ghv9-86vm-4v8m` en `cross-spawn` 7.0.6, dependencia transitiva de Jest. La actualización del lockfile a `7.1.2` se presentó por separado. [Corrección en Backend PR #458](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/458)

### Un check obligatorio como único bloqueo del merge

El 1 de diciembre de 2026 se relanzó únicamente el job obligatorio `backend (24)` de Backend #459 hacia `develop`. La PR estaba lista para revisión, con las aprobaciones de Saire y Andrés, sin conflictos y con el mismo SHA `6f0425959f191bed2a18faba0c22d61b79c6bd4e` en las tres consultas. [PR #459](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/459) · [Job relanzado](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/46734926733/job/142973506422)

| Hora UTC | `backend (24)` | Otros checks obligatorios | Revisiones | Estado de merge |
|---|---|---|---|---|
| 20:37:30 | `SUCCESS` | 6 de 6 en `SUCCESS` | `APPROVED` | `CLEAN` |
| 20:37:39 | `IN_PROGRESS` | 6 de 6 en `SUCCESS` | `APPROVED` | `BLOCKED` |
| 20:40:40 | `SUCCESS` | 6 de 6 en `SUCCESS` | `APPROVED` | `CLEAN` |

GitHub volvió a habilitar el merge cuando terminó el check y registró la fusión a las 20:40:44 UTC. Las tres consultas incluyen el estado de cada check requerido y su enlace. [Registro JSON](capturas-gobierno/be288-check-unico-pr459.json) · [Commit de merge](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/3d9f7deb728d19b585c2ead0c9adcaa17327e848)

### Corte inicial (histórico)

En el corte inicial estaban pendientes la prueba de Frontend desde `main` con espera de aprobación y las capturas de las protecciones de rama y de los entornos `production`. La actualización del 2 de diciembre registra la corrida y las capturas, así como el retiro posterior de la revisión manual del entorno. La verificación del SHA que sirve Vercel se sigue en el apartado correspondiente. [Frontend PR #196](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/196)

## Actualización del 2 de diciembre de 2026

Las capturas de Settings quedaron [adjuntas en #288](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/288#issuecomment-7326924216). Después del ajuste solicitado por Jim se retiró la revisión manual del entorno `production` en ambos repositorios. Se conservó la restricción a ramas protegidas y la aprobación obligatoria en la PR.

Las capturas del 2 de diciembre muestran el dominio público asignado a un despliegue marcado `Production · Current`, con estado `Ready` y origen `main`. El detalle identifica un redeploy del merge de [Frontend #195](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/195), cuyo SHA en GitHub es `cee49260358252ab63bd59589503ab9743275877`.

[Listado de despliegues](capturas-gobierno/be288-vercel-production-ready.jpg) · [Detalle del despliegue](capturas-gobierno/be288-vercel-production-details.jpg)

El 5 de diciembre se confirmó por la API de GitHub que los repositorios de Backend y Frontend son públicos. Las capturas conservan el identificador del equipo que muestra Vercel. [Backend](https://github.com/Taller-SW-Web/G1-Marketplace-Backend) · [Frontend](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend)

### Verificación del SHA de producción

El registro de GitHub para `7d8766e067217248ed8f2e6d1ebec56be0e1c374` pasó a `success` el 2 de diciembre a las 21:28 UTC y a `inactive` el 3 de diciembre a las 04:32 UTC. Actions ejecutó el Deploy Hook y verificó la disponibilidad del dominio con HTTP 200. Sigue pendiente una evidencia de Vercel que muestre el dominio de producción, el despliegue activo y su SHA en el mismo corte. [Registro de GitHub](https://api.github.com/repos/Taller-SW-Web/G1-Marketplace-Frontend/deployments/8238366802) · [Historial de estados](https://api.github.com/repos/Taller-SW-Web/G1-Marketplace-Frontend/deployments/8238366802/statuses) · [Job de Actions](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/actions/runs/46933750909/job/143784318279)

El registro de producción más reciente consultado en GitHub corresponde a `1fe3bfc` y figura como `success` desde el 4 de diciembre a las 19:47 UTC. Ese estado corresponde a GitHub Actions. [Registro de GitHub](https://api.github.com/repos/Taller-SW-Web/G1-Marketplace-Frontend/deployments/8295767055) · [Historial de estados](https://api.github.com/repos/Taller-SW-Web/G1-Marketplace-Frontend/deployments/8295767055/statuses)
