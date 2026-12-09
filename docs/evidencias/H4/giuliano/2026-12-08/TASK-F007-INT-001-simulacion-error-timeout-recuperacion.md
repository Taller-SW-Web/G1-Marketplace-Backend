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

## Harness como servicio Render QA dedicado

Además del spec Jest anterior, esta rama prepara un entrypoint aislado para que la misma secuencia atraviese una instancia Render QA separada. **No se ha creado ni desplegado esa instancia en este corte.** El entrypoint no importa `AppModule`, bases de datos ni clientes externos; monta `CatalogModule` y configura el provider para hablar solo con el fixture sintético en `127.0.0.1`. La configuración `PRODUCTOS_TIMEOUT_MS=500` es una constante local del proceso; no lee ni modifica el timeout del staging compartido.

Archivos: [`f007-simulation.ts`](../../../../../src/catalog/f007-simulation.ts), [`f007-simulation.main.ts`](../../../../../src/catalog/f007-simulation.main.ts), [`f007-simulation.spec.ts`](../../../../../src/catalog/f007-simulation.spec.ts). El servicio falla al arrancar sin `QA_SIMULATION_ENABLED=true`, un Bearer aleatorio de al menos 32 bytes y `QA_SIMULATION_RUN_ID` UUID. Cada llamada autorizada requiere `X-QA-Run-ID` igual al ID configurado y `X-QA-Scenario: home|search`. Search acepta sólo `GET /api/v1/catalog/products` con `q=SIMULADO-F007-<runId>&page=0&pageSize=2`; Home acepta sólo `GET /api/v1/catalog/home` sin query. Responde con `X-QA-Simulation: SIMULADA; NO-G6`. El token del servicio nunca se registra; el logger deja pasar solo eventos JSON estructurados y redacta los tokens conocidos. El fixture está enlazado a loopback y valida método, ruta, parámetros, token técnico sintético y UUID de correlación.

Para Home, el proceso configura sólo el ID UUID sintético `49f00700-0000-4000-8000-000000000049` con `CATALOG_FEATURED_ENABLED=true`, `CATALOG_FEATURED_APPROVED=true` y `CATALOG_HOME_FALLBACK_ENABLED=false`. El fixture resuelve el detalle de ese producto en `GET /api/v1/productos/49f00700-0000-4000-8000-000000000049?canal=MARKETPLACE`; devuelve JSON sintético activo, sin `images` ni medios externos. Los errores/timeout de Home se inyectan únicamente en la lectura paralela de `/api/v1/categorias`; el detalle editorial devuelve 200 en los tres intentos.

### Comandos previstos

Para una corrida local, el inicio queda en `127.0.0.1`:

```sh
npm run build
QA_SIMULATION_ENABLED=true \
QA_SIMULATION_BEARER_TOKEN="$(openssl rand -hex 32)" \
QA_SIMULATION_RUN_ID="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')" \
QA_SIMULATION_BIND_HOST=127.0.0.1 PORT=4100 \
npm run start:catalog-f007-simulation
```

En un servicio Render QA **nuevo y separado**, usar build `npm run build`, start `npm run start:catalog-f007-simulation`, `QA_SIMULATION_BIND_HOST=0.0.0.0`, el `PORT` de Render, `QA_SIMULATION_ENABLED=true`, un Bearer guardado como secreto del servicio y un UUID de corrida. No configurar estas variables en `g1-marketplace-backend-staging` ni Production. El par `(runId, scenario)` permite tres intentos por escenario; al terminar, suspender/eliminar la instancia y rotar el token.

Cada escenario mantiene su contador separado por `(X-QA-Run-ID, X-QA-Scenario)`. Enviar secuencialmente tres veces el mismo request de Search y tres veces el request Home, con UUID distinto en `X-Request-Id` por intento:

```http
GET /api/v1/catalog/products?q=SIMULADO-F007-<QA_SIMULATION_RUN_ID>&page=0&pageSize=2
Authorization: Bearer <QA_SIMULATION_BEARER_TOKEN>
X-Request-Id: <UUID-del-intento>
X-QA-Run-ID: <QA_SIMULATION_RUN_ID>
X-QA-Scenario: search
```

Para Home, cambiar la ruta a `/api/v1/catalog/home`, quitar la query y usar `X-QA-Scenario: home`:

```http
GET /api/v1/catalog/home
Authorization: Bearer <QA_SIMULATION_BEARER_TOKEN>
X-Request-Id: <UUID-del-intento>
X-QA-Run-ID: <QA_SIMULATION_RUN_ID>
X-QA-Scenario: home
```

Ambos recorridos esperan `503 CATALOG_UNAVAILABLE`, luego `503 CATALOG_TIMEOUT` cuando el fixture retiene `200` por 2000 ms frente al timeout fijo de 500 ms, y finalmente `200`. Search devuelve un producto sintético. En Home, `/api/v1/categorias` determina los dos fallos y luego entrega una categoría; en paralelo, el producto editorial sintético devuelve 200 cada vez, y la respuesta recuperada contiene una categoría y un producto destacado sin imagen. `X-Catalog-Source: REAL` sólo describe el modo del adapter; todas estas respuestas siguen siendo **SIMULADAS/no G6**.

El BFF y `http_access` marcan sus eventos con `simulation=SIMULADA`, `noG6=true`, `runId`, escenario, `requestId`, estado y duración; `catalog_error`/`catalog_read` de Search además llevan `queryHash` SHA-256 sin la búsqueda cruda. Home no registra ni necesita queryHash: se correlaciona por run ID, escenario y request/correlation ID. El fixture emite `qa_f007_fixture_attempt` para la llamada que produce cada error/timeout y, en timeout, `qa_f007_fixture_client_abort`; el detalle editorial genera `qa_f007_fixture_featured_product` con HTTP 200 en todos los intentos. Los eventos incluyen el marcador y `correlationId` recibido. En esta simulación `requestId` y `correlationId` deben coincidir. Para declarar evidencia Render aún faltaría ejecutar ambas secuencias en la instancia aislada y conservar URL/deployment SHA, configuración no secreta, hora UTC, IDs, respuestas y los eventos coincidentes.

El cliente Vercel actual no propaga estos headers QA ni el Bearer al BFF. Por eso este entrypoint documenta y prueba una integración HTTP directa con el backend aislado; **no prueba el flujo UI/Preview**. La UI sólo podría usar este harness si se aprueba y prepara una vía de forwarding de esas credenciales en un Preview separado.

### Validación del corte actual

Los cambios nuevos se comprobaron en el worktree aislado. Para evitar usar el directorio protegido del SWC nativo, Jest usó un transformador temporal con `typescript.transpileModule`; los dependencias provinieron del `node_modules` del checkout y no se editó. La apertura de listeners fue sólo en loopback y dentro de las pruebas.

```sh
NODE_PATH=/mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules \
npm run test:catalog-f007-simulation -- \
  --transform='{"^.+\\.(t|j)s$":"/tmp/be49-jest-transformer.cjs"}' \
  --cacheDirectory=/tmp/be49-jest-cache

NODE_PATH=/mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules \
npm run test:g6:contract -- \
  --transform='{"^.+\\.(t|j)s$":"/tmp/be49-jest-transformer.cjs"}' \
  --cacheDirectory=/tmp/be49-jest-cache

./node_modules/.bin/tsc --noEmit --strict --target ES2022 --module commonjs \
  --experimentalDecorators --emitDecoratorMetadata --esModuleInterop --skipLibCheck \
  --types node,jest src/catalog/f007-simulation.ts \
  src/catalog/f007-simulation.main.ts src/catalog/f007-simulation.spec.ts

git diff --check
```

- Nuevo harness: **4/4 PASS**, incluidas autorización, rechazo fuera del contrato y secuencias independientes Search y Home `503 → CATALOG_TIMEOUT → 200`, con correlación BFF/fixture. Search verifica `queryHash`; Home verifica que no registre queryHash.
- Contrato G6 local existente: **19/19 PASS** en ambos specs; fixture sintético, no G6.
- TypeScript estricto focal: **PASS**. También se compiló el entrypoint a `dist/catalog/f007-simulation.main.js` con `tsc` directo y el comando `npm run start:catalog-f007-simulation` arrancó en `127.0.0.1`, emitiendo `qa_f007_simulation_started`; `timeout` lo detuvo después del smoke check.
- `git diff --check`: **PASS**.
- `npm run typecheck`: **FAIL** por el cliente Prisma generado ausente en este worktree (`@prisma/client` sin sus modelos/miembros generados). No se ejecutó `npm run build`, porque llamaría `prisma generate` a través del `node_modules` compartido; para evitar escribir en el checkout compartido, la compilación focal se hizo al directorio temporal/local del worktree.

Ninguno de estos resultados es evidencia de Render, UI, Production o G6. Para declarar evidencia del despliegue sigue faltando ejecutar la secuencia en una instancia Render QA aislada y conservar el SHA/configuración no secreta, hora UTC, respuestas, request IDs y los logs coincidentes.

## Criterios que continúan pendientes

La simulación previa en Jest verifica el manejo HTTP local; el nuevo entrypoint permite preparar una corrida desde un despliegue QA propio sin cambios de G6/OPS. Siguen pendientes la prueba del entrypoint en una instancia Render aislada (con SHA/configuración y logs de esa instancia) y la revisión independiente del nuevo corte. No se presenta como evidencia REAL de G6/APIM; una traza de proveedor sería una atribución distinta y no es necesaria para esta simulación aceptada por Jim.

La evidencia REAL anterior de positivo, vacío y límites permanece en [`TASK-F007-INT-001-retest.md`](./TASK-F007-INT-001-retest.md); esta nota simulada no la reemplaza ni la amplía a error/timeout REAL.
