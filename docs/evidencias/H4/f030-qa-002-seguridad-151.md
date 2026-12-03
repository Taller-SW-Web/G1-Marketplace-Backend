# Evidencia QA de seguridad — BE #151 / F-030

- Corte: 01/12/2026.
- Issue [#151](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/151): abierto, asignado a saire22; sin comentarios.
- PR de revisión: [#465](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/465), en borrador.
- Base: origin/develop 4865931 — 486593187cd1aa1a636027b7e500c9de74a04b0b.
- Rama de trabajo: codex/f030-be151-security-current-20261201.
- Commit del cambio de endpoint: 4c8d45bf1d0ca68166815630b46f326a19baa8a0.
- Dependencias consultadas: FE #75 y BE #149 abiertos; BE #206 cerrado; BE #217 abierto para el gate posterior.

## Cambio y criterio

El endpoint GET /api/v1/orders/:orderId propagaba 403 para un pedido de otro titular, mientras que la especificación y el issue #149 requieren respuesta neutral para que la API no revele si existe. El controlador ahora normaliza los errores Forbidden y NotFound a 404 ORDER_NOT_AVAILABLE.

La prueba E2E compara pedido ajeno e inexistente: ambos devuelven el mismo estado y cuerpo, y la respuesta no contiene el identificador del pedido ajeno. La prueba de G5 amplía datos sintéticos con documento, correo y tarjeta ficticios y comprueba que no aparecen en el objeto público de detalle.

## Pruebas locales

Sobre la base 4865931, con dependencias instaladas según package-lock en el worktree de D:

- npm run test:e2e -- --runTestsByPath test/orders.e2e-spec.ts: 16/16 aprobadas.
- npm run test:unit -- --runTestsByPath src/orders/providers/g5-orders.provider.spec.ts: 9/9 aprobadas.
- npm run typecheck: aprobado.
- ESLint no quedó verificado: no había ESLint local; una resolución temporal a v10.16 falló porque este repositorio no tiene eslint.config.*. No se cambió la configuración.
- El package-lock no se modificó por esta tarea.

Las pruebas usan identidades y pedidos sintéticos o dobles. No llaman al módulo G5 ni a producción.

## SCA

npm audit con umbral high sobre el lockfile vigente terminó sin vulnerabilidades altas o críticas; el árbol completo reporta 20 moderadas, relacionadas con glob/minimatch y terser. npm audit --omit=dev reporta 0 vulnerabilidades de producción. No se cambió el lockfile porque la solución propuesta para glob/minimatch requiere una actualización mayor de Nest CLI; corresponde revisar esos hallazgos por separado.

## SAST

Semgrep 1.186.0 ejecutó las cuatro reglas locales sobre 286 archivos de src/test y emitió un resumen de 0 hallazgos. Sin embargo, el contenedor no terminó tras mostrar el resultado, incluso al desactivar métricas; se detuvo el contenedor exacto del escaneo. Por eso se registra como resultado provisional, no como gate SAST aprobado.

Las cuatro reglas locales revisan ejecución dinámica, sinks HTML, TLS desactivado y ejecución de shell. No son un análisis completo del proyecto.

## Secret scan

Gitleaks 8.30.1 en modo dir, con la imagen local, sin red y con montajes de solo lectura, no encontró secretos en:
- src: aproximadamente 1.04 MB.
- test: aproximadamente 472 KB.
- docs: aproximadamente 3.52 MB.
- .security: aproximadamente 1.13 KB.

Es un escaneo de los directorios de trabajo, no del historial Git completo.

## DAST

Se ejecutó tools/dast/run.ps1 con ZAP Baseline 2.17.0 en el entorno MOCK aislado del proyecto: PostgreSQL temporal, Prism con el contrato G7 histórico fijado por el runner y red interna. El contrato provenía del commit 1b8f2e35448075a6c396b70fdd4ec1d5b1aa9201 y pasó el checksum exigido por el script.

La primera corrida expuso que compose intentaba usar npx aunque el Dockerfile elimina npm/npx del runtime. Se cambió el comando del harness para llamar ./node_modules/.bin/prisma, y la segunda corrida completó. El reporte sanitizado está en [baseline.json](dast-151/baseline.json).

Resultado ZAP: 0 FAIL, 59 PASS y 2 WARN de riesgo bajo: falta X-Content-Type-Options en 5 rutas y se expone X-Powered-By en 5 rutas. El runner registró 15 solicitudes sintéticas de autenticación, contraseñas y checkout; los marcadores sintéticos no aparecieron en los logs del backend.

Límite: el seed del runner no solicita GET /api/v1/orders/:orderId. Por tanto, esta corrida DAST no valida ownership ni el 404 neutral de #151; esos criterios se comprobaron con la E2E MOCK indicada arriba. No se usaron cuentas, tokens, pedidos reales, G5, producción ni despliegue. El runner eliminó sus contenedores, red y volúmenes temporales.

## Estado y pendiente

Los resultados de pruebas, SCA y secret scan son locales. SAST queda provisional por el proceso que no terminó. DAST es un baseline pasivo del backend MOCK y no cubre el endpoint de detalle. Los dos avisos Low de ZAP están registrados; no son hallazgos High/Critical.

#151 permanece abierto. Falta una corrida SAST que termine con salida reproducible y revisión independiente; el revisor debe decidir si el alcance DAST basta o si solicita una corrida autenticada del detalle. No se afirma integración REAL ni cierre del issue.