# A01 · Aislamiento entre cuentas

**Corte LOCAL/MOCK:** base `origin/develop` `2dc056a3a79822227c9752aeab76e9227dba42e1`; SHA probado en esta rama `ae1543af7c9b2bdc07f7765211437219aca97b1e`. Suites con fixtures/dobles; sin llamadas a G5/G2 ni proveedores reales. PR [#482](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/482) y [#483](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/483) siguen en revisión; no se modificaron sus archivos. Issues BE [#153](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/153) y [#158](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/158) quedan abiertas. Despliegue y validación REAL: **NOT_RUN**.

| Flujo | Cobertura y resultado esperado | Ejecución de este corte |
| --- | --- | --- |
| Historial | `test/f028-qa-security.e2e-spec.ts`: A/B aislados por `sub` verificado; no se aceptan filtros de identidad falsificados. | LOCAL/MOCK · PASS |
| Detalle | `test/orders.e2e-spec.ts`: pedido propio visible; ajeno e inexistente responden igual, sin revelar ID. | LOCAL/MOCK · PASS |
| Tracking | `test/a01-account-isolation.e2e-spec.ts`: A/B ven su tracking sintético; B sobre el pedido de A recibe el mismo 404 que para uno inexistente y no consulta el inbox. | LOCAL/MOCK · PASS |
| Direcciones | `src/checkout/checkout.service.spec.ts`: B recibe su carrito sintético, intenta cotizar con `ADR-A01-A` y se rechaza antes de cotizar; carritos y quote de A/B quedan sin cambios y no se escribe. | LOCAL/MOCK · PASS |
| Recompra | `src/orders/reorder.service.spec.ts`: rechazo de pedido ajeno antes de leer/modificar carrito; recibo idempotente acotado al owner. Persistencia actual de `test/orders-reorder.integration-spec.ts`: **NOT_RUN**; no se reutiliza la evidencia PostgreSQL F-031 de una base anterior. | LOCAL/MOCK · PASS; PostgreSQL REAL · NOT_RUN |

## Comandos y verificación

- `npm run test:unit -- --runTestsByPath src/checkout/checkout.service.spec.ts` — **PASS:** 1 suite, 52 tests.
- `npm run test:e2e -- --runTestsByPath test/f028-qa-security.e2e-spec.ts test/orders.e2e-spec.ts test/a01-account-isolation.e2e-spec.ts` — **PASS:** 3 suites, 21 tests.
- `npm run test:unit -- --runTestsByPath src/checkout/checkout.service.spec.ts src/orders/reorder.service.spec.ts src/orders/orders-tracking.service.spec.ts` — **PASS:** 3 suites, 62 tests.
- `npm run typecheck -- --pretty false` — **PASS**; `git diff --check` — **PASS**.

La matriz describe fixtures y dobles locales; no prueba autorización de Ventas, datos reales, persistencia compartida ni comportamiento desplegado. La integración PostgreSQL actual no se ejecutó: `docker ps` no pudo conectar con Docker Desktop. No se usaron `.env`, secretos ni DB compartida. Evidencia REAL y despliegue: pendiente.
