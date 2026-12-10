# Reestimación condicionada S03–S05 — #219 — 03/11/2026

La implementación y QA local de F-036–F-040 tiene resultados actuales; no se estima reconstruir lo ya probado. F-039 incorpora conexión autenticada local. Los siete E2E conectados son con proveedores controlados, no prueba REAL.

| Bloque restante | Esfuerzo propio preliminar | Dependencia y salida |
|---|---|---|
| Alinear F-039 y revisión funcional | 0.5–1 día, más correcciones si aparecen | Fernando/PO aceptan semántica y revisor registra resultado |
| Homologar favoritos con G6/G7 y web desplegada | 1–2 días efectivos, excluye espera | URLs/SHAs, contratos/grants/datos A/B y positivo/negativo/vacío/timeout autorizados |
| CSAT REAL y ciclo prompt | No estimable hasta contrato; preparar casos propios ya es posible | I-03/I-04/G-PROMPT: autoridad, lectura/show/dismiss, motivos, política y Ventas/G5 |
| QA checkout/eventos #102/#103 | 1–2 días efectivos una vez disponible el sistema | F-034 y F-032/F-035 con eventos/datos y entorno autorizados |
| Cierre documental y verificación final | 0.5–1 día más revisión | Evidencias por criterio, DAST aplicable y aceptación de revisores |

Son estimaciones propuestas de trabajo de Diego, no compromisos del equipo ni cambio de semanas académicas. No se comprometen fechas calendario sin capacidad y disponibilidad confirmadas. El calendario H5/H6 depende de esas liberaciones; revisar después de cada gate y ante hallazgos.

## Confirmaciones pendientes

- Evento I-05: la documentación cita Ventas y webhook pedidos.envio.estado_actualizado v1.0.0; falta confirmar emisor/receptor, transporte/auth, entrega, retry y deduplicación con los responsables.
- Carga: no hay autorización concreta de URL, owner, ventana, RPS/concurrencia/duración, datos sintéticos, umbrales y parada. #219 pide confirmarla; no autoriza por sí sola ejecutar carga.
- Equipo: capacidad y fechas por entregable aún sin confirmación. Mantener responsables del plan; no absorber sus implementaciones.
- Revisión de Jim pendiente. #219 sigue abierta hasta confirmar y aceptar lo anterior.

## Actualización de reestimación S3–S5 y cierre de decisiones — 09/12/2026 UTC

### 1. Proveedor del evento H-05 confirmado (`BE #220` / `BE #320`)
Queda **confirmado** el flujo completo del evento **I-05 / H-05**:
- **Origen:** Despacho (**G2**) origina el cambio de estado de envío.
- **Emisor y contrato:** Ventas (**G5**) emite `ShipmentStatusUpdated 1.0.0` hacia `POST /api/v1/webhooks/ventas/envios`.
- **Consumidor:** Marketplace (**G1**) valida `X-Webhook-Token`, persiste idempotencia en `shipment_event_inbox` y dispara el correo C-002 (acreditado en [BE #320](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/320) cerrada y [FE #103](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/103) cerrada el `09/12/2026 UTC`).

### 2. Reestimación actualizada S3–S5 (corte 09/12/2026, capacidad y fechas)

**Capacidad disponible declarada:**
- `DiesmEsp`: disponibilidad continua (sin restricción horaria por decisión del PO) para ejecución QA, corrección/PRs y cierre documental en G1.
- `saire22` / `JimSegovia` / `LeonidasGarcia` / `GiulianoMaPe`: capacidad de revisión/aprobación en GitHub, operación APIM QA (`LeonidasGarcia`) y cierre de issues en bloques coordinados de P3.

**Fuente de las fechas:** fechas completadas tomadas de merges/cierres reales en GitHub (`08–09/12/2026`); ventana de G6 confirmada por su equipo (`09/12 10:00–13:00` Lima); ventanas aún sin confirmación de terceros marcadas explícitamente como **fecha objetivo**.

| Bloque S3–S5 / H5–H6 | Estado al 09/12/2026 | Capacidad / responsables | Fecha (confirmada u objetivo) |
|---|---|---|---|
| Favoritos `F-036`–`F-039` funcional + integración `F-036`–`F-038` | **Cerrado** (`FE #88/#90/#92/#94` y `BE #177/#182/#187` cerradas) | `DiesmEsp`, `saire22`, `JimSegovia` | **Completado** `08–09/12/2026` (fuente: GitHub) |
| `F-040` / CSAT `O-009` (BE, BD, Doc, FE y APIM QA rev. 10) | **Implementado y en `main`** (`BE #195/#196/#199`, `FE #95` cerradas; `FE #263` en `main` `674ab45`) | `DiesmEsp`, `LeonidasGarcia`, `GiulianoMaPe`, `saire22` | **Fecha objetivo:** `09/12/2026` (sujeta a `api-key` APIM QA + respuesta/ajuste de G5 Postventa para `BE #197` / `FE #96` / `BE #214`) |
| `BE #192` (`F-039` G6 versión `8af13e43` + negativos) | **Ventana confirmada con G6** (solo lectura; timeout cubierto por mock/cliente HTTP según límite de G6) | `DiesmEsp` + equipo G6 + `saire22` | **Confirmada:** `09/12/2026 10:00–13:00` Lima (`15:00–18:00` UTC, fuente: respuesta equipo G6) |
| QA seguridad (`BE #178/#183/#188/#193/#198`) | **DAST staging ejecutado en verde** (`48239023287` contra `g1-marketplace-backend-staging.onrender.com`; `#193` espera cierre `#192`) | `saire22`, `DiesmEsp` | **Fecha objetivo de cierre:** `09–10/12/2026` (pendiente revisión de `saire22`) |

### 3. Decisión sobre alcance final de pruebas de carga (`BE #306` / `BE #391`)
- **[BE #306](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/306)** y **[BE #391](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/391)** ([evidencia en `291-292-137-cobertura.md`](../../H5/291-292-137-cobertura.md) vía `BE #396` y [checklist-release.md](../../H5/checklist-release.md)) acreditan la corrida **local en Docker con terceros simulados** mediante k6 (`5` escenarios: carga de catálogo, carrito idempotente, estrés hasta quiebre, spike y soak).
- **Alcance final registrado:** se acepta la **corrida local en Docker con terceros simulados** como alcance final de carga para esta entrega, dado que el entorno compartido en Render / módulos externos no autoriza pruebas de carga/estrés sin ventana expresa de todos los responsables. Si posteriormente se autorizara una ventana en entorno compartido, se registrará por separado con autorización y parámetros explícitos.
