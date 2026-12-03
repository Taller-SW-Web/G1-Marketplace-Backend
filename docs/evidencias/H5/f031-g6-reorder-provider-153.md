# F-031 — adaptador G6 local, Backend #153

**Corte local:** 2026-12-03 (America/Lima)
**Rama:** `feat/f031-g6-reorder-provider`
**Base:** `2dc056a3a79822227c9752aeab76e9227dba42e1` (`origin/develop`)
**Alcance:** LOCAL/MOCK con `fetch` y providers simulados. No acredita integración REAL ni cierre de F-031.

## Cambio implementable

- `REORDER_SOURCE=mock` sigue siendo la selección predeterminada y `REORDER_ENABLED=false` mantiene la función apagada por defecto.
- G6 tiene gates F-031 propios: fuente `g6`, habilitación, aprobación de integración, precio y cantidad, pin separado `0.7.0-rc.3`, pedidos G5 REAL autorizado, `AUTH_ENABLED=true` y `USE_MOCKS=false`. Las flags `CHECKOUT_G6_*` por sí solas no habilitan recompra.
- El lector reusa `G6CheckoutProvider` en un contexto de gates F-031 separado, `createG6Auth`, los scopes de lectura G6 y el pin existente. Valida una cotización actual, incluida la vigencia de oferta, y verifica cantidad comercial con `binding=false`; no reserva inventario.
- La verificación G6 solo responde SUFICIENTE/INSUFICIENTE/INDETERMINADO y no devuelve unidades parciales. `INSUFICIENTE` se convierte en ajuste `STOCK_LIMIT` y no agrega esa línea. No se infiere un stock disponible ni se etiqueta como agotado. `INDETERMINADO`, timeout, 429/503 y respuestas inválidas fallan antes de la transacción.
- Se conserva la autorización del pedido por G5, la transacción del carrito y el recibo idempotente existentes. Un fallo de datos comerciales no escribe el carrito ni crea recibo de éxito.

## Verificación de este corte

- `node_modules\.bin\jest.cmd --runInBand --runTestsByPath src/orders/providers/g6-reorder-commerce.provider.spec.ts src/orders/reorder.service.spec.ts src/orders/reorder-planner.spec.ts src/orders/orders.controller.reorder.spec.ts src/orders/providers/g5-orders-provider.reorder.spec.ts src/config/environment.spec.ts src/checkout/external/g6-checkout.provider.spec.ts` — **PASS**, 7 suites / 71 pruebas. Ejecución LOCAL/MOCK con fixtures; el binding SWC se cargó con `SWC_NATIVE_BINDING_CACHE` ya disponible en la sesión elevada. Sin llamadas a proveedores reales.
- `npm run typecheck -- --pretty false` — **PASS**.
- `git diff --check origin/develop...HEAD` — **PASS**.
- No se llamó a G5/G6/G7 reales; no se usaron secretos, Docker ni PostgreSQL.

## Límites y dependencias externas

El contrato API F-031 sigue marcado como propuesta pendiente de aprobación e integración a SPECS `main`. I-01, I-03 y G-REORDER siguen pendientes; #154 INT permanece bloqueada. No se afirma homologación del contrato G6 ni prueba REAL. Backend #153 no se cierra por este corte local.
