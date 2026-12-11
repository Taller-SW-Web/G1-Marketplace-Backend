# Evidencia O1 · Monitor externo de disponibilidad (BFF `/health` y Frontend)

- **Responsable:** Responsable técnico de Observabilidad (G1 Marketplace)
- **Categoría:** Observabilidad · **O1** (`Monitoreo externo de disponibilidad del BFF y del sitio`)
- **Herramienta:** UptimeRobot (plan gratuito, sondeo externo cada 5 minutos) + respaldo automatizado en GitHub Actions (`.github/workflows/observability-alert.yml`)
- **Fecha y hora:** `2026-12-11` (`08:59` – `09:48` hora Lima / `13:59` – `14:48` UTC)

---

## 1. Monitores externos configurados en UptimeRobot

| Monitor | Tipo | URL vigilada | Condición de salud | Frecuencia | Estado verificado |
|---|---|---|---|---|---|
| `G1 Marketplace BFF (/health)` | **Keyword (`KW`)** | `https://g1-marketplace-backend.onrender.com/health` | Presencia de `UP` (`Start incident when keyword does not exist`) | Cada `5 min` | ✅ **Up** |
| `G1 Marketplace Frontend (Vercel)` | **HTTP(s)** | `https://g1-marketplace-frontend.vercel.app/` | Respuesta HTTP `2xx` | Cada `5 min` | ✅ **Up (`100 %`)** |

---

## 2. Verificación complementaria del endpoint y workflow

- **Sondeo directo a `GET https://g1-marketplace-backend.onrender.com/health`** (`2026-12-11T14:40:49Z`):
  - Respuesta: `HTTP 200 OK`
  - `X-Request-Id`: `47af2cd4-4863-4dea-8097-015ad998aaec`
  - Cuerpo: `{"status":"UP","service":"g1-marketplace-backend","environment":"production","database":{"connected":true},"timestamp":"2026-12-11T14:40:49.534Z"}`
- **Workflow complementario en `main`:** [`.github/workflows/observability-alert.yml`](../../../../.github/workflows/observability-alert.yml) (PR `#460`, fusionado `2026-12-04`) comprueba `/health` y `/metrics` (ventana móvil 15 min) cada 15 min — último run en verde verificado el `2026-12-11T11:43:30Z` ([run 48775728934](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48775728934)).

---

## 3. Capturas de evidencia (sanitizadas, sin secretos ni datos personales)

1. **Panel `Monitors` de UptimeRobot mostrando ambos monitores en verde (`Up`, intervalo `5 min`):**
   ![Monitores UptimeRobot en verde](./o1-o2-uptime/01-uptimerobot-monitores-verde.png)

2. **Detalle e historial del monitor `G1 Marketplace BFF (/health)` en estado `Up`:**
   ![Detalle monitor BFF /health en verde](./o1-o2-uptime/02-uptimerobot-bff-health-up.png)

3. **Detalle e historial del monitor `G1 Marketplace Frontend (Vercel)` en estado `Up` (`100 %`, `0 incidents`):**
   ![Detalle monitor Frontend Vercel en verde](./o1-o2-uptime/03-uptimerobot-frontend-up.png)
