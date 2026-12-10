# F-031 · Trazabilidad de documentación · Backend #156

Fecha de corte: 2026-12-01

Issue documental: [Backend #156 — TASK-F031-DOC-001](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/156)

Estado GitHub consultado antes de abrir esta propuesta: **abierto**, asignado a `saire22`, 0 comentarios y sin PR específica encontrada. Esta ficha se presenta como borrador para revisión en una PR separada.

Esta documentación se actualizó en una rama nueva basada en `origin/develop` `959735743f04eca40fe20aef56dafccac4ed03c0`; los cambios de implementación y QA actuales están separados en las PR #211 y #468.
Fuentes SPECS vigentes consultadas en `main`: [F-031 funcional](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/funcional/F-031-reordenar-compra.md), [UI](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/ui/F-031-reordenar-compra.md), [contrato API](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/contrato-api/F-031-reordenar-compra.md), [React](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/componentes-react/F-031-reordenar-compra.md) y [plan de seguimiento](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/plan/seguimiento/F-031-reordenar-compra.md).

Este corte documenta el avance que puede respaldarse en H4. No cierra #156 ni la funcionalidad F-031: los cambios de FE y BE están propuestos en las PR #211 y #468, ambas abiertas en borrador; la integración REAL sigue pendiente.

## Propósito y alcance

F-031 permite que un cliente copie al carrito actual las líneas elegibles de un pedido propio. El servidor debe autorizar el pedido, revalidar SKU, disponibilidad, cantidad y cotización actual, combinar líneas por SKU y explicar ajustes. No recrea un pedido ni reutiliza dirección, cupón o precio histórico. La UI debe dejar claro que la operación actualiza el carrito y que el checkout sigue siendo una acción posterior.

El plan F-031 establece implementación y pruebas con dobles en H4; la integración REAL, QA integral y cierre documental dependen de las puertas de entrada y el cierre S05/H6. La tarea `TASK-F031-DOC-001` pide enlazar especificaciones, implementación y pruebas, registrar referencias de Figma y decisiones, y documentar la operación y sus errores. Su DoD exige fuentes coherentes, evidencia REAL y revisión independiente; por ello este corte parcial no satisface el DoD completo.

## Fuentes y estado de especificaciones

| Fuente | Versión/estado observado | Qué fija | Referencia |
|---|---|---|---|
| Funcional F-031 | El encabezado describe el alcance; la tabla de estado registra implementación G1 local FE/BE con recibo idempotente y deja G6 REAL, I-01 e I-03 pendientes. | Pedido propio, elegibilidad por datos actuales, resultado parcial, no recrear compra ni reutilizar datos históricos. | [`SPECS/funcional/F-031-reordenar-compra.md`](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/funcional/F-031-reordenar-compra.md) |
| UI F-031 | Spec de origen sin versión/estado en su encabezado. | CTA “Agregar productos al carrito”; explica que no confirma una compra; resultado separa agregados, ajustados y no disponibles. | [`SPECS/ui/F-031-reordenar-compra.md`](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/ui/F-031-reordenar-compra.md) |
| V-016 | `0.1.0`, **En revisión**; enlace Figma: **Pendiente**. | Detalle privado del pedido y opción de reordenar; conocer el ID no concede acceso. | [`SPECS/ui/vistas/V-016-detalle-reordenado.md`](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/ui/vistas/V-016-detalle-reordenado.md) |
| O-008 | `0.1.0`, **En revisión**; enlace Figma: **Pendiente**. | Modal con el resultado de copiar líneas al carrito: agregadas, ajustadas y rechazadas. | [`SPECS/ui/overlays/O-008-resultado-reordenado.md`](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/ui/overlays/O-008-resultado-reordenado.md) |
| Contrato API F-031 | La fuente publicada en SPECS `main` define `POST /api/v1/orders/{orderId}/reorder`, JWT y cuerpo vacío, pero no publica `Idempotency-Key`. | Respuesta de carrito y ajustes; errores `404`, `409` y `503`; dependencias I-01/I-03. La cabecera permanece en discrepancia con la implementación propuesta. | [`SPECS/contrato-api/F-031-reordenar-compra.md`](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/contrato-api/F-031-reordenar-compra.md) |
| React F-031 | `0.1.0`, **En revisión**. | `ReorderAction` y `ReorderResultDialog`, estados y accesibilidad; detalla que el contrato API aún no publica `Idempotency-Key`. | [`SPECS/componentes-react/F-031-reordenar-compra.md`](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/SPECS/componentes-react/F-031-reordenar-compra.md) |
| Plan de seguimiento | Plan `0.1.0`; la matriz define H4 local y cierre S05/H6 con integración, QA y documentación. Sus filas de tareas y evidencia no reflejan todos los informes locales recientes. | Dependencias, responsables, DoD, puertas I-01/I-03/G-REORDER y registro de evidencia. | [`plan/seguimiento/F-031-reordenar-compra.md`](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/blob/main/plan/seguimiento/F-031-reordenar-compra.md) |

No se encontró una URL/frame de Figma en V-016 u O-008: ambos campos dicen “Pendiente”. No se inventa ni se deriva un enlace de Figma de capturas locales. V-016, O-008 y la especificación React permanecen en revisión; esta nota no aprueba su diseño.

### Decisión pendiente de homologación: idempotencia

El contrato API vigente en SPECS `main` no publica `Idempotency-Key`. Backend PR #468 propone UUID v4 y Frontend PR #211 la envía; la spec React `0.1.0` también indica que la API no ha publicado esa cabecera y marca la cuestión como abierta (V-016-OPEN-03). El informe FE #78 registra esta diferencia. Se documenta como discrepancia entre fuentes; no se cambia ninguna spec ni se declara el contrato homologado. Antes de integrar deben acordarse la cabecera, su formato y el comportamiento del cliente ante timeout/reintento.

## Implementación propuesta y operación observada

### Backend · cambios de #153/#155 en PR #468

La implementación de Backend para #153 y la evidencia QA de #155 están propuestas en [PR #468](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/468), abierta como borrador sobre `develop` `959735743f04eca40fe20aef56dafccac4ed03c0` desde `codex/f031-be153-reorder`. El avance sigue pendiente de revisión y no está fusionado.

El código propuesto en PR #468 expone `POST /api/v1/orders/:orderId/reorder`, exige sesión autenticada, cuerpo vacío y UUID v4 en `Idempotency-Key`. El servicio bloquea la operación salvo configuración de test con proveedores mock; valida el pedido con el proveedor de órdenes antes de consultar el carrito, recupera un recibo previo por titular + pedido fuente + clave, consulta disponibilidad/cotización actual para cada SKU y planifica agregados/ajustes. En la transacción bloquea al titular, verifica que el carrito no haya cambiado, añade los ítems elegibles con la cotización actual y guarda el recibo. Una repetición con la misma clave devuelve el recibo sin sumar de nuevo.

Errores observables en ese código incluyen `UNAUTHENTICATED`, `INVALID_ORDER_ID`, `IDEMPOTENCY_KEY_REQUIRED`, `REORDER_UNAVAILABLE`, `ORDER_NOT_AVAILABLE`, `ORDERS_INTEGRATION_UNAVAILABLE`, `COMMERCE_DATA_UNAVAILABLE` y `CART_CONFLICT`. La respuesta neutral de pedido no disponible evita revelar pedidos ajenos/no disponibles. El provider real de Ventas sólo se usa cuando la fuente se configura como real; la reordenación está explícitamente limitada a mock/test en el servicio actual. La ruta BFF propuesta en PR #211 tiene `REORDER_UI_ENABLED=false` por defecto.

El flujo BFF y los cambios de interfaz de Frontend para #77/#78 están propuestos en [PR #211](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/211), también en borrador.

### Evidencia por nivel

| Nivel | Evidencia consultada | Alcance y estado |
|---|---|---|
| FE propuesta con fixtures/mock | [PR #211 y la ficha de evidencia de #78](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/211), rama `codex/f031-fe77-reorder`, basada en el `develop` actual. | Repetición por root el 2026-11-30: `node node_modules/vitest/vitest.mjs run tests/components/reorder-components.test.tsx tests/components/order-detail-reorder.test.tsx tests/components/order-list-reorder.test.tsx` — 3 archivos, 14 pruebas, exit 0. El informe #78 conserva el corte previo de 13 como histórico y ahora añade esta repetición de 14 pruebas. La suite BFF registra 4 pruebas pasadas y Playwright 1 caso con Edge y `page.route`, simulando GET de detalle y POST BFF. Estas pruebas cubren presentación, estados, accesibilidad y límites HTTP bajo dobles; no llaman a Backend ni acreditan el comportamiento real del BFF o G6. Issue #78 sigue abierto. |
| BE propuesta con fixtures/mock | [PR #468 y la ficha de evidencia de #155](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/468), rama `codex/f031-be153-reorder`, basada en el `develop` actual. | Typecheck pasó; 4 suites/11 pruebas Jest pasaron. Ownership antes de mutar, replay de misma clave sin duplicar y uso de cotización actual se prueban con fixtures/dobles. Issue #155 sigue abierto. Los scans/DAST del informe son evidencia local acotada, no certificación integral. |
| PostgreSQL local temporal | Informe #155: PostgreSQL 16 desechable, sin volumen persistente; 1 suite/3 pruebas de integración pasaron, con migraciones locales aplicadas. | Valida transacción, concurrencia/idempotencia y rollback/ownership usando proveedores sintéticos. No es una integración con Ventas/Catálogo/Inventario REAL ni base compartida. Contenedor eliminado al terminar, según el informe citado. |
| Integración REAL | No se encontró evidencia de una operación completa autorizada contra G5/G6 ni de homologación de I-01, I-03 y G-REORDER. | **Pendiente/bloqueada.** No se afirma llamada REAL, pedido real ni aceptación de respuesta del sistema externo. |
| Despliegue | Los informes FE/BE citados son de worktrees y ejecuciones locales; no aportan evidencia de despliegue de esta funcionalidad. | **Sin verificar.** No hay evidencia aquí de release, endpoint desplegado o validación postdespliegue. |

Los comandos y resultados detallados están en las fichas incluidas en PR #211 y PR #468. No se volvieron a ejecutar durante esta edición documental; los resultados no equivalen a aprobación independiente ni a integración REAL.

## Estado GitHub, dependencias y decisiones

| Issue | Estado GitHub consultado por el coordinador | Relación con #156 y límite actual |
|---|---|---|
| Backend #156 | Abierto, asignado a `saire22`, sin comentarios al corte previo a esta propuesta. | Esta PR propone un corte documental parcial H4; el DoD integral y la revisión independiente siguen pendientes. |
| Backend #153 | Abierto; implementación propuesta en PR #468, abierta en borrador. | Tests locales registrados; no está integrado ni habilita por sí mismo G6. |
| Frontend #78 | Abierto; implementación/QA propuestos en PR #211, abierta en borrador. | La evidencia usa fixtures; no es autorización real ni integración desplegada. |
| Backend #155 | Abierto; QA de seguridad propuesto dentro de PR #468, abierta en borrador. | Scans y casos tienen alcance limitado; no equivalen a cierre de seguridad integral o prueba real. |
| Backend #154 | Abierto y bloqueado según preflight por I-01, I-03, G-REORDER y dependencias de integración. | Bloquea la demostración integrada de reorden; no se intenta resolver desde #156. |
| OPS #206 y #225 | Cerrados según el preflight del coordinador. | No sustituyen I-01/I-03/G-REORDER ni evidencia de integración de F-031. |

El estado de cada issue se registra separado del avance comprobado: un issue abierto puede tener evidencia local y un test verde no cambia su estado GitHub. Esta propuesta no cierra issues ni modifica el Project.

## Pendientes y próximo paso documental

1. Homologar en las fuentes de contrato el `Idempotency-Key` UUID v4 frente a la nota React que dice que el header no está publicado; registrar decisión aprobada y actualizar las referencias responsables.
2. Completar I-01, I-03 y G-REORDER y habilitar una prueba autorizada de extremo a extremo con Ventas y servicios de catálogo/precio/inventario, incluyendo negativos, timeout y trazas sin secretos/PII.
3. Revisar V-016, O-008 y React F-031; proporcionar/validar Figma o registrar formalmente que no aplica. No aprobar los diseños desde esta trazabilidad.
4. Revisar de forma independiente las PR #211 (FE #77/#78) y #468 (BE #153/#155), resolver la homologación del contrato y decidir su integración.
5. Añadir evidencia real autorizada y de despliegue cuando exista; actualizar plan y documentación operativa/errores y volver a evaluar el DoD de #156.

## Cobertura y límites de este corte

- Fuentes consultadas: issue #156 y dependencias/relacionados #153, #154, #155, #78; los enlaces públicos están arriba. El estado GitHub y dependencias se basa en la consulta del coordinador para este corte.
- Repositorios/referencias: Backend #156 en esta rama basada en `origin/develop`; implementación Backend #153/#155 en PR #468 y Frontend #77/#78 en PR #211; specs enlazadas a `main`.
- Se revisó la fuente SPECS `main` enlazada en la tabla. No se volvió a consultar GitHub Projects; por tanto, su columna/estado no se afirma aquí.
- No se ejecutaron pruebas ni scans durante la edición documental. Los resultados de código corresponden a las validaciones declaradas en PR #211 y PR #468; CI y revisión independiente de ambas siguen pendientes.
- No se usaron credenciales, servicios externos, pedidos reales o datos personales. Esta propuesta documental no acredita una integración REAL y se mantiene en borrador para revisión.
