# A01 · Aislamiento entre cuentas

**Corte LOCAL/MOCK:** base `origin/develop` `2dc056a3a79822227c9752aeab76e9227dba42e1`; SHA de pruebas `7e89226a6ca70a951dce190b83dc4fc500658236`. Sin llamadas a G5/G2, proveedores reales ni PostgreSQL; sin despliegue. **REAL: NOT_RUN.** PR [#482](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/482) y [#483](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/483) siguen en revisión; no se modificaron sus archivos. Issues BE [#153](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/153) y [#158](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/158) quedan abiertas.

| Flujo | Cobertura y resultado esperado | Ejecución de este corte |
| --- | --- | --- |
| Historial | `test/f028-qa-security.e2e-spec.ts`: A/B aislados por `sub` verificado; no se aceptan filtros de identidad falsificados. | LOCAL/MOCK · NOT_RUN |
| Detalle | `test/orders.e2e-spec.ts`: pedido propio visible; ajeno e inexistente responden igual, sin revelar ID. | LOCAL/MOCK · NOT_RUN |
| Tracking | `test/a01-account-isolation.e2e-spec.ts`: A/B ven su tracking sintético; B sobre el pedido de A recibe el mismo 404 que para uno inexistente y no consulta el inbox. | LOCAL/MOCK · NOT_RUN |
| Direcciones | `src/checkout/checkout.service.spec.ts`: B recibe su carrito sintético, intenta cotizar con `ADR-A01-A` y se rechaza antes de cotizar; carritos y quote de A/B quedan sin cambios y no se escribe. | LOCAL/MOCK · NOT_RUN |
| Recompra | `src/orders/reorder.service.spec.ts`: rechazo de pedido ajeno antes de leer/modificar carrito; recibo idempotente acotado al owner. Persistencia PostgreSQL de `test/orders-reorder.integration-spec.ts`: no ejecutada. | LOCAL/MOCK · NOT_RUN |

## Comandos y verificación

- `npm run test:e2e -- --runTestsByPath test/f028-qa-security.e2e-spec.ts test/orders.e2e-spec.ts test/a01-account-isolation.e2e-spec.ts` — **NOT_RUN:** 0/3 suites; reintentado con caché local explícita para SWC, mismo fallo antes de cargar pruebas (`@swc/core`: `Failed to load native binding`).
- `npm run test:unit -- --runTestsByPath src/checkout/checkout.service.spec.ts src/orders/reorder.service.spec.ts src/orders/orders-tracking.service.spec.ts` — **NOT_RUN:** 0/3 suites; reintentado con la misma configuración de caché local, mismo error de binding.
- `npm run typecheck -- --pretty false` — **PASS**.
- `git diff --check` — **PASS**.

La matriz describe fixtures y dobles locales; no prueba autorización de Ventas, datos reales, persistencia compartida ni comportamiento desplegado. No se instaló desde red ni se usaron `.env`, secretos o DB. Evidencia de ejecución funcional completa y validación REAL: pendiente.
