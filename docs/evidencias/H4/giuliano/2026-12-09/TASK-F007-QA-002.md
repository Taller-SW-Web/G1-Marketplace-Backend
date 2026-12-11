# TASK-F007-QA-002 — QA seguridad y DevSecOps

Fecha de corte: 09/12/2026. Issue [Backend #50](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/50), P0, asignada a Giuliano. La issue sigue `open`; este informe y su PR preparan evidencia para revisión independiente, pero no cambian el DoD, dependencias, asignación ni estado.

## Corte revisado

- Rama: `qa/giuliano-f007-security-20261209`; base de revisión: `develop`.
- Base GitHub: [`e7471743e111d937a35c716e4f7ad84f86cf5235`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/e7471743e111d937a35c716e4f7ad84f86cf5235), consultada el 09/12/2026.
- Commit del cambio focal de pruebas: [`4a2f6e7b83237f0742fb04882fc95415ac5de495`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/4a2f6e7b83237f0742fb04882fc95415ac5de495). La fuente de producción no se modifica.
- Clone de trabajo: `/tmp/G1-Marketplace-Backend-qa-f007-security-20261209`.
- Entorno local: Node `v22.23.1`, npm `10.9.8`, TypeScript `5.9.3`. SHA-256 de `package-lock.json`: `55feec926f880816072c58029278f1cd3da5030f2ea9dd701f0344059c0e7c19`.

## Negativos locales — MOCK / simulados

Se amplió solamente `src/catalog/issue50.spec.ts`:

| Caso | Resultado | Frontera comprobada |
|---|---|---|
| `q` de 121 caracteres | PASS: `INVALID_SEARCH_QUERY`/400 antes de llamar al provider; spy sin llamadas. | Validación del servicio, sin HTTP. |
| Texto con `&estado=INACTIVO`, texto tipo SQL y texto tipo markup | PASS: cada entrada permanece como un único parámetro `q` en la URL construida. | El adaptador recibe un `fetch` stub; no hubo llamada a G6, ejecución SQL ni renderizado/ejecución XSS. |
| Respuesta upstream sintética 403 con texto privado | PASS: respuesta pública `CATALOG_UNAVAILABLE`/503 y `problem` no exponen el cuerpo del stub. | Doble local; no se envió credencial ni petición externa. |
| Variables de integración ausentes | PASS: los casos preexistentes confirman que no se invoca `fetch`. | Prueba de configuración fail-closed con dobles. |

Comando focal que pasó:

```sh
node_modules/.bin/jest --config /tmp/qa-f007-security-jest-20261209.cjs --runInBand --no-cache --runTestsByPath src/catalog/issue50.spec.ts
```

Resultado: **1 suite, 8 pruebas PASS, 0 fallos**. El transformer y la configuración temporales no forman parte de la configuración oficial del proyecto; SHA-256 del transformer `/tmp/qa-f007-security-transform-20261209.cjs`: `717a0fcec146e402f4e260fd1f719d54abb6e6501a303af18af05123f342b27c`; SHA-256 de `/tmp/qa-f007-security-jest-20261209.cjs`: `2a77f55e019b61680f7c7d2103b6a70d7e0bd23925a846aa47650612aa8badde`. El transformador TypeScript transpila los archivos pero no reemplaza el typecheck de CI. `@swc/core` no pudo cargar su native binding en el entorno local; ese intento se detuvo antes de descubrir o ejecutar pruebas, por lo que no cuenta como fallo de casos. Typecheck focal con `--strict` sobre `src/catalog/issue50.spec.ts` e imports: PASS.

No se ejecutó una búsqueda hostil contra G6 ni se verificó cómo G6 procesa SQL/XSS. Las pruebas sólo comprueban validación local, construcción de URL y manejo de errores. Los valores de prueba son sintéticos.

## Evidencia REAL histórica separada

El comentario de [#50 del 27/11](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/50#issuecomment-7210779112) registra una única respuesta de Render: `GET /api/v1/catalog/products?q=[cadena de 121 caracteres]` devolvió HTTP 400 `INVALID_SEARCH_QUERY` a las `2026-11-27T03:59:03Z`, request ID `be5fc3f9-dc2b-43d4-ba49-ff229ecdd5ae`. Es una muestra histórica de validación de longitud en el BFF público; no se repitió en este trabajo, no es DAST, no comprueba inyección en el servicio y no acredita error/timeout REAL de G6.

No se usó Render, Vercel, APIM ni G6 en esta ejecución. No se desplegó, modificó configuración ni escanearon servicios compartidos o Production.

## CI y DAST existentes reutilizados

- [Backend PR validation #48340928958](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48340928958), sobre `main` `d149304b84ef0f6fee5a196c7c3ee2b74b549ff4`: 108 suites / 1.178 pruebas PASS. Corresponde al código base previo; no es aún el resultado del HEAD de esta PR.
- [Security Gates #48340929196](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48340929196), sobre el mismo SHA `d149304`: jobs SAST, Gitleaks, SCA/licencias y quality gate SUCCESS. Semgrep reportó 0 hallazgos; `npm audit` de producción 0 vulnerabilidades; OSV reportó 10 hallazgos y 0 HIGH/CRITICAL según el umbral del workflow; Gitleaks no encontró secretos. Estos gates no sustituyen la revisión del DAST ni acreditan por sí solos el nuevo HEAD.
- [OWASP ZAP #48338399468](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48338399468), sobre `develop` `e7471743`, run más reciente de seguridad de catálogo consultado. Revisé su job y log: `BACKEND_STAGING_URL` estaba vacía; CI inició la instancia efímera propia de G1 y validó `TARGET_URL=http://127.0.0.1:10000`, con `NODE_ENV=test` y `USE_MOCKS=true`. No escaneó staging compartido. El baseline terminó con exit 2/WARN (tolerado por el workflow), `FAIL-NEW: 0`, `WARN-NEW: 8`: 0 High, **3 Medium**, **5 Low**, 3 Informational. Los tres Medium fueron CSP ausente, anti-clickjacking ausente y atributo SRI ausente. Los informes de API Scan son separados; sus contadores no se agregan al baseline.

La evidencia, el target y la salida de este run también están resumidos en [Backend PR #578 para #46](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/578), que referencia el artefacto `backend-owasp-zap-dast-report`. El job en verde no significa informe limpio: el workflow tolera WARN. Andrés/Seguridad debe revisar la aplicabilidad/explotabilidad de los 3 Medium y 5 Low y registrar, por hallazgo, remediación con retest o aceptación de riesgo justificada. No se declara ausencia global de riesgo ni aprobación DAST.

Este PR a `develop` ejecutará los checks asociados a su propio HEAD. A la fecha de este informe aún no hay resultado de esos checks. El target loopback se verificó en el run #48338399468 inmediatamente anterior; si el nuevo job reporta un target diferente de la instancia efímera autorizada, debe cancelarse antes de ejecutar el escaneo.

## Matriz de criterio y pendientes

| Criterio | Estado actual | Qué cubre / qué falta |
|---|---|---|
| Rechazo de longitud y prevención de I/O | PASS local simulado; PASS REAL histórico puntual | El negativo REAL no fue repetido ni acredita otra capa que el BFF. |
| Entradas tipo inyección/XSS | PASS de transporte con stub | Sin evaluación contra G6, base de datos, navegador ni despliegue. |
| Respuesta pública sin datos privados | PASS con cuerpo sintético 403 | No sustituye revisión de datos/PII en el corte publicado. |
| SAST/SCA/secretos | PASS en el SHA de base indicado | Esperar los checks del HEAD de esta PR y la revisión del alcance. |
| DAST aplicable | ZAP loopback/MOCK ejecutado; decisión de riesgo pendiente | 3 Medium y 5 Low requieren clasificación humana; ningún DAST externo autorizado se ejecutó. |
| Corte desplegado / OPS | OPS #201 consta `closed`; no se verificó aquí el SHA actualmente servido ni una aceptación de seguridad del corte | No se desplegó ni se reconfiguró servicio. Si el DoD sigue exigiendo un corte concreto, OPS debe proporcionar URL/entorno, SHA/deployment ID y CI-CD correspondiente. |
| Revisión independiente | PENDIENTE | Sebastian Malca (`SebastianMalca`) revisa la evidencia/PR; Andrés/Seguridad dispone los hallazgos DAST. |
| Dependencia formal F007 INT | PENDIENTE fuera de este alcance | BE #49 sigue `open` y conserva dependencia formal con BE #45, que sigue `open`. Esta entrega no cambia esas issues. |

A la consulta del 09/12, #29 sigue `open`, #48 está `closed`, OPS #201 está `closed`, #49 y #45 siguen `open`, y #50 sigue `open`. Para cerrar #50 se debe completar la revisión humana del riesgo, confirmar qué corte/OPS es aplicable al DoD vigente y revisar los checks del HEAD. La integración F007 queda separada: #49/#45 siguen abiertas; este PR no las modifica ni declara integración aceptada. Si se requiere DAST fuera de loopback, hacen falta autorización específica del propietario del destino y URL/entorno, SHA/deployment ID, alcance seguro y ventana; hasta entonces no se debe escanear un destino externo/compartido.

