# A01 · Aislamiento entre cuentas

**Pruebas LOCAL/MOCK:** base de las ejecuciones locales `origin/develop` `2dc056a3a79822227c9752aeab76e9227dba42e1`; SHA probado `ae1543af7c9b2bdc07f7765211437219aca97b1e`. La rama del PR se sincronizó luego con `origin/develop` `9f7efa16c3554d48cc674381f10f5b62234882cb`; el merge incorporó catálogo y `.env.example`, sin tocar archivos A01. Suites con fixtures/dobles; sin llamadas a G5/G2 ni proveedores reales. PR [#482](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/482) y [#483](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/483) siguen en revisión; no se modificaron sus archivos. Issues BE [#153](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/153) y [#158](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/158) quedan abiertas. Despliegue y validación REAL: **NOT_RUN**.

| Flujo | Cobertura y resultado esperado | Ejecución de este corte |
| --- | --- | --- |
| Historial | `test/f028-qa-security.e2e-spec.ts`: aislamiento A/B con identidad sintética; no se aceptan filtros de identidad falsificados. La identidad/owner se ejercita en contexto de test, no acredita autenticación productiva. | LOCAL/MOCK · PASS |
| Detalle | `test/orders.e2e-spec.ts`: guard de prueba asigna subjects sintéticos; pedido propio visible, ajeno e inexistente responden igual sin revelar ID. | LOCAL/MOCK · PASS |
| Tracking | `test/a01-account-isolation.e2e-spec.ts`: guard de prueba asigna subjects sintéticos; A/B ven su tracking; B sobre el pedido de A recibe el mismo 404 que uno inexistente y no consulta el inbox. | LOCAL/MOCK · PASS |
| Direcciones | `src/checkout/checkout.service.spec.ts`: B recibe su carrito sintético, intenta cotizar con `ADR-A01-A` y se rechaza antes de cotizar; carritos y quote de A/B quedan sin cambios y no se escribe. | LOCAL/MOCK · PASS |
| Recompra | `src/orders/reorder.service.spec.ts`: rechazo de pedido ajeno antes de leer/modificar carrito; recibo idempotente acotado al owner. `test/orders-reorder.integration-spec.ts` pasó en PostgreSQL 16 temporal de CI con dobles HTTP deterministas; no llama a G5/G6. | LOCAL/MOCK · PASS; CI PostgreSQL 16 + dobles · PASS; PostgreSQL local · NOT_RUN |

## Comandos y verificación

- `npm run test:unit -- --runTestsByPath src/checkout/checkout.service.spec.ts` — **PASS:** 1 suite, 52 tests.
- `npm run test:e2e -- --runTestsByPath test/f028-qa-security.e2e-spec.ts test/orders.e2e-spec.ts test/a01-account-isolation.e2e-spec.ts` — **PASS:** 3 suites, 21 tests.
- `npm run test:unit -- --runTestsByPath src/checkout/checkout.service.spec.ts src/orders/reorder.service.spec.ts src/orders/orders-tracking.service.spec.ts` — **PASS:** 3 suites, 62 tests.
- `npm run typecheck -- --pretty false` — **PASS**; `git diff --check` — **PASS**.

## Comprobación CI con PostgreSQL

- [GitHub Actions run 47203494853](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47203494853), job [Disposable PostgreSQL 16 integration (migrate + doubles)](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47203494853/job/144601233671): **8 suites / 59 tests PASS**; incluye `test/orders-reorder.integration-spec.ts`.
- La base efímera y los dobles comprueban persistencia/transacción; no acreditan llamadas reales a G5/G6 ni el despliegue.

La matriz no prueba autorización de Ventas, datos reales, persistencia compartida ni comportamiento desplegado, ni afirma verificación de JWT en producción. La repetición local de PostgreSQL no se ejecutó: `docker ps` no pudo conectar con Docker Desktop. No se usaron `.env`, secretos ni DB compartida. Proveedores externos y despliegue: **NOT_RUN**.
