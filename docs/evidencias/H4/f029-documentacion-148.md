# TASK-F029-DOC-001 (#148): filtros del historial de pedidos

**Corte documental:** 2026-12-01. **Issue #148:** abierto, asignado a `saire22`, sin comentarios; búsqueda por `TASK-F029-DOC-001` no localizó PR. Esta ficha documenta evidencia y discrepancias locales; no declara terminado F-029 ni cierra #148.

## Contexto, alcance y fuentes

F-029 añade filtros al historial propio de pedidos. La entrega de H4 contempla interfaz y lógica G1 con dobles; el plan sitúa el cierre integral en S05/H6 (semanas 15–16), sujeto a integración, QA y despliegue. La planificación no acredita ejecución ni aprobación.

Fuentes SPECS consultadas en `origin/develop` `aafa0064379325f7bb910d45115d89b4e0bc21f8`:

- [Seguimiento F-029](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/aafa0064379325f7bb910d45115d89b4e0bc21f8/plan/seguimiento/F-029-filtrar-historial-pedidos.md) y [plan de implementación](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/aafa0064379325f7bb910d45115d89b4e0bc21f8/plan/funcionalidades/F-029-filtrar-historial-pedidos.md).
- [Spec funcional](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/aafa0064379325f7bb910d45115d89b4e0bc21f8/SPECS/funcional/F-029-filtrar-historial-pedidos.md), [contrato API](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/aafa0064379325f7bb910d45115d89b4e0bc21f8/SPECS/contrato-api/F-029-filtrar-historial-pedidos.md), [spec UI](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/aafa0064379325f7bb910d45115d89b4e0bc21f8/SPECS/ui/F-029-filtrar-historial-pedidos.md), [vista V-015](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/aafa0064379325f7bb910d45115d89b4e0bc21f8/SPECS/ui/vistas/V-015-historial-pedidos.md) y [spec React](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/aafa0064379325f7bb910d45115d89b4e0bc21f8/SPECS/componentes-react/F-029-filtrar-historial-pedidos.md).
- Backend inspeccionado en `origin/develop` `959735743f04eca40fe20aef56dafccac4ed03c0`; Frontend #74 se revisó en el cambio de QA publicado como PR #210, sobre `develop` `89337357c97fa377e901ee3e86249d328d86d273`.

Las fuentes describen filtro por estado, rango `from/to` de diseño y paginación. El H-03 publicado para Ventas documenta `estado` y `page`; `from/to` no tiene soporte externo publicado. La spec funcional y UI indican que el rango no se debe habilitar como funcional hasta que Ventas publique un contrato equivalente. V-015 permanece **En revisión** y su enlace Figma está **Pendiente**.

## Trazabilidad: spec ↔ código ↔ pruebas

| Requisito / contrato | Código actual | Evidencia de pruebas | Estado y límite |
| --- | --- | --- | --- |
| Historial propio; identidad derivada de sesión/JWT y no de `customerId` enviado por navegador | BE `orders.controller.ts` requiere `request.user.sub` y bearer; `orders.service.ts` enruta según `ORDERS_SOURCE`. FE BFF `src/app/api/orders/me/route.ts` conserva los parámetros permitidos y no reenvía identidad del cliente. | BE `test/orders.e2e-spec.ts` y FE `tests/server/orders-me-route.test.ts`; las pruebas locales usan guard/provider o transportes simulados y fixtures. | La cobertura local no prueba la identidad que acepta G5 ni ownership desplegado. No se verificó configuración del hosting.
| Estado y paginación; página local base 0 a Ventas base 1 | `src/orders/dto/orders-query.dto.ts` valida `page`, `pageSize` y catálogo de estados. `src/orders/providers/g5-orders.provider.ts` mapea `state` a `estado`, incrementa la página y valida la forma de respuesta. | `src/orders/providers/g5-orders.provider.spec.ts` simula `HttpService` y verifica mapeo/respuesta; E2E de Backend cubre flujo etiquetado MOCK. | Pruebas de provider y fixtures no acreditan request/response REAL, homologación ni servicio G5 habilitado.
| Rango invertido o mayor a un año se rechaza antes de consultar; cero resultados es válido y se puede limpiar; día `YYYY-MM-DD` no se desplaza | BE `parseOrdersQuery` rechaza formato/rango con 400 antes de invocar el provider. FE `OrdersHistory` muestra errores del rango, serializa fechas seleccionadas y permite limpiar cero resultados. | FE #74: PR #210 registra 16/16 pruebas focales de componentes y 2/2 E2E con fixtures. Los rangos inválidos no crean una consulta adicional; el E2E comprueba el query interceptado. | MOCK/LAB de UI/BFF, no consulta Ventas ni valida fecha/zona horaria en fuente externa. No habilita `from/to` en integración. La PR #210 está abierta en borrador; #74 continúa abierto.
| Contrato externo de filtros de fecha | El código BE admite `from/to` y, cuando llegan al provider, los traduce a `desde/hasta`. `g5-orders.provider.spec.ts` afirma ese mapeo usando un doble HTTP. FE expone y serializa los campos localmente. | Pruebas de componente/provider y E2E fixture únicamente. | **Brecha abierta:** el contrato H-03 no publica `desde/hasta` y la spec UI/funcional mantiene el rango deshabilitado hasta acuerdo de Ventas. La prueba con doble solo demuestra comportamiento del código. Resolver contrato/alcance y reconciliar habilitación antes de presentar o activar fechas REAL.
| Estados, errores y transiciones | BE establece `Cache-Control: no-store`; etiqueta la fuente `MOCK`, `REAL` o `UNCONFIGURED`; el guard requiere sujeto y Bearer. El DTO responde 400 para parámetros/formato/rango inválidos; la ruta requiere autenticación. FE muestra error/reintento y estados vacíos/diferenciados. | FE #74 cubre aplicar/limpiar, 503 y reintento, 401, malformed response; E2E fixture cubre listado filtrado, detalle/seguimiento, 401 y 404 neutral. | El ensayo FE es local con API interceptada. No equivale a revisión de frames, compatibilidad visual aprobada ni verificación de respuestas desplegadas. Los códigos de errores de proveedor no se certificaron con servicio real.

## Resultado de QA funcional FE #74 disponible

La evidencia local de FE #74 se incorporó a la PR #210, que parte del `develop` FE `89337357c97fa377e901ee3e86249d328d86d273`. Registra Vitest focal 16/16 y Playwright 2/2 en Microsoft Edge con respuestas `page.route` sintéticas. Los rangos invertido y de más de un año no aumentan el conteo de `fetch` sobre la carga inicial. La PR sigue abierta en borrador; el issue #74 no se cierra por esa evidencia.

La prueba de fecha confirma serialización local `YYYY-MM-DD`; no es contrato ni request real a Ventas. No se usaron credenciales, pedidos/endpoints reales, Backend, G5, CI, staging o producción. #74 sigue abierto y su evidencia está sin publicación/revisión independiente al corte de esta ficha.

## Operación y errores observables en código

- Parámetros desconocidos, paginación/formato inválidos y rangos invertidos o mayores a un año se rechazan con 400 antes del provider. FE ofrece validación local para el rango; Backend debe seguir siendo la validación autoritativa.
- El handler requiere identidad `sub` y `Bearer`; las pruebas locales ejercitan sesión/fixtures según cada suite, no identidad real de G5.
- `ORDERS_SOURCE=mock` solo opera fuera de producción y etiqueta `X-Orders-Source: MOCK`; fuente no configurada o no disponible falla cerrado. En la ruta se define `Cache-Control: no-store`. Errores 503/reintento y estados 401/404 se documentan mediante fixtures FE; no se afirma que una fuente externa haya producido esas respuestas.
- No se verificaron logs, métricas, alertas, latencias, configuración desplegada o respuesta REAL. La configuración de hosting/variables no se inspeccionó y no se utilizaron secretos.

## Decisiones abiertas, dependencias y límites

- **Fechas upstream:** decidir con Ventas si publicará filtro externo inclusivo de fechas y sus nombres/semántica. Hasta entonces, no declarar `from/to` soportado REAL. Resolver también la diferencia entre la UI/spec que lo mantiene pendiente y el código actual que acepta y mapea `from/to`.
- **Diseño:** no se encontró URL/frame Figma verificable para V-015; su spec mantiene el enlace pendiente y el estado En revisión. No se presume aprobación visual ni estados de frames existentes.
- **Integración:** BE #146 está abierta/bloqueada por I-03 y su dependencia #142. Requiere autorización, contrato/fuente homologados y comprobaciones positivas/negativas/timeout con traza; este trabajo no intenta ni desbloquea ese gate.
- **QA y cierre:** BE #147 y FE #74 permanecen abiertas. La evidencia FE está en la PR #210, todavía en borrador; BE #145 y FE #73 están cerradas. Falta revisión independiente, aceptación de diseño que aplique, CI/PR, integración REAL y prueba desplegada antes de cierre integral H6. Los estados de planificación H4/H6 no sustituyen estos gates.

No se ejecutaron pruebas en esta tarea ni se modificó código. No se declara integración, soporte de filtros de fecha en Ventas, despliegue, Figma aprobado, ni cierre de #146 o #148.
