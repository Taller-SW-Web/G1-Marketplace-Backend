# F-032 — fuente directa G2, Backend #158

**Corte local:** 2026-12-03 (America/Lima)
**Rama:** `feat/f032-g2-tracking-source`
**Base inspeccionada:** `2dc056a3a79822227c9752aeab76e9227dba42e1` (`origin/develop`)
**Alcance:** LOCAL / MOCK con fixtures; este corte no prueba ni aprueba una integración REAL.

## Cambio local

- G5 sigue validando titularidad antes de consultar seguimiento.
- La fuente existente G5/inbox permanece predeterminada (`ORDERS_TRACKING_SOURCE=g5-inbox`). G2 requiere selector `g2`, aprobación explícita, `ORDERS_SOURCE=real`, `G5_SALES_INTEGRATION_APPROVED=true`, `AUTH_ENABLED=true`, `USE_MOCKS=false`, URL válida y credenciales técnicas dedicadas.
- El adaptador pide a G7 un token de servicio de cliente dedicado y valida `aud=api-despacho`, `tipo=servicio` y `scope=seguimientos:leer`. No acepta ni envía el JWT del usuario a G2, y no reutiliza el helper de G6/G5.
- La respuesta BFF conserva `Cache-Control: no-store`; el GET a G2 usa `cache: no-store`, UUID `X-Correlation-Id`, y mapea exclusivamente campos públicos de estado/fecha/hitos. El log estructurado conserva UUID, método, ruta templada, status, duración y resultado; no incluye token, idPedido ni cuerpo de respuesta.
- G2 404 se representa como seguimiento aún no disponible; el controller existente responde 202 `TRACKING_NOT_READY`. Errores de red, 401/403/otros status y contrato inválido son recuperables y no activan fallback al inbox.

## Verificación

Se añadieron casos focales para titularidad antes de G2, token/scopes, correlación, mapeo sin datos privados, 404/202, errores genéricos, selector por defecto y validación de configuración.

- `npx jest --runInBand --runTestsByPath src/orders/providers/g2-tracking.provider.spec.ts src/orders/providers/g7-dispatch-token.provider.spec.ts src/orders/orders-tracking.service.spec.ts src/orders/orders.controller.tracking.spec.ts src/config/environment.spec.ts` — **NOT RUN**: Jest no estaba disponible en `node_modules`; `npx` quedó esperando y se canceló sin ejecutar suite.
- `npm run typecheck -- --pretty false` — **NOT RUN**: `tsc` no estaba disponible (`tsc no se reconoce`).
- `npm ci --offline --ignore-scripts --no-audit --no-fund` — **bloqueado por caché incompleta**: el paquete `yoctocolors-cjs@2.1.3` no está en caché (`ENOTCACHED`). No se intentó descargar desde red.
- `git diff --check` — **PASS** (sin whitespace errors).
- No se llamó a G2 ni G7 reales; no se usaron secretos, Docker ni PostgreSQL.

## Pendientes fuera de este corte

La Backend #158 sigue abierta y bloqueada por I-03/I-06. Faltan el GO operativo, grants de G7 para `api-despacho` y `seguimientos:leer`, credenciales dedicadas, prueba REAL autorizada, despliegue y revisión independiente. BE #157 permanece cerrada.
