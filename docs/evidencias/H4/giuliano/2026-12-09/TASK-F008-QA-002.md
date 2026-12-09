# TASK-F008-QA-002 — seguridad de filtros / DevSecOps

**Fecha:** 09/12/2026 (Lima)
**Issue:** [Backend #54](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/54)
**Baseline verificado:** `develop` `e7471743e111d937a35c716e4f7ad84f86cf5235`
**Rama:** `qa/be54-filters-security-20261209`
**PR:** [#581](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/581), abierta, no Draft, mergeable. La issue permanece abierta.

## Alcance

Se comprobaron IDs inválidos, rango de precio negativo/incoherente y manipulación de parámetros URL. Los filtros administrativos quedan fuera del alcance. No se cambió código de producción ni configuración, no se llamó a G6, no se escaneó Render/staging compartido/Production y no se desplegó.

## Resultado frente al criterio de aceptación

| Criterio #54 | Resultado observado | Límite de la evidencia |
| --- | --- | --- |
| Rechazar IDs inválidos, rango negativo e input URL manipulado | **7/7 PASS** en la comprobación focal del parser/servicio actual. Casos: `categoryIds=../private`, `categoryIds=category%26estado%3DINACTIVO`, `brandIds` repetido, `minPrice=-1`, rango `80 > 10`, notación exponencial e `Infinity`. Todos dieron el código 400 esperado antes de invocar al proveedor (`providerCalls=0`). | Código local con entradas sintéticas y proveedor espía; no fue una petición de red ni una llamada a G6. |
| SAST, SCA y secret scan | [Security Gates #48393262392](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48393262392): **SUCCESS**. Semgrep, Gitleaks, SCA npm audit/OSV y cobertura pasaron. | Los gates automatizados no son un dictamen manual de explotabilidad o aceptación de riesgo. |
| Validación backend/CI | [Backend PR validation #48393262441](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48393262441): **SUCCESS**, matrices Node 22/24 e integración desechable PostgreSQL pasaron. [CI-CD #48393262275](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48393262275): **SUCCESS**, build/tests e imagen Docker con Trivy/SBOM pasaron. [Performance Smoke #48393262461](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48393262461): **SUCCESS**. APIM QA smoke manual, versionado/release y publicación GHCR/SBOM quedaron omitidos por sus condiciones de PR. | PASS no acredita despliegue ni integración con G6. |
| DAST aplicable | [OWASP ZAP #48393262476](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48393262476): **SUCCESS**. El job comprobó `BACKEND_STAGING_URL` vacía, levantó el servicio efímero propio y validó el target antes de escanear. `TARGET_URL=http://127.0.0.1:10000`, `NODE_ENV=test`, `USE_MOCKS=true`. | DAST aislado sobre BFF con MOCK; no demuestra seguridad de G6 ni de un servicio desplegado. |
| Hallazgos DAST | Baseline: FAIL 0, WARN 8, PASS 60; 0 High, 3 Medium, 5 Low y 3 Informational. Cinco API scans: 0 FAIL por contrato; warnings de respuestas 5xx de MOCK y cabecera CORP ausente/inválida. Artefacto: [ZAP report 16330445918](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48393262476/artifacts/16330445918). | Los WARN Medium/Low requieren disposición de Andrés/Seguridad. El resultado automático no es aceptación de riesgo ni certifica explotabilidad. |

## Evidencia REAL, local y MOCK

- **Código real, datos sintéticos:** el chequeo focal cargó `CatalogService` y su parser desde este checkout y probó URLs manipuladas por `URLSearchParams`. No levantó servidor ni contactó una red.
- **Observación REAL previa del BFF:** el comentario de [#54 del 27/11](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/54#issuecomment-7210796100) registra `GET /api/v1/catalog/products?minPrice=80&maxPrice=10` → HTTP 400 `INVALID_PRICE_RANGE`, request ID `c6625fc4-10d6-4e20-a771-f4f69f51fa48`. No identifica el SHA desplegado ni demuestra una llamada, traza o fallo de G6.
- **MOCK/fixture:** las suites existentes `src/catalog/issue54.spec.ts` y `src/catalog/catalog-h4.spec.ts` no llaman a G6. La issue también conserva 28 PASS históricos de esas suites; los checks oficiales enlazados arriba corresponden al commit inicial del PR (`d54e9560a06c6c6dbeae1025cf2fe95f3a7b76b0`). Este addendum cambia solo documentación, sin alterar código.
- **DAST SIMULADO:** el API Scan alcanzó la instancia local vía gateway de Docker `172.17.0.1:10000`, que reenvía al servicio efímero en loopback. Sin Render, staging compartido ni Production.

## Comprobaciones locales

- `npm ci --offline --no-audit --no-fund`: PASS.
- `npm run prisma:generate`: PASS usando copia temporal de la caché de Prisma.
- Comprobación directa con `node -r ts-node/register`: **7/7 PASS**, códigos 400 esperados y cero invocaciones al proveedor.
- Los intentos locales de Jest no llegaron a ejecutar suites: SWC no pudo materializar su binding nativo porque los ancestros de las cachés disponibles no cumplían las restricciones del sandbox. Se registraron como bloqueados antes de ejecutar, no como PASS ni como fallo de tests. El workflow oficial de CI ejecutó las suites en runner limpio y pasó.

## Pendiente de revisión externa

Andrés/Seguridad debe revisar y disponer los WARN Medium/Low; Sebastian mantiene la revisión independiente de la tarea. La issue #54 sigue abierta. Este informe no afirma integración con G6, despliegue validado ni aceptación de riesgos.
