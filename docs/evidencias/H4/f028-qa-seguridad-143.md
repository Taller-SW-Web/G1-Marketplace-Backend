# TASK-F028-QA-002 (#143): QA de seguridad del historial

**Corte:** 2026-12-01, Lima. **Rama local:** `codex/f028-qa143-security-e36`. **Base:** `origin/develop` `e36b0cb978b1f0fa4fc943d03d86960a42e843b1` (0 commits detrás). **Issue:** abierto; asignado a `saire22`, revisor `JimSegovia`; no hay PR localizado para `TASK-F028-QA-002`/`#143`.

## Estado y contexto

#143 comprueba que el historial usa el titular del JWT validado, evita cruces entre usuarios y cachés, y documenta pruebas de seguridad y análisis SAST/SCA/secret scan/DAST aplicables. Las dependencias locales BE #141, FE #71 y OPS #206 constan cerradas. Para el cierre posterior, BE #217 sigue abierta y asignada a `andreus710`.

Los cambios de esta rama se limitan a pruebas, evidencia y una actualización transitiva de `package-lock.json`: `cross-spawn` 7.0.6 → 7.1.2. No se modificó el guard, controlador, contrato ni proveedor en código de ejecución. La versión nueva satisface los rangos existentes de Jest.

## Criterios y comprobación

| Criterio | Resultado local | Límite |
| --- | --- | --- |
| Titularidad desde `sub` verificado, no desde `clienteId` | E2E usa el `AuthGuard` real con JWT sintéticos `sub=A/clienteId=B` y `sub=B/clienteId=A`; devuelve el fixture del titular. `?clienteId=B` responde 400; firma sintética no confiable y petición anónima responden 401. | No prueba qué identidad o permisos acepta el emisor real G5/G7. |
| Aislamiento del historial y controles de caché | Lecturas A/B consecutivas devuelven IDs sintéticos diferentes; `Cache-Control: no-store`. El provider hace llamadas HTTP simuladas separadas con tokens distintos. | No inspecciona una caché/CDN desplegada ni tráfico a G5. |
| Pruebas de provider y datos | Se conservan las pruebas de sanitización, errores 403, ausencia de token y mapeo de datos; los fixtures no contienen PII real. | El provider HTTP y las respuestas pertenecen a dobles. |
| Secret scan | Gitleaks offline sobre `src` (~1,03 MB) y `test` (~458 KB): cero secretos detectados. | Escaneo de archivos de esas carpetas, sin historial Git. |
| SAST | Semgrep con reglas `p/typescript`, `p/nodejs` y `p/security-audit`; 27 reglas, 153 archivos fuente, cero hallazgos bloqueantes (`ERROR`). | Se excluyeron `*.spec.ts`; no equivale a todos los niveles de severidad de un pipeline en GitHub. |
| SCA | `npm audit --omit=dev --audit-level=high`: cero vulnerabilidades en producción. Auditoría completa: 19 moderadas, cero altas/críticas. OSV: cinco resultados, cero severidad >=7.0. | Las 19 moderadas del árbol completo quedan para triage; ninguna aparece en el análisis de producción. No se ejecutó el gate de licencias. |
| DAST | ZAP Baseline 2.17.0, pasivo, contra `/api/v1/orders/me` en red Docker interna. 59 comprobaciones PASS, 0 FAIL y 2 avisos de riesgo bajo/confianza media: `X-Content-Type-Options` ausente (1) y divulgación de `X-Powered-By` (4 respuestas). El hook verificó A/B, `no-store`, `clienteId` enviado por query (400), firma inválida (401) y anónimo (401). | `AuthGuard`, `OrdersController` y `configureApp` son los reales; `OrdersService` se sustituyó por fixtures. No fue una prueba G5 ni de despliegue. Los avisos bajos requieren triage/revisión. |

## Pruebas repetidas por root

Después de actualizar `cross-spawn` y ejecutar `npm ci --prefer-offline --no-audit --no-fund` (653 paquetes instalados):

```text
npm.cmd run test:e2e -- test/f028-qa-security.e2e-spec.ts test/orders.e2e-spec.ts
2 suites, 18/18 pruebas pasan.

npm.cmd run test:unit -- --runTestsByPath src/orders/providers/g5-orders.provider.spec.ts src/security/auth.guard.spec.ts
2 suites, 12/12 pruebas pasan.

npm.cmd audit --omit=dev --audit-level=high
0 info, 0 low, 0 moderate, 0 high, 0 critical.

npm.cmd audit (árbol completo)
0 high, 0 critical; 19 moderate. npm devuelve exit 1 por los avisos moderados.

OSV-Scanner sobre package-lock.json, después de actualizar cross-spawn
5 resultados, 0 high/critical (CVSS >= 7.0).
```

El primer OSV detectó `cross-spawn@7.0.6` como crítico. Se aplicó solo la actualización del lockfile a 7.1.2, ya comprobada en la rama local #159; reinstalación y pruebas focales posteriores pasaron. No se afirma que los avisos moderados estén todos aceptados o sean irrelevantes.

La primera ejecución de Semgrep desde el montaje de todo el worktree no pudo leer el puntero `.git` de ese worktree en Docker. Se repitió montando solo `src` en solo lectura y completó correctamente. No se atribuye un resultado a la ejecución fallida.

## Archivos y estado de publicación

- `test/f028-qa-security.e2e-spec.ts`: E2E nuevo con JWT sintéticos y guard real.
- `src/orders/providers/g5-orders.provider.spec.ts`: prueba de aislamiento de llamadas HTTP simuladas A/B.
- `package-lock.json`: únicamente el nodo transitivo `cross-spawn` cambió a 7.1.2.
- Esta ficha documenta los resultados y límites.

`git diff --check` queda limpio. La rama tiene cambios locales sin commit; no se hizo push, PR ni modificación de GitHub.

## Pendiente para el cierre

1. Revisión independiente de Jim de los casos, actualización transitiva y dos avisos bajos de ZAP.
2. Publicar el cambio y obtener CI/PR cuando corresponda; eso no se ha hecho.
3. Mantener la integración y autorización real G5/G7 separadas de esta evidencia local con dobles. BE #217 continúa abierta para la fase posterior.
4. Triage de las 19 vulnerabilidades moderadas en el árbol de desarrollo si el revisor o el gate lo requiere.

La evidencia local reduce los pendientes de #143 y no basta para marcar el issue cerrado.
