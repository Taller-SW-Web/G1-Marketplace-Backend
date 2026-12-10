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

Además del spec Jest anterior, esta rama añade un entrypoint aislado para ejecutar la misma secuencia en una instancia Render QA separada. Se desplegó en `g1-f007-qa-simulation-v2`, URL `https://g1-f007-qa-simulation-v2.onrender.com`, servicio `srv-dccbrn942hec73cs1a6g`, deploy `dep-dccbrnh42hec73cs1cgg`, sobre el SHA `425253b914036c24f915c21ab281ec47b80d02e6`. La compilación y el deploy terminaron correctamente el 2026-12-09 entre 02:33:02Z y 02:34:04Z (2026-12-08, 21:33:02–21:34:04 hora Lima). El servicio está en el workspace My Workspace, con auto deploy desactivado y variables exclusivas de simulación. No se modificó ni desplegó `g1-marketplace-backend-staging` ni Production.

El entrypoint no importa `AppModule`, bases de datos ni clientes externos; monta `CatalogModule` y configura el provider para hablar solo con el fixture sintético en `127.0.0.1`. La configuración `PRODUCTOS_TIMEOUT_MS=500` es una constante local del proceso; no lee ni modifica el timeout del staging compartido. El build command del servicio QA usa `npm ci && npm run build`.

Archivos: [`f007-simulation.ts`](../../../../../src/catalog/f007-simulation.ts), [`f007-simulation.main.ts`](../../../../../src/catalog/f007-simulation.main.ts), [`f007-simulation.spec.ts`](../../../../../src/catalog/f007-simulation.spec.ts). El servicio falla al arrancar sin `QA_SIMULATION_ENABLED=true`, un Bearer aleatorio de al menos 32 bytes y `QA_SIMULATION_RUN_ID` UUID. Cada llamada autorizada requiere `X-QA-Run-ID` igual al ID configurado y `X-QA-Scenario: home|search`. Search acepta sólo `GET /api/v1/catalog/products` con `q=SIMULADO-F007-<runId>&page=0&pageSize=2`; Home acepta sólo `GET /api/v1/catalog/home` sin query. Responde con `X-QA-Simulation: SIMULADA; NO-G6`. El token del servicio nunca se registra; el logger deja pasar solo eventos JSON estructurados y redacta los tokens conocidos. El fixture está enlazado a loopback y valida método, ruta, parámetros, token técnico sintético y UUID de correlación.

Para Home, el proceso configura sólo el ID UUID sintético `49f00700-0000-4000-8000-000000000049` con `CATALOG_FEATURED_ENABLED=true`, `CATALOG_FEATURED_APPROVED=true` y `CATALOG_HOME_FALLBACK_ENABLED=false`. El fixture resuelve el detalle de ese producto en `GET /api/v1/productos/49f00700-0000-4000-8000-000000000049?canal=MARKETPLACE`; devuelve JSON sintético activo, sin `images` ni medios externos. Los errores/timeout de Home se inyectan únicamente en la lectura paralela de `/api/v1/categorias`; el detalle editorial devuelve 200 en los tres intentos.

### Comandos de la corrida local

Para una corrida local, el inicio queda en `127.0.0.1`:

```sh
npm run build
QA_SIMULATION_ENABLED=true \
QA_SIMULATION_BEARER_TOKEN="$(openssl rand -hex 32)" \
QA_SIMULATION_RUN_ID="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')" \
QA_SIMULATION_BIND_HOST=127.0.0.1 PORT=4100 \
npm run start:catalog-f007-simulation
```

El servicio Render QA separado usa start `npm run start:catalog-f007-simulation`, `QA_SIMULATION_BIND_HOST=0.0.0.0`, el `PORT` de Render, `QA_SIMULATION_ENABLED=true`, un Bearer guardado como secreto del servicio y un UUID de corrida. Estas variables no están en `g1-marketplace-backend-staging` ni Production. El par `(runId, scenario)` permite tres intentos por escenario.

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
- `npm run typecheck`: **FAIL** por el cliente Prisma generado ausente en este worktree (`@prisma/client` sin sus modelos/miembros generados). No se ejecutó localmente `npm run build` para evitar escribir en el checkout compartido; el build completo sí pasó en el entorno limpio del servicio Render QA v2 con `npm ci && npm run build`.

### Corrida del servicio QA aislado

La corrida se hizo el 2026-12-08, de 21:37:01 a 21:37:03 hora Lima (2026-12-09, 02:37:01–02:37:03Z), con `runId=8df2d89d-7b42-4fa2-ae22-ebbd20ee5090`. Cada respuesta incluyó `X-QA-Simulation: SIMULADA; NO-G6` y `X-Catalog-Source: REAL`; este último solo indica el modo del adapter.

| Escenario | Intento | Respuesta | `X-Request-Id` |
|---|---:|---|---|
| Search | 1 | `503 CATALOG_UNAVAILABLE` | `3bc56dbf-f43b-48f5-adf8-e8b650bfb8c0` |
| Search | 2 | `503 CATALOG_TIMEOUT` | `7a0f0378-e1de-4590-ac31-28cb3abf4ab1` |
| Search | 3 | `200`, un producto sintético | `87163226-9ad7-42d3-9d74-2c17d9ed028c` |
| Home | 1 | `503 CATALOG_UNAVAILABLE` | `ca9084ca-cf3e-4b1f-812e-0f0da1636d91` |
| Home | 2 | `503 CATALOG_TIMEOUT` | `00f6bc31-7f51-4234-9101-e419c91bdb5d` |
| Home | 3 | `200`, una categoría y un producto destacado sintéticos | `d3f82b2a-6f49-41c8-8f3a-598d87d81ea1` |

Render registra para los seis IDs los eventos `http_access` y el resultado de catálogo; los intentos 1–3 coinciden con los eventos del fixture por `correlationId`. Ambos timeouts duraron cerca de 502–503 ms y generaron `qa_f007_fixture_client_abort`. Home también registró la lectura 200 del producto destacado en los tres intentos. Search usó el mismo `queryHash=7be938768a0bd4e77f0fc7da22f6a3fe34279c00f95c6a3cb115d5a9e95b1a2b` en sus tres intentos, sin registrar la consulta cruda. La variable Bearer no se incluye en esta evidencia.

El primer servicio QA creado (`g1-f007-qa-simulation`) terminó su build antes de iniciar porque el comando no instalaba dependencias (`prisma: not found`). Se dejó sin uso y se creó el servicio QA v2 con `npm ci && npm run build`; no hubo tráfico de prueba ni cambios en staging/Production durante ese intento fallido.

Los resultados locales no son evidencia de Render, UI, Production o G6. La corrida desplegada documentada arriba sí es evidencia del manejo HTTP del backend en el servicio QA aislado, pero no cubre UI/Preview ni atribuye fallos a G6/APIM. La revisión independiente de este corte continúa pendiente.

## Criterios que continúan pendientes

La simulación previa en Jest verifica el manejo HTTP local; la corrida del entrypoint en Render QA añade la capa de despliegue propio sin cambios de G6/OPS. No se presenta como evidencia REAL de G6/APIM; una traza de proveedor sería una atribución distinta y no es necesaria para esta simulación aceptada por Jim.

La evidencia REAL anterior de positivo, vacío y límites permanece en [`TASK-F007-INT-001-retest.md`](./TASK-F007-INT-001-retest.md); esta nota simulada no la reemplaza ni la amplía a error/timeout REAL.
