# Runbook de alertas de observabilidad · O7 / BE #224

**Estado:** procedimiento propuesto; no acredita ejecución de O7. **Owner técnico de alerta:** @andreus710 (PR #460). **Atención:** guardia Backend; registrar quién tomó el incidente.

> **La alerta no está activa.** BE PR [#460](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/460) sigue abierta y su workflow, umbrales y `/metrics` todavía no están en `develop`. Aplicar sus pasos solo después de que #460 se fusione y despliegue; hasta entonces son una propuesta, no una señal operativa.

## Triage

1. Anota horas Lima/UTC, servicio/entorno, SHA **Live** y enlace del aviso. Copia el `X-Request-Id` de la respuesta afectada.
2. En el visor de logs, busca el ID completo como literal, sin comodines: `"requestId":"<UUID>"`. El evento JSON `http_access` registra `requestId`, `method`, `route` (plantilla, sin query), `status` y `elapsedMs`. Si no hubo ID, indícalo; no inventes uno.
3. Consulta `GET /health`: `200`, `UP` y `database.connected: true` indican readiness; `503`/`DOWN` o `false` indican fallo de readiness/DB. La respuesta trae `timestamp`, sin detalles internos de DB.

**Umbrales propuestos por #460, aún inactivos:** ventana 15 min; fallo de `/health`, DB desconectada, latencia >3 s o respuestas 5xx >5%. Confirma condición y ventana con la versión desplegada.

## Recuperación y registro

Si persiste el fallo, sigue [rollback-runbook H5](../../H5/rollback-runbook.md); registra SHA objetivo y Live, horas y verificaciones. Esto no afirma que se haya ejecutado el rollback de O7.

Tras el despliegue, confirma SHA esperado en **Live** y repite `/health`, registrando código, estado, DB, hora e ID. Verifica `/metrics` y recuperación de alerta solo después del despliegue de #460; hasta entonces, **PENDIENTE/NO DISPONIBLE**. No copies tokens, secretos, headers completos, cuerpos ni PII. **Pendiente:** evidencia de activación, prueba de alerta, recuperación y rollback; este documento solo describe el procedimiento.
