# TASK-F010-QA-002 — seguridad de paginación

Corte: 2026-12-09. Issue [#62](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/62), que permanece abierta. Rama de revisión: `qa/be62-pagination-security-20261209`. Base `develop`: `e7471743e111d937a35c716e4f7ad84f86cf5235`.

## Criterio y contraste

| Criterio | Evidencia en el corte | Resultado y alcance |
|---|---|---|
| Un `pageSize` negativo, fuera de rango o no entero no llega al proveedor | [`query.ts`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/e7471743e111d937a35c716e4f7ad84f86cf5235/src/catalog/query.ts#L20-L32) acepta enteros seguros; `pageSize` va de 1 a 48 y `page` de 0 a 1 000 000. [`CatalogService.search`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/e7471743e111d937a35c716e4f7ad84f86cf5235/src/catalog/catalog.service.ts#L53-L59) analiza la consulta antes de llamar al proveedor. | PASS local: nueve entradas inválidas rechazadas antes de invocar el provider de prueba. El máximo válido (`pageSize=48`) delegó una sola consulta. |
| No se amplifica el tamaño enviado a G6 | [`issue62.spec.ts`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/e7471743e111d937a35c716e4f7ad84f86cf5235/src/catalog/issue62.spec.ts#L7-L12) cubre negativos con un provider MOCK y verifica cero llamadas. [`provider.ts`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/e7471743e111d937a35c716e4f7ad84f86cf5235/src/catalog/provider.ts#L136-L151) envía el tamaño ya validado y valida la forma/tamaño de la respuesta. | PASS del control de frontera en el provider MOCK y revisión del mapeo del código. No se enviaron solicitudes abusivas a G6 ni se afirma comportamiento observado del proveedor. |
| No hay hallazgos altos/críticos en los controles aplicables | CI de `develop` en el SHA base: unitarias, SAST, secret scan y SCA terminaron en `success`; la corrida ZAP terminó `success` con WARN clasificados. | Sin hallazgo High en esa corrida ZAP. Las alertas Medium/Low y su clasificación de riesgo requieren revisión independiente de Andrés/Seguridad. El éxito de los gates configurados no certifica que todas las dependencias o alertas estén libres de riesgo. |

El harness local adicional en el clon aislado cubrió: `pageSize=-1`, `999999999999999999999`, `1e3`, `0`, `49`; `page=Infinity`, `1.5`, `1000001`; y parámetros `pageSize` duplicados. Los nueve casos fueron rechazados con `INVALID_PAGE` o `INVALID_PARAMETERS`, sin invocar el provider. `page=0&pageSize=48` fue aceptado y produjo una sola delegación. El provider fue MOCK; la comprobación es local y sintética.

`npm run typecheck` pasó sobre el SHA base. El intento local de Jest focal no llegó a ejecutar suites: Jest/SWC no pudo cargar el binding nativo de Linux. No se cuenta como PASS. El CI oficial del mismo SHA sí ejecutó las unitarias en matrices Node 22/24 y terminó en verde; la nueva PR volverá a ejecutar CI para el HEAD documental.

## Scans y DAST

Checks del SHA base `e7471743` en GitHub Actions, 2026-12-09:

- [CI-CD](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48338656981): lint, typecheck, unitarias, integración PostgreSQL desechable, build y seguridad de imagen terminaron en `success`.
- [Security Gates](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48338656880): Semgrep SAST, Gitleaks y SCA terminaron en `success` según sus umbrales configurados.
- [OWASP ZAP Baseline](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48338399468/job/148425710911) y [artefacto sanitizado](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48338399468/artifacts/16302014334): el log del workflow confirma `BACKEND_STAGING_URL` vacío y objetivo `http://127.0.0.1:10000`, instancia efímera propia en el runner con `USE_MOCKS=true` y PostgreSQL desechable. ZAP reportó salida 2 (WARN clasificado), 0 High, 3 Medium, 5 Low y 3 Informational; el job terminó `success`. Alertas Medium: CSP ausente, encabezado anti-clickjacking ausente y atributo SRI ausente. Las de menor riesgo incluyen políticas COEP/COOP/CORP y Permissions Policy ausentes. Son señales del entorno efímero escaneado, no hallazgos confirmados de G6 ni de Production.

El DAST documentado escaneó la API propia efímera; no usó Render, Vercel, staging compartido ni Production. El proceso HTTP escaneado fue real en el runner, mientras que el proveedor/datos fueron MOCK. El scan no demuestra integración G6 ni una garantía de snapshot/globalidad.

El retest REAL de paginación documentado para BE #61 en el corte del 08/12 observó tres GET de solo lectura sobre un universo QA de dos productos. No incluyó entradas hostiles de `pageSize` y no prueba límites internos de G6, snapshot global ni garantía de orden upstream.

## Pendientes para revisión

1. Andrés/Seguridad debe revisar y aceptar o derivar las alertas Medium/Low del DAST, y revisar el alcance/riesgo para el DoD de #62.
2. Revisar los checks y el artefacto DAST que se generen para esta PR; el scan de `develop` arriba es antecedente del SHA base, no resultado del nuevo HEAD.
3. Mantener abierta la issue hasta que el revisor independiente confirme evidencia y riesgos. No se cambió código de producción, configuración, variables, despliegues ni se cerró ninguna issue.
