# SIMULADA — TASK-F007-INT-001: error, timeout y recuperación del BFF

**Issue:** [Backend #49](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/49)
**Rama de evidencia:** `integration/giuliano-f007-query-edges-20261127`
**Base remota revisada:** `e396a3775e9ea69ca1b4759d371a7851cccdeb43`
**Fecha:** 2026-12-08

## Alcance y límite de esta evidencia

Esta es una simulación local repetible del manejo HTTP del Backend. El caso ejecuta `CatalogModule` y el adapter del proveedor en modo `REAL`, contra un servidor HTTP sintético en `127.0.0.1` que representa respuestas de G6. **No llama a G6, APIM, Render, Production ni a otro host externo.** `X-Catalog-Source: REAL` confirma el modo del adapter dentro del harness; no identifica el origen de los datos ni constituye una lectura REAL de G6.

La variable `PRODUCTOS_TIMEOUT_MS=500` existe solo en la configuración del proceso de prueba. El servidor sintético retiene la segunda respuesta durante 2000 ms, con más de 1.5 s de margen sobre el timeout. No se cambió la configuración del servicio compartido ni se provocó una falla global.

## Secuencia simulada

El test `SIMULADA: maps provider 503 and timeout, then recovers on the same search` está en [`test/catalog-g6-contract.e2e-spec.ts`](../../../../../test/catalog-g6-contract.e2e-spec.ts), blob Git `aa414e7042e8ecfe60ce9726fa31d3ea603962c7`. Repite tres solicitudes del mismo query y asigna un UUID de prueba diferente a cada solicitud:

| Intento | Respuesta del proveedor local sintético | Respuesta del BFF | Comprobación |
| --- | --- | --- | --- |
| 1 | `503` con cuerpo privado de prueba | `503 CATALOG_UNAVAILABLE`, `application/problem+json` | Conserva el request ID, no devuelve datos ni contenido privado y no cae a MOCK. |
| 2 | Respuesta `200` demorada 2000 ms | `503 CATALOG_TIMEOUT`, `application/problem+json` | Conserva el request ID y no devuelve datos ni cambia a MOCK. |
| 3 | `200` inmediato con un producto sintético | `200`, una tarjeta y una página | El mismo query se recupera después de ambos errores; la correlación vuelve a coincidir. |

Los UUID `56000000-0000-4000-8000-000000000001` a `...000003` son valores sintéticos de la prueba. En los tres intentos, el test verifica que `X-Request-Id` del BFF llegue como `X-Correlation-Id` al servidor local. Esto solo prueba el cableado local de correlación.

## Validación

Comando de proyecto para repetir el contrato local en un entorno de pruebas normal:

```sh
npm run test:g6:contract
```

En este entorno, el binding nativo de SWC rechazó el directorio de caché protegido; por eso Jest se ejecutó con un transformador temporal que usa `typescript.transpileModule`. Como el sandbox también bloqueó la apertura del listener local, la prueba se repitió con permiso elevado solo para `127.0.0.1`.

Comando ejecutado para el spec HTTP completo:

```sh
./node_modules/.bin/jest --config ./test/jest-e2e.json --runInBand --transform='{"^.+\\.(t|j)s$":"/tmp/be49-jest-transformer.cjs"}' test/catalog-g6-contract.e2e-spec.ts
```

La repetición focal usó el mismo comando y añadió `-t 'SIMULADA: maps provider 503 and timeout, then recovers on the same search'`. Para `src/catalog/catalog-review.spec.ts` se usó `./node_modules/.bin/jest --runInBand --runTestsByPath src/catalog/catalog-review.spec.ts` con el mismo transformador temporal. El tipo del spec se verificó con `./node_modules/.bin/tsc --noEmit --strict --target ES2022 --module commonjs --experimentalDecorators --emitDecoratorMetadata --esModuleInterop --skipLibCheck --types node,jest test/catalog-g6-contract.e2e-spec.ts`.

- `test/catalog-g6-contract.e2e-spec.ts`: **16/16 PASS**; repetición del caso `SIMULADA`: **1/1 PASS**.
- `src/catalog/catalog-review.spec.ts`: **17/17 PASS**.
- TypeScript focal para el spec modificado: **PASS**.
- El `tsc --noEmit -p tsconfig.json` general no pasó: este worktree no tenía generado el cliente Prisma y arrojó errores de tipos Prisma en otras áreas. No se generó Prisma en el checkout compartido.

## Criterios que continúan pendientes

Esta prueba verifica el manejo del BFF con un proveedor local simulado; **no satisface** el criterio de error/timeout autorizado desde el corte publicado de G1. Siguen pendientes la inyección acotada de la falla real por G6/OPS, el SHA/configuración del runtime desplegado para ese caso y la traza upstream de APIM/G6. La traza G6/APIM **sigue faltando**. También falta revisión independiente del nuevo corte, así que #49 continúa abierta y no se presenta como lista.

La evidencia REAL anterior de positivo, vacío y límites permanece en [`TASK-F007-INT-001-retest.md`](./TASK-F007-INT-001-retest.md); esta nota simulada no la reemplaza ni la amplía a error/timeout REAL.
