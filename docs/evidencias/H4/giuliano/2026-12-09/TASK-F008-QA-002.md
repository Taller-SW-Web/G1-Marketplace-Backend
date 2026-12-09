# TASK-F008-QA-002 — seguridad de filtros / DevSecOps

**Fecha:** 09/12/2026 (Lima)
**Issue:** [Backend #54](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/54)
**Baseline verificado:** `develop` `e7471743e111d937a35c716e4f7ad84f86cf5235`
**Rama de trabajo:** `qa/be54-filters-security-20261209`
**Estado:** evidencia preparada para revisión independiente; la issue permanece abierta.

## Alcance

Se comprobaron IDs inválidos, rango de precio negativo/incoherente y manipulación de parámetros URL. Los filtros administrativos quedan fuera del alcance. No se cambió código de producción, no se llamó a G6, no se usaron staging/Render/Vercel y no se cambió configuración ni se desplegó.

## Resultado frente al criterio de aceptación

| Criterio #54 | Resultado observado | Límite de la evidencia |
| --- | --- | --- |
| Rechazar IDs inválidos y valores de URL manipulados | **7/7 PASS** en una comprobación focal del parser/servicio actual. Incluyó `categoryIds=../private`, `categoryIds=category%26estado%3DINACTIVO`, parámetro `brandIds` repetido, `minPrice=-1`, rango `80 > 10`, notación exponencial y `Infinity`. Las entradas inválidas lanzaron el código 400 esperado antes de invocar el proveedor (`providerCalls=0`). | Ejecución local del código de la aplicación con entradas sintéticas y proveedor espía; no fue una petición de red ni una llamada a G6. |
| No filtrar entradas inválidas al proveedor | **PASS** para los siete negativos del párrafo anterior; la frontera comprobada fue `CatalogService.search → parseQuery`. | El proveedor fue un stub local. |
| SAST/SCA/secret scan | Se ejecutan en el workflow **Security Gates** del PR de este informe; el resultado asociado al SHA del PR se registra cuando concluya. Incluye Semgrep, Gitleaks y SCA con npm audit/OSV. | PASS en CI no sustituye análisis manual de explotabilidad o aceptación de riesgo. |
| DAST aplicable | El workflow ZAP vigente se verificó recientemente en [PR #579](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/579), cuyo base también fue `e7471743`: [run #48389009984](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48389009984). El log/addendum confirma fallback efímero `http://127.0.0.1:10000`, `NODE_ENV=test`, `USE_MOCKS=true`; no se usó un host externo. | Ese run es antecedente del mismo pipeline, no el DAST del SHA de esta PR. El run ZAP de esta PR se revisará por separado y solo se aceptará si confirma loopback efímero propio antes del escaneo. |
| Sin hallazgo alto/crítico explotable abierto | El DAST antecedente no reportó High (ZAP informó 0 High, 3 Medium, 5 Low y 3 Informational). | Los avisos Medium/Low requieren disposición independiente de Andrés/Seguridad. No se presenta el conteo automatizado como dictamen de explotabilidad ni como aceptación. |

## Evidencia REAL, local y simulada

- **Código real, datos sintéticos:** el chequeo focal cargó `CatalogService` y su parser desde este checkout y probó URLs manipuladas mediante `URLSearchParams`. No levantó servidor ni contactó una red.
- **Observación REAL previa del BFF:** el comentario de [#54 del 27/11](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/54#issuecomment-7210796100) registra `GET /api/v1/catalog/products?minPrice=80&maxPrice=10` → HTTP 400 `INVALID_PRICE_RANGE`, request ID `c6625fc4-10d6-4e20-a771-f4f69f51fa48`. Es una observación anterior del BFF. No identifica el SHA desplegado ni demuestra una llamada, traza o fallo de G6.
- **MOCK/fixture:** los negativos existentes de `src/catalog/issue54.spec.ts` y `src/catalog/catalog-h4.spec.ts` usan código local y no llaman a un G6 real. El comentario anterior de la issue registra 28 PASS históricos en esas suites; ese resultado no sustituye CI del SHA actual.
- **DAST loopback antecedente:** el run #48389009984 prueba el fallback efímero de CI en modo MOCK. ZAP devolvió WARN por 3 Medium/5 Low/3 Informational, con cero FAIL; los WARN quedan pendientes de revisión. No acredita seguridad de G6 ni de un servicio publicado.

## Comprobaciones locales y límites del entorno

- `npm ci --offline --no-audit --no-fund`: completó correctamente.
- `npm run prisma:generate`: completó correctamente usando una copia temporal de la caché de Prisma.
- Comprobación directa con `node -r ts-node/register`: **7/7 PASS**, códigos HTTP 400 esperados y cero invocaciones al proveedor.
- Intentos Jest de `src/catalog/issue54.spec.ts`, `src/catalog/catalog-h4.spec.ts` y `test/catalog.e2e-spec.ts`: no llegaron a ejecutar suites porque el binding nativo SWC no pudo materializar su caché por las restricciones de permisos de los ancestros del sandbox. Se registran como **bloqueados antes de ejecutar**, no como PASS ni como fallo de los tests. El workflow oficial del PR corre las suites en runner limpio.

## Pendientes de revisión

1. Confirmar los checks Security Gates, Backend PR validation y DAST que correspondan al SHA de esta PR.
2. Revisar el target del DAST de esta PR y cancelar/documentar si el job apunta fuera de loopback efímero propio.
3. Andrés/Seguridad debe revisar y disponer los WARN Medium/Low; Sebastian mantiene la revisión independiente de la tarea.
4. La issue sigue abierta. Este informe no afirma integración con G6, despliegue validado ni cierre de la issue.
