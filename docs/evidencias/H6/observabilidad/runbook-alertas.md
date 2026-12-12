# Runbook de alertas de observabilidad · O7 / BE #224

**Estado:** procedimiento operativo vigente sobre alertas activas (`BE #460` fusionado el `2026-12-04`; monitores O1 y canales O2 activos desde `2026-12-11`).

> **Estado real verificado (`2026-12-11`):**
> - **Activos:** workflow `.github/workflows/observability-alert.yml` en `main` (último run en verde [`48775728934`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48775728934), `2026-12-11T11:43:30Z`), monitores externos **UptimeRobot** cada 5 min sobre `/health` y el sitio web ([O1](./O1-monitor-externo.md)), canales de alerta **Discord `#alertas-g1`**, correo de guardia y GitHub Issues `[ALERTA-OPS]` ([O2](./O2-canal-alerta.md)), y endpoints `/ready` y `/metrics` con proveedores G5/G6/G7 (`BE #587`).
> - **Pendiente (límite explícito):** este documento describe el procedimiento operativo; la evidencia formal de prueba provocada + recuperación (**O6**) y el ensayo de rollback bajo este runbook se registran en su acta correspondiente.

## Responsables y escalamiento

| Nivel | Responsable | Cuándo interviene |
| --- | --- | --- |
| Primera atención | Andrés Morales (`@andreus710`) | Atiende la alerta, diagnostica el incidente y ejecuta el rollback en Render o Vercel cuando la causa es un despliegue propio. |
| Escalamiento | Diego Espinoza (`@DiesmEsp`) y Jim Segovia (`@JimSegovia`) | Intervienen si el servicio no se recupera, falla CI/CD o se necesita coordinar un rollback. Diego apoya en CI/CD y despliegue. Jim coordina la decisión de corte y la comunicación con G2, G5, G6 o G7 si corresponde. |

Registra quién tomó el incidente y a qué hora.

## Diagnóstico inicial

1. Anota horas Lima/UTC, servicio/entorno, SHA **Live** y enlace del aviso recibido (`#alertas-g1`, correo o Issue `[ALERTA-OPS]`). Copia el `X-Request-Id` de la respuesta afectada.
2. En el visor de logs (Render), busca el ID completo como literal, sin comodines: `"requestId":"<UUID>"`. El evento JSON `http_access` registra `requestId`, `method`, `route` (plantilla, sin query), `status` y `elapsedMs`. Si no hubo ID, indícalo; no inventes uno.
3. Consulta `GET /health` (`200`, `UP`, `database.connected: true` indican salud básica; `503`/`DOWN` o `false` indican fallo de BD/servicio) y `GET /ready` (cuando esté desplegado en el entorno afectado) para aislar fallos en dependencias G5, G6 o G7.

**Umbrales activos en `observability-alert.yml`:** ventana móvil 15 min; fallo de `/health` (`HTTP != 200`), BD desconectada, latencia `> 3000 ms`, indisponibilidad de `/metrics` o respuestas `5xx > 5 %` (`>= 20` solicitudes). **Umbrales activos en UptimeRobot:** fallo de Keyword `UP` en `/health` o fallo HTTP en la web cada 5 min.

## Recuperación y registro

Si persiste el fallo, sigue [rollback-runbook H5](../../H5/rollback-runbook.md); registra SHA objetivo y Live, horas y verificaciones. Esto no afirma que se haya ejecutado el rollback de O7 en esta actualización.

Tras la mitigación o despliegue, confirma SHA esperado en **Live**, repite `GET /health` (código, estado, DB, hora y `X-Request-Id`), verifica `GET /metrics` (con `X-Metrics-Token`) y confirma la notificación de recuperación (`Monitor is UP` en `#alertas-g1` / correo y run en verde de `observability-alert.yml`). No copies tokens, secretos, headers completos, cuerpos ni PII.
