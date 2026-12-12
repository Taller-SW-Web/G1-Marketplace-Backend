# Evidencia O6 · Simulacro de alerta y recuperación

- **Fecha:** 11 de diciembre de 2026, hora de Lima.
- **Monitor:** `G1 Marketplace BFF (/health)` de UptimeRobot, conectado a `#alertas-g1` en Discord.
- **Tipo de evidencia:** fallo simulado del monitor y notificaciones reales contra el endpoint de producción.

## Qué se hizo

1. Andrés cambió temporalmente la palabra que busca el monitor de `UP` a `PRUEBA_ALERTA_O6`. Como la respuesta de `/health` no contenía la palabra de prueba, UptimeRobot abrió un incidente.
2. Discord recibió `Monitor is DOWN` a las **21:39 Lima** (**02:39 UTC del 12 de diciembre**), con el motivo `Keyword Does Not Exist`.
3. Andrés restauró la palabra `UP`. Discord recibió `Monitor is UP` y el mensaje reportó una duración del incidente de **3 min 49 s**.

Andrés confirmó, tras revisar los eventos de Render, que el backend siguió respondiendo `200 OK` durante el simulacro. La duración reportada corresponde al incidente de UptimeRobot. Esta prueba verifica detección y entrega de ambos avisos; el procedimiento de atención está en el [runbook O7](./runbook-alertas.md).

## Capturas

![UptimeRobot marca Down al buscar la palabra de prueba](./o6-alerta/01-uptimerobot-down.png)

![Discord muestra los avisos Down y Up del mismo simulacro](./o6-alerta/02-discord-down-up.png)
