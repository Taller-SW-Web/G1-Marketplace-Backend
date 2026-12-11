# Evidencia O2 · Canal de alerta con responsable definido

- **Responsable / Owner técnico de alerta:** Responsable de Observabilidad / guardia Backend (G1 Marketplace)
- **Categoría:** Observabilidad · **O2** (`Canal de alerta con responsable`)
- **Procedimiento de atención:** [`runbook-alertas.md`](./runbook-alertas.md) y [`TASK-TRANS-S05-OPS-001-observabilidad-as-built.md`](../TASK-TRANS-S05-OPS-001-observabilidad-as-built.md)
- **Fecha y hora:** `2026-12-11` (`08:59` – `09:42` hora Lima / `13:59` – `14:42` UTC)

---

## 1. Canales de alerta configurados y responsabilidad

| Canal | Origen de la alerta | Destinatarios / Responsable | Qué notifica |
|---|---|---|---|
| **Discord del equipo (`#alertas-g1`)** | Integración nativa **UptimeRobot → Discord** (webhook almacenado solo en UptimeRobot, nunca en el repo) | Equipo G1 · Owner técnico: guardia Backend / Observabilidad | Caída (`DOWN`) y recuperación (`UP`) de `G1 Marketplace BFF (/health)` y `G1 Marketplace Frontend (Vercel)` cada 5 min |
| **Correo electrónico del responsable** | Contacto **E-mail** activo en UptimeRobot + alertas de **Sentry** (O5) | Responsable técnico de Observabilidad | Incidentes de disponibilidad, recuperación y picos de errores `> 5` en 5 min |
| **GitHub Issues (`[ALERTA-OPS]`)** | Workflow [`.github/workflows/observability-alert.yml`](../../../../.github/workflows/observability-alert.yml) (activo en `main` desde `2026-12-04`) | Owner técnico configurado en el workflow | Fallo de `/health`, BD desconectada, latencia `> 3000 ms`, caída de `/metrics` o tasa `5xx > 5 %` (ventana 15 min) |

### Regla operativa de atención (consistente con `runbook-alertas.md`)
1. Cuando llega una alerta a **`#alertas-g1`**, correo o Issue `[ALERTA-OPS]`, el responsable de guardia registra hora Lima/UTC, servicio/entorno y `X-Request-Id`.
2. Valida `GET /health` y `GET /ready`, consulta logs JSON (`http_access`) en Render filtrando por `requestId` y revisa errores en Sentry.
3. Si el fallo corresponde a un despliegue reciente, aplica el procedimiento de [`runbook-alertas.md`](./runbook-alertas.md) y verifica la notificación de recuperación (`Monitor is UP`).
4. **Límite de alcance:** esta evidencia acredita la activación de canales y la recepción real en `#alertas-g1` (**O2**); la prueba provocada formal + recuperación (**O6**) y el ensayo de rollback bajo el runbook se documentan en su acta propia.

---

## 2. Verificación real de incidente y recepción de alerta en `#alertas-g1`

- **Alta del canal en Discord (`2026-12-11 08:59 Lima` / `13:59 UTC`):** UptimeRobot confirmó la conexión en `#alertas-g1` (`An UptimeRobot alert contact is now successfully added for this channel/user.`).
- **Incidente detectado en `G1 Marketplace BFF (/health)`:** durante la verificación de la regla Keyword se registró un estado `Down` en UptimeRobot (`1 incident`, duración total `16m 57s`).
- **Alerta de recuperación recibida en tiempo real (`2026-12-11 09:42 Lima` / `14:42 UTC`):**
  > `Monitor is UP: G1 Marketplace BFF (/health) (https://g1-marketplace-backend.onrender.com/health). It was down for 16 minutes and 57 seconds. Location: Falkenstein, Germany (Europe)`

---

## 3. Capturas de evidencia (sanitizadas, sin webhook ni correos personales)

1. **Estado `Down` registrado durante el incidente controlado en `G1 Marketplace BFF (/health)`:**
   ![Incidente Down registrado en UptimeRobot](./o1-o2-uptime/04-uptimerobot-bff-incidente-down.png)

2. **Alta del contacto de alerta y recepción real de la notificación en el canal del equipo Discord `#alertas-g1`:**
   ![Notificación real de UptimeRobot en Discord #alertas-g1](./o1-o2-uptime/05-discord-alertas-g1-recuperacion.png)
