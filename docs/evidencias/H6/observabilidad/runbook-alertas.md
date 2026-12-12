# Runbook de alertas de observabilidad · O7 / BE #224

**Estado:** procedimiento operativo vigente sobre alertas activas (`BE #460` fusionado el `2026-12-04`; monitores O1 y canales O2 activos desde `2026-12-11`).

> **Estado real verificado (`2026-12-11`):**
> - **Activos:** workflow `.github/workflows/observability-alert.yml` en `main` (último run en verde [`48775728934`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/48775728934), `2026-12-11T11:43:30Z`), monitores externos **UptimeRobot** cada 5 min sobre `/health` y el sitio web ([O1](./O1-monitor-externo.md)), canales de alerta **Discord `#alertas-g1`**, correo de guardia y GitHub Issues `[ALERTA-OPS]` ([O2](./O2-canal-alerta.md)), y endpoints `/ready` y `/metrics` con proveedores G5/G6/G7 (`BE #587`).
> - **Simulacro O6:** la [prueba del 11 de diciembre](./O6-prueba-alerta.md) registra la detección y los avisos de caída y recuperación en Discord. El backend permaneció disponible durante el simulacro. El ensayo de rollback de referencia está en [H5](../../H5/rollback-runbook.md).

## Responsables y escalamiento

| Nivel | Responsable | Cuándo interviene |
| --- | --- | --- |
| Primera atención | Andrés Morales (`@andreus710`) | Atiende la alerta, diagnostica el incidente y ejecuta el rollback en Render o Vercel cuando la causa es un despliegue propio. |
| Escalamiento | Diego Espinoza (`@DiesmEsp`) y Jim Segovia (`@JimSegovia`) | Intervienen si el servicio no se recupera, falla CI/CD o se necesita coordinar un rollback. Diego apoya en CI/CD y despliegue. Jim coordina la decisión de corte y la comunicación con G2, G5, G6 o G7 si corresponde. |

Registra quién tomó el incidente y a qué hora.

## Diagnóstico inicial

1. Anota la hora en Lima y UTC, el servicio y entorno afectados, el SHA **Live** y el enlace al aviso recibido (`#alertas-g1`, correo o issue `[ALERTA-OPS]`).
2. Si la alerta es del backend, consulta `GET /health`. Un `200` con `status: UP` y `database.connected: true` confirma la salud básica. Consulta `GET /ready` para revisar dependencias G5, G6 y G7 cuando la ruta esté desplegada en ese entorno. Si UptimeRobot reporta `Keyword Does Not Exist` y el endpoint está sano, compara la palabra configurada en el monitor con el cuerpo actual de la respuesta.
3. Toma el `X-Request-Id` de la respuesta y búscalo completo en los logs de Render con `"requestId":"<UUID>"`. En `http_access` puedes revisar el método, la ruta normalizada, el estado y la duración. Si la solicitud no devolvió un identificador, registra esa ausencia y usa la hora y la ruta para acotar la búsqueda.
4. Si la alerta corresponde al frontend, verifica la página que vigila el monitor y consulta los logs de Vercel. Para un pico de errores, revisa el proyecto del servicio afectado en [Sentry (O5)](./O5-captura-errores-sentry.md).

**Umbrales activos en `observability-alert.yml`:** ventana móvil 15 min; fallo de `/health` (`HTTP != 200`), BD desconectada, latencia `> 3000 ms`, indisponibilidad de `/metrics` o respuestas `5xx > 5 %` (`>= 20` solicitudes). **Umbrales activos en UptimeRobot:** fallo de Keyword `UP` en `/health` o fallo HTTP en la web cada 5 min.

## Recuperación y registro

1. Si el diagnóstico apunta a un despliegue propio, identifica el último SHA estable y sigue el [procedimiento de rollback H5](../../H5/rollback-runbook.md). Registra el SHA de destino, el SHA que quedó **Live** y la hora del cambio. Si la causa no está clara o el servicio sigue degradado, aplica el escalamiento anterior.
2. Repite la comprobación que falló. Para el backend, registra hora, HTTP, estado, conexión a BD y `X-Request-Id` de `/health`; verifica `/ready` o `/metrics` si motivaron la alerta. Para el frontend, vuelve a abrir la página vigilada.
3. Cierra el incidente cuando la comprobación vuelva a pasar y la señal que abrió el aviso se haya normalizado. Guarda el enlace al mensaje `Monitor is UP` para UptimeRobot o al run en verde para GitHub Actions, según el origen de la alerta. Registra el diagnóstico y la acción tomada sin publicar credenciales ni datos personales.
