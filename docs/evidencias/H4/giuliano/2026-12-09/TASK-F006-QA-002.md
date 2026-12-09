# TASK-F006-QA-002 — QA seguridad / DevSecOps (corte 2026-12-09)

Registro actualizado para [Backend #46](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/46). La issue permanece abierta. Este corte conserva el DoD y separa resultados de CI, DAST local y pruebas REAL existentes; no realiza cambios de aplicación ni de configuración.

**Estado de QA:** preparado para revisión independiente; **no listo para cerrar** hasta que se revise y disponga el riesgo DAST Medium/Low y se resuelvan los gates externos indicados abajo.

## Corte y artefactos

- Base de la rama de evidencia: `develop` `e7471743e111d937a35c716e4f7ad84f86cf5235`.
- SHA actual `main` usado por validación, seguridad e imagen: `d149304b84ef0f6fee5a196c7c3ee2b74b549ff4` (merge de #575; contiene `develop` como segundo padre).
- Validación Backend [run #48340928958](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48340928958), en `main` `d149304b`: `backend (24)` SUCCESS. `npm test` aprobó 108 suites / 1.178 tests; también pasaron build, lint, validación de contratos OpenAPI y reproducción de OpenAPI. Entre las suites reportadas como PASS están `src/catalog/issue46.spec.ts`, `src/catalog/featured-security.spec.ts`, `src/catalog/featured.spec.ts` y `src/catalog/catalog-review.spec.ts`.
- Security Gates [run #48340929196](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48340929196), en `main` `d149304b`: todos los jobs SUCCESS. Semgrep analizó 178 archivos con 27 reglas y reportó 0 findings; `npm audit --omit=dev --audit-level=high` encontró 0 vulnerabilidades; OSV reportó 10 hallazgos, 0 HIGH/CRITICAL según el umbral del workflow; Gitleaks indicó “no leaks found”. Artefactos del run: `backend-semgrep-sarif` (16301494453), `backend-sca-licenses-reports` (16301454310), `backend-gitleaks-sarif` (16304286016) y cobertura (16302757708), con vencimiento el 2027-01-08.
- Imagen / Trivy / SBOM [run CI-CD #48340928830](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48340928830), en `main` `d149304b`: job `4. Imagen Docker, Trivy y SBOM CycloneDX` SUCCESS; el reporte de imagen indica 0 hallazgos HIGH/CRITICAL corregibles y pasa el umbral configurado. Se generó CycloneDX para `v1.36.1`. Artefacto `backend-trivy-sbom-reports` (16301629948), vence el 2027-01-08. Esto no equivale a cero hallazgos de todas las severidades ni a una revisión de riesgo.
- DAST [run #48338399468](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48338399468), en `develop` `e7471743`: revisado por separado abajo. Artefacto `backend-owasp-zap-dast-report` (16302014334), vence el 2027-01-08.
- El primer DAST automático de esta PR, [run #48386784522](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48386784522), se ejecutó sobre el HEAD documental `ab81e3f4` con el mismo código de aplicación de `develop`. Confirma el mismo conteo de baseline. Su artefacto `backend-owasp-zap-dast-report` (16324634463) vence el 2027-01-08.
- La evidencia anterior del [27/11](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/befc10e2dee58f3f6b46347fa10832c0701098a5/docs/evidencias/H4/giuliano/2026-11-27/TASK-F006-QA-002.md), commit `befc10e2`, sigue siendo histórica para `main` `09b3a58a`; no la presento como corrida del corte actual. Ese branch no tiene una PR de QA asociada.

## Negativos propios y clasificación del entorno

| Criterio | Resultado vigente | Modo y límite |
| --- | --- | --- |
| Producto inactivo no publicable | **PASS** en `issue46.spec.ts` y pruebas de selección Home en el `npm test` de `d149304b`. | Pruebas unitarias con objetos/proveedores sintéticos; no consulta catálogo G6. |
| Imágenes fuera de allowlist, URL con credenciales, HTTP y `javascript:` | **PASS** en `issue46.spec.ts` y `featured-security.spec.ts`. | Pruebas locales con URLs y proveedor de prueba; no demuestra configuración de hosts en un despliegue. |
| Slug/URL de tarjeta y datos públicos | **PASS** en las aserciones de catálogo relacionadas; `catalog-review.spec.ts` también pasa. | Verifica el contrato Backend. La aceptación del enlace en UI y el flujo integrado no se infieren de estos tests. |
| Parámetros inválidos en Home (`q=polo`) | El negativo de contrato pasa en `catalog-review.spec.ts`. El comentario de #46 del 27/11 conserva un HTTP 400 `INVALID_PARAMETERS` observado en el BFF público. | La observación HTTP es un registro previo y acotado, no repetido aquí; no es DAST integral ni prueba del proveedor G6. |
| CI PostgreSQL / integración | El workflow actual incluye PostgreSQL desechable y dobles HTTP; sus jobs pasan. | PostgreSQL efímero de CI y dobles determinísticos; no se conecta a datos ni proveedores reales. |

**Separación explícita:** los negativos de código y las suites de CI son **MOCK/SIMULADOS**. El ZAP de abajo es DAST sobre una instancia efímera local de G1 con `NODE_ENV=test` y `USE_MOCKS=true`. La única observación **REAL** que se reutiliza es el HTTP 400 histórico ya enlazado en el comentario de #46; no se volvió a solicitar al servicio. No se hizo scan DAST contra Render, Vercel, APIM, G6 ni otro entorno compartido.

## DAST actual y evaluación de riesgo pendiente

Los runs #48338399468 y #48386784522 ejecutaron `.github/workflows/dast-zap.yml` en el GitHub Environment `pruebas`. `BACKEND_STAGING_URL` no estaba configurada: sus logs confirman que el workflow levantó la instancia efímera y fijó `TARGET_URL=http://127.0.0.1:10000`. La app corrió en modo de test y con mocks. Se escaneó `/docs` con ZAP Baseline y se importaron contratos OpenAPI locales para ZAP API Scan en modo seguro. No fue un scan contra staging REAL.

Comandos del workflow y entorno observado:

```sh
NODE_ENV=test USE_MOCKS=true TARGET_URL=http://127.0.0.1:10000
zap-baseline.py -t "${TARGET_URL%/}/docs" -c rules.tsv -r zap-report.html -J zap-report.json -w zap-report.md -m 3
zap-api-scan.py -t "/zap/wrk/openapi/$name" -f openapi -S -O "$zap_target_override"
```

El job termina **SUCCESS**, pero la salida de ZAP no es limpia: el baseline devuelve código 2 (**WARN**, que el workflow permite) con `FAIL-NEW: 0`, `WARN-NEW: 8`; conteo de ese informe: **0 High, 3 Medium, 5 Low y 3 Informational**. Los tres Medium son CSP ausente, encabezado anti-clickjacking ausente y atributo SRI ausente. El informe también lista cinco Low de políticas/recursos web. Los API scans archivaron informes separados y produjeron WARN. En el run #48386784522 se observan, entre ellos, `A Server Error response code was returned by the server` (plugin 100000) y `Cross-Origin-Resource-Policy Header Missing or Invalid` (plugin 90004), con ocurrencias diferentes según contrato. **No** sumo esos contadores con el baseline, los interpreto como vulnerabilidades confirmadas ni presumo que sean respuestas esperadas de los mocks: la revisión debe abrir los JSON por contrato, contrastar respuesta/ruta y disponer cada señal.

**Decisión requerida de revisión:** Andrés/Seguridad debe revisar los artefactos originales (baseline y JSON por contrato), confirmar aplicabilidad/explotabilidad de los 3 Medium, 5 Low y WARN API, y registrar por hallazgo una remediación con retest, una clasificación como respuesta esperada/false positive con evidencia, o aceptación de riesgo justificada, con responsable y fecha. El cero High del baseline no satisface por sí solo el DoD “sin hallazgos críticos/altos explotables abiertos”; la revisión independiente de alcance y riesgo sigue pendiente. No marco #46 aprobada mientras no exista esa disposición.

Límite de reproducibilidad: el workflow usa tags flotantes (`zaproxy/zaproxy:stable`; las herramientas de SAST/SCA/Trivy también usan tags `latest`). Por eso el SHA de código, el run y sus artefactos identifican este resultado, pero no fijan por sí solos el digest/versionado exacto de cada scanner.

## Fronteras REAL y datos necesarios para continuar

- **G6 negativo/timeout REAL: no ejecutado.** #45 (Integración) continúa OPEN. Para repetirlo de forma autorizada hacen falta: URL exacta de un staging aislado de G1, SHA/deployment ID de Backend y versión/ambiente G6 implicados, endpoints y casos de fallo autorizados, ventana, límites de tasa y autorización explícita del owner de OPS/G6. No se infiere autorización de una corrida loopback.
- **Aceptación de interfaz: no acreditada por este QA.** Frontend #27 sigue OPEN; Backend #45 sigue OPEN. La prueba unitaria de slug no demuestra el enlace hero integrado ni despliegue. OPS #200, #201 y #206 constan como cerradas, pero su estado no identifica el SHA de servicio examinado por este informe.
- **Revisión independiente:** revisión de Sebastian sobre la evidencia/PR para el criterio QA, además de la disposición de riesgo de Andrés/Seguridad sobre los hallazgos DAST. Este registro no representa ninguna de esas aprobaciones.

## Actividad de este corte

Se reutilizaron runs y suites existentes de los SHAs arriba indicados; no se agregaron tests ni se repitieron comandos localmente. Tampoco se llamó a servicios externos, se modificaron variables/dominios/configuración o se desplegó servicio alguno. El PR que añade este informe es documental, queda abierto para revisión y no cierra #46 ni modifica su asignación, DoD o dependencias.
