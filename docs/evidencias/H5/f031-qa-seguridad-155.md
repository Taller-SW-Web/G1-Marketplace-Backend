# F-031 · QA seguridad / DevSecOps · Backend #155

Fecha del corte: 2026-11-30
Issue: [Backend #155 — TASK-F031-QA-002](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/155), abierta, asignada a `saire22`, sin comentarios al consultar.
Worktree/rama: `.codex-worktrees/h5-be153-reorder` · `codex/f031-be153-reorder`
HEAD/base observada: `229f8c6a8516aa64b3bb0d8ced62d81a3e83fdad`
Tipo de evidencia: **local / fixtures sintéticos**. No es evidencia CI, integración REAL ni despliegue.

La worktree ya contenía cambios sin commit de implementación de #153. Para esta tarea se añadió una prueba unitaria de replay en `src/orders/reorder.service.spec.ts` y este informe; no se cambió código de producto ni dependencias declaradas.

## Casos de seguridad funcional

| Criterio #155 | Prueba/evidencia | Resultado |
|---|---|---|
| Pedido ajeno no muta | `ReorderService` mock rechaza el lookup de ownership antes de leer el carrito o abrir transacción. En `test/orders-reorder.integration-spec.ts`, el proveedor sintético rechaza un pedido ajeno; se comprueban cero líneas, cero recibos y versión del carrito sin cambios. | Pasa localmente; el test de integración usa PostgreSQL temporal y dobles, no Ventas REAL. |
| Replay con la misma clave no duplica | La prueba unitaria añadida entrega un recibo previo del mismo titular y comprueba que devuelve el mismo resultado sin llamar commerce, leer/bloquear/mutar el carrito ni abrir otra transacción. La prueba PostgreSQL ejecuta dos llamadas concurrentes con misma clave: respuestas iguales, cantidad agregada 2, un recibo y una sola operación aplicada. | Pasa localmente. |
| No reutiliza precio histórico | Fixture de pedido incluye precios unitarios históricos 20 y 10; el proveedor commerce sintético devuelve cotización actual 42.5 / versión 7. La prueba PostgreSQL comprueba que el snapshot del carrito queda en 42.5 y versión `7`. | Pasa con cotización MOCK; no demuestra consulta REAL a G6. |

## Pruebas locales

Dependencias instaladas en la worktree con `npm ci --prefer-offline --no-audit --no-fund`; `npm_config_cache` apuntó a `D:/tallerweb- marketplace/.codex-worktrees/npm-cache-f031-be153-20261130`. Se conservaron `node_modules` y la caché en D: para revisión. El lockfile no cambió.

```text
npm run prisma:generate
Resultado: Prisma Client v5.22.0 generado; exit 0

npm run typecheck
Resultado: exit 0

npx jest --runInBand --runTestsByPath src/orders/reorder.service.spec.ts src/orders/orders.controller.reorder.spec.ts src/orders/providers/g5-orders-provider.reorder.spec.ts src/orders/reorder-planner.spec.ts
Resultado: 4 suites, 11 pruebas pasaron

npx jest --config ./test/jest-integration.json --runInBand --runTestsByPath test/orders-reorder.integration-spec.ts
Resultado: 1 suite, 3 pruebas pasaron
```

La prueba de integración usó PostgreSQL 16 `postgres:16-alpine` ya presente en Docker, contenedor propio `codex-f031-qa155-pg-20261130`, puerto loopback `55438`, directorio de datos `tmpfs` y ningún volumen persistente. Se aplicaron las 13 migraciones del worktree, incluida `20261130000100_cart_reorder_operations`; se detuvo el contenedor al terminar. No se usó DB compartida ni datos reales.

## Scans

| Control | Comando/entorno | Resultado y límite |
|---|---|---|
| Semgrep SAST | Imagen local cacheada, source de `src/` montado read-only; `semgrep scan /src/src --config p/typescript --config p/nodejs --config p/security-audit --severity ERROR --exclude '*.spec.ts' --json`; `docker run --pull=never`. | Exit 0; 153 archivos objetivo, 27 reglas ejecutadas, 0 hallazgos de severidad ERROR. No se subió source a GitHub ni se instaló imagen. |
| `npm audit` producción | `npm --cache D:/tallerweb- marketplace/.codex-worktrees/npm-cache-f031-be153-20261130 audit --omit=dev --audit-level=high` | Exit 0; 0 vulnerabilidades de producción. |
| `npm audit` completo | `npm --cache D:/tallerweb- marketplace/.codex-worktrees/npm-cache-f031-be153-20261130 audit --audit-level=high --json` | Exit 0; 19 moderadas, 0 altas, 0 críticas. `npm ls glob minimatch --all` ubicó los paquetes transitivos en `@nestjs/cli`, Jest y `test-exclude`; no se actualizaron dependencias fuera del alcance. |
| OSV-Scanner SCA | Imagen cacheada `ghcr.io/google/osv-scanner:latest`, entrada read-only `package-lock.json`, `--pull=never`. | Exit 1; 678 paquetes, 4 hallazgos en 2 advisories: `GHSA-3g3m-2fjr-6pw4` para `glob@10.5.0`/`13.0.6` (CVSS v4 `CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N`) y `GHSA-g3hv-75wg-m249` para `minimatch@10.2.6`/`9.0.9` (CVSS v4 `CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:N`). OSV no devolvió puntuación numérica; npm los clasifica como moderados. Se conservan como hallazgos SCA, no se ocultan ni se actualizaron paquetes. |
| Gitleaks | Imagen cacheada; `detect --no-git --source=/repo --redact --report-format=json --report-path=/tmp/gitleaks-report.json`; source read-only. | Exit 0; no leaks en el snapshot de archivos. `--no-git` excluye el historial; el historial completo no quedó verificado porque el metadata `.git` del worktree apunta fuera del mount. No se imprimieron ni persistieron valores detectados. |
| ZAP baseline pasivo | API propia iniciada con `npx nest start`, modo test/mock, auth desactivada, DB temporal local. `/live` contestó 200. Comando final: `docker run --pull=never --rm ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://host.docker.internal:10155/docs -m 1 -T 2 -s`. | Exit 2; `FAIL-NEW=0`, `WARN-NEW=10`, `PASS=58`. Alertas WARN: Cross-Domain JavaScript Source File Inclusion [10017] ×2; Missing Anti-clickjacking Header [10020] ×1; X-Content-Type-Options Header Missing [10021] ×2; Server Leaks Information via `X-Powered-By` [10037] ×4; Content Security Policy Header Not Set [10038] ×1; Non-Storable Content [10049] ×4; Permissions Policy Header Not Set [10063] ×1; Modern Web Application [10109] ×1; Sub Resource Integrity Attribute Missing [90003] ×3; Cross-Origin-Embedder-Policy Header Missing or Invalid [90004] ×2. |

El DAST fue un baseline pasivo dirigido a `/docs` de la API local y rutas que el spider descubrió; no se hizo active scan, no se envió POST, no se autenticó ni se validó ownership, replay o G6. Los dos intentos previos que terminaron en exit 3 no se cuentan como resultado; el baseline final anterior sí completó. No se apuntó a staging, producción ni servicios externos. El contenedor ZAP fue `--rm`; la API se detuvo, el PostgreSQL efímero se eliminó y los puertos 10155/55438 quedaron cerrados.

## Estado y límites

- #155 sigue abierta. La evidencia acredita pruebas locales con fixtures y un baseline pasivo, no integración REAL ni despliegue.
- FE #77/#78 y BE #153 tienen evidencia de avance local, no fusionada. OPS #206 y #225 constan cerradas en el preflight; la revisión independiente de Jim sigue pendiente.
- Semgrep no encontró ERROR; Gitleaks no encontró valores en snapshot; npm audit no reportó altas/críticas. OSV reportó cuatro entradas moderadas y ZAP reportó diez tipos de advertencia. No se declara cerrado el gate de “sin hallazgo crítico/alto explotable”: el baseline pasivo no evalúa explotación del flujo autenticado y OSV no proporcionó score numérico CVSS v4.
- Las pruebas de ownership/replay/precio usan proveedores sintéticos. El cierre REAL sigue dependiendo de la integración G6/G-REORDER e I-03, revisión de Jim y pruebas de despliegue según el issue.
- GitHub, issues, PRs y estados no se modificaron. No se creó commit ni push.

## Revalidación sobre develop actual — 01/12/2026

- Base: Backend `origin/develop` `959735743f04eca40fe20aef56dafccac4ed03c0`.
- `npm run prisma:generate`: Prisma Client 5.22.0 generado.
- `npm run typecheck`: pasó.
- Suites unitarias focales de reordenado: 4 suites, 11 pruebas pasaron.
- PostgreSQL 16: se aplicaron las 14 migraciones del candidato, incluida `20261130000100_cart_reorder_operations`; integración F-031: 3/3 pruebas pasaron.
- La base permitida por el guard fue `marketplace_h3_test`, en contenedor local `postgres:16-alpine`, loopback y `tmpfs`; el contenedor se detuvo con `--rm` después de la prueba. Los providers de pedido/comercio fueron sintéticos.
- Los escaneos Semgrep, OSV, Gitleaks y ZAP de las secciones anteriores pertenecen al corte 30/11 y no se repitieron sobre este commit actualizado. En ese corte OSV reportó cuatro entradas moderadas y ZAP terminó con exit 2/10 WARN pasivas; requieren revisión antes de declarar completo el gate de seguridad.
- Sin integración REAL con G5/G6, sin datos de clientes reales ni despliegue. I-01/I-03/G-REORDER y la aceptación independiente continúan pendientes; #153/#155 siguen abiertos.