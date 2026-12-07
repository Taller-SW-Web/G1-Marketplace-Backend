# F-023 — Resumen de compra y envío: trazabilidad y evidencia local

**Corte local histórico (26/11/2026):** base evaluada `f17896d7ee24876ffd33db1bb7dd91d65623ed37`. La actualización del 06/12/2026 registra por separado la evidencia posterior y el alcance aceptado de #119; no presenta la ejecución local como prueba de integración o despliegue.

## Fuentes de alcance y diseño

- [Seguimiento F-023](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/plan/seguimiento/F-023-calcular-resumen-envio.md), que enlaza especificaciones funcional, API, UI y React.
- Especificaciones funcional/API/UI/React y visualización V-011 referenciadas desde ese seguimiento.
- [Canvas Checkout, Figma](https://www.figma.com/design/k6JZRdgbO7YtZXeFqygE8p/Mockups?node-id=1-5&p=f&t=PXeKrikbDjSdUQ5l-0): referencia visual; no se declara revisión/aprobación visual independiente.
- Implementación BE: [PR #236](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/236), mergeada; parte F-023 de F-022–F-024.
- Pruebas negativas locales: [PR #270](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/270), mergeada; su alcance es F-022–F-025, no modifica runtime.
- FE: [PR #108](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/108), referenciada en la matriz de QA como implementación F-022–F-024; no se revalidó en este corte.

## Relación entre criterios y evidencia

| Criterio / riesgo | Evidencia en backend | Límite |
|---|---|---|
| Cotización ligada a dirección y versión/líneas autoritativas del carrito | `src/checkout/checkout.service.spec.ts`; creación condicionada a dirección propia y versión vigente | Prueba local con dobles; no demuestra I-01/I-06 REAL. |
| Rechazar una respuesta del proveedor que no corresponde al snapshot y preservar la cotización activa | `src/checkout/checkout.service.spec.ts` | No invoca Despacho REAL. |
| No aceptar una cotización vencida; cotización aislada por titular | `src/checkout/checkout.service.spec.ts`, `src/checkout/quotes.service.spec.ts` | No acredita persistencia compartida ni comportamiento en despliegue. |
| Coste/plazo no se presentan como gratuidad ante fallo | Rechazo seguro de respuesta incoherente; pruebas negativas de checkout documentadas en [evidencia de seguridad local](checkout-f022-f025-security-local.md) | Verificar el mapeo/copy de UI con QA Frontend; no afirmar validación visual. |
| Una respuesta tardía no debe reemplazar otra cotización, incluso con ID reutilizado | `src/checkout/checkout.service.spec.ts` | Prueba de concurrencia local, sin proveedor real. |
| Contrato HTTP, autenticación/ownership y errores | `test/checkout.e2e-spec.ts` (alcance de PR #236); pruebas de regresión de checkout | Evidencia histórica de PR; el comando de esta ficha no volvió a ejecutar E2E. |

## Ejecución reproducible del corte local

- `npm run test:unit -- --runTestsByPath src/checkout/checkout.service.spec.ts src/checkout/quotes.service.spec.ts src/checkout/external/mock-http.adapter.spec.ts` — **3 suites, 54 pruebas aprobadas**.
- `npm run typecheck` — **aprobado**.
- Configuración: worktree local, Node/npm del entorno, dobles/fixtures; sin llamadas a APIs externas ni servicios compartidos.
- La evidencia histórica quedó versionada en la [PR documental #426](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/426).

## Operación y errores del resumen

- Según el [contrato Checkout del BFF](../../contratos/checkout-h4.openapi.yaml), `POST /api/v1/checkout/quotes` usa el carrito vigente del titular, `cartVersion` y una dirección propia. El cliente no fija importes, líneas ni coste/plazo de envío.
- Un carrito que cambió devuelve `409 CART_CHANGED`; una dirección que no se encuentra para el titular, `404 ADDRESS_NOT_FOUND`. Si la cotización ya no está vigente, el flujo que la usa devuelve `409 QUOTE_EXPIRED` y exige cotizar de nuevo.
- Para cotización exacta de envío, el contrato prevé `409 NO_SHIPPING_COVERAGE` o `409 SHIPPING_QUOTE_NOT_EXACT` según el caso y `503 QUOTE_UNAVAILABLE` ante un fallo o timeout de Despacho. Un fallo no se presenta como envío gratis ni habilita avanzar con una cotización inválida. Esto describe el contrato, no una prueba de timeout real.

## Evidencia posterior y alcance del cierre (06/12/2026)

- **QA funcional y seguridad:** [FE #62](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/62#issuecomment-7197768745) cerró la QA de UI con dobles (cambio de dirección, expiración, carrito obsoleto y error sin mostrar envío gratis). [Backend #120](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/120#issuecomment-7462787525) cerró la QA de scope, titularidad e importes en entorno propio, con revisión de CI y ZAP. Ninguna sustituye la homologación de proveedores.
- **Despacho:** la [PR #499](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/499) implementó la cotización exacta G2 y está incluida en el [despliegue de `d89622c`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47683096815). La publicación del código no demuestra que se ejecutara una cotización real con G2.
- **Integración parcial acreditada:** [#119 cerró por alcance aceptado](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/119#issuecomment-7463100353). La [ventana del 03/12](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/119#issuecomment-7463061017) acredita el recorrido real G1 ↔ Ventas: positivo `PAGADO` y rechazo `PAGO_NO_COMPLETADO`. El pago es simulado por diseño; esa ventana usó envío fijo y no prueba la cotización G2.
- **Fuera del cierre:** siguen sin acreditarse la homologación desplegada I-01 (Productos/G6), la cotización real I-06 (Despacho/G2) y el timeout técnico de F-023. El cierre de #119 remite a #291, #298, #123 y #158 para seguimiento. No se declara terminada la integración F-023 ni validado el snapshot autoritativo conjunto.

## Revisión

Revisión independiente de esta actualización para [#121](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/121): **pendiente**. Cotejar fuentes, enlaces y alcance de la evidencia; la revisión documental no libera los gates de integración pendientes.
