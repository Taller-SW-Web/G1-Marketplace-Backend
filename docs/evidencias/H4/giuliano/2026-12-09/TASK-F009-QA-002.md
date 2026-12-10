# TASK-F009-QA-002 — QA seguridad / DevSecOps de ordenamiento

**Fecha:** 09/12/2026
**Issue:** [Backend #58](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/58)
**Baseline:** `develop` en `e7471743` (checkout aislado en `/tmp/be58-sort-security`).
**Alcance:** enum de orden desconocido o con contenido de inyección debe rechazarse antes de llamar al proveedor. No cambia código de producción ni configuración.

## Evidencia por criterio

### Negativos de orden — fixture local

`src/catalog/issue58.spec.ts` pasa la solicitud por `CatalogService` y su analizador de query, con el proveedor real de catálogo construido pero un transporte `fetcher` de prueba. Cubre `__proto__`, `PRICE_ASC`, `NOMBRE_ASC`, `DROP TABLE`, una condición SQL codificada, parámetro adicional codificado y sort duplicado. En cada caso comprueba el código 400 (`INVALID_SORT` o `INVALID_PARAMETERS`) y que `fetcher` no recibe llamadas.

Esto acredita el límite de validación del código G1 frente al transporte simulado. **Es FIXTURE local, no una llamada a G6.** No demuestra comportamiento ni garantía del proveedor upstream. `src/catalog/issue56.spec.ts`, `src/catalog/catalog.spec.ts` y `src/catalog/catalog-review.spec.ts` conservan los casos de enum no publicado, enum válido y traducción del sort aceptado.

### Rechazo observado en BFF — REAL previo

El comentario de la issue registra una lectura de Render del 27/11/2026 03:59:04 UTC: `GET /api/v1/catalog/products?sort=TITLE` respondió `400 INVALID_SORT`, con request ID `ed25b854-1e56-48b6-a69b-b23208cfe2ae` ([evidencia en #58](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/58#issuecomment-7210811774)). Es una observación **REAL del BFF G1** ya publicada; no se repitió en este corte. No incluye una traza que demuestre si llegó o no a G6 y no es evidencia de estabilidad del orden.

### Seguridad automatizada

- **SAST/SCA/secret scan:** el workflow [`security-gates.yml`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/develop/.github/workflows/security-gates.yml) ejecuta Semgrep, Gitleaks, npm audit, OSV-Scanner y licencias en PR. El resultado del HEAD de este informe se añade tras la corrida de PR. Semgrep excluye specs; no se modifica código de producción.
- **DAST seguro de referencia:** el workflow [`dast-zap.yml`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/develop/.github/workflows/dast-zap.yml) usa `BACKEND_STAGING_URL` si existe; por ello se verificó la corrida reciente [DAST #48389009984](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48389009984) antes de reutilizar ese flujo. El log mostró `TARGET_URL` vacío, arranque efímero con `NODE_ENV=test`, `USE_MOCKS=true`, `PORT=10000`, `GET /health → 200` y objetivo `http://127.0.0.1:10000`. Esa corrida fue **loopback efímera y MOCK**, sin Render, Vercel, staging compartido ni Production.
- En esa corrida previa, OWASP ZAP terminó con código `2` (WARN): baseline informó **0 High, 3 Medium, 5 Low y 3 Informational**; los API scans terminaron sin FAIL y reportaron avisos relacionados con respuestas 5xx y CORP. Ésta es evidencia del SHA que ejecutó esa corrida, **no del HEAD de esta PR**. Los Medium/Low requieren disposición de Andrés/Seguridad; `SUCCESS` del job no equivale a aceptación de riesgo.

## Comprobaciones locales de este checkout

- `npm run prisma:generate`: PASS.
- `npm run typecheck`: PASS.
- La configuración oficial de Jest no cargó `@swc/core` porque el entorno restringido rechaza la raíz de caché del binding nativo. Para validar la suite focal se usó un transformer temporal con `typescript.transpileModule`, guardado bajo `/tmp` y sin cambios a la configuración del repo: `issue58.spec.ts`, `issue56.spec.ts` y `catalog-review.spec.ts` terminaron **3 suites / 30 pruebas PASS**.
- Al incluir también `catalog.spec.ts`, el transformer completó 75 pruebas; el caso preexistente `actual HTTP timeout aborts a slow local provider` no pudo abrir su servidor en `127.0.0.1` (`listen EPERM`) en este sandbox. No es fallo de una aserción de orden. El CI de PR debe ejecutar la configuración oficial sobre el runner GitHub.

## Límites y pendiente de revisión

No se llamó a G6 ni se escaneó un target externo. La prueba del `fetcher` es un doble local; la lectura REAL previa acredita solo la respuesta del BFF. La evidencia disponible no declara una garantía global de upstream ni integración G6. Falta completar los resultados del HEAD de PR (unitarias, SAST/SCA/secret scan y DAST) y la disposición independiente de los WARN Medium/Low por Andrés/Seguridad. El issue y PR deben seguir abiertos hasta revisión; este informe no representa aprobación humana.
