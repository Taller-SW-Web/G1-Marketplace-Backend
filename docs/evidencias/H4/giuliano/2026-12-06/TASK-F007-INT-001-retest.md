# TASK-F007-INT-001 — retest de búsqueda en el BFF público

**Issue:** [Backend #49](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/49)

**Fecha del retest:** 2026-12-06 19:01:41 UTC

**HEAD local inspeccionado:** `8ec975b51e7a4fc8513c180914cc9e175a8e8d8a` (`test/giuliano-f009-int-20261127`)

## Ejecución

Ejecuté los casos F-007 del verificador existente contra `https://g1-marketplace-backend.onrender.com`. El runner realiza únicamente `GET`, omite cookies y credenciales, valida el origen `REAL`, `no-store`, el eco de `X-Request-Id` y el esquema de respuesta.

```bash
node --input-type=module <<'NODE'
import { checkCatalogH4 } from './scripts/catalog-h4/check.mjs';
import { cases } from './scripts/catalog-h4/cases/f007.mjs';
const report = await checkCatalogH4({
  baseUrl: 'https://g1-marketplace-backend.onrender.com',
  query: 'G6 QA Marketplace Desempate',
  emptyQuery: 'g1-no-match-20261206',
  timeoutMs: 15000,
  cases,
});
console.log(JSON.stringify(report, null, 2));
NODE
```

El reporte del proceso fue `status=PARTIAL`: `0 PASS`, `0 FAIL`, `4 BLOCKED`. Los cuatro casos (`F007-positive`, `F007-empty`, `F007-length-0`, `F007-length-1`) acabaron con `NETWORK_OR_TIMEOUT` antes de recibir una respuesta HTTP. No hay status, cabeceras, cuerpo, `X-Request-Id` devuelto ni correlación APIM para este intento.

Esto **no prueba una caída del BFF ni de G6** y no acredita un resultado funcional en el despliegue. Tampoco reutiliza como resultado actual los pases informados en comentarios del 27/11.

## Comprobación local separada

Intenté ejecutar las pruebas unitarias locales que verifican el mapeo de timeout y 503:

```bash
npm run test:unit -- --runTestsByPath src/catalog/catalog-review.spec.ts src/catalog/issue49.spec.ts
```

Jest terminó con `Test Suites: 0 of 2 total`, `Tests: 0 total` y el error `Failed to load native binding` de `@swc/core` antes de cargar las suites. No se atribuye un pase local a este intento.

### Seguimiento del bloqueo local — 2026-12-06

Probé la recuperación sin cambiar paquetes, lockfiles ni instalaciones. Ambos directorios dedicados existían con modo `700`: `/home/giulianommpp/.config/orca/chat-scratch/572211209a0adafbef9cdc099be00669/swc-native-binding-cache` y `/tmp/marketplace-swc-native-cache`. El segundo intento de carga fue:

```bash
SWC_NATIVE_BINDING_CACHE=/tmp/marketplace-swc-native-cache node -e 'try { require("@swc/core"); console.log("SWC_LOAD_OK"); } catch (e) { console.error(require("util").inspect(e,{depth:6,colors:false})); process.exitCode=1; }'
```

La carga volvió a fallar antes de ejecutar pruebas: `ERR_SWC_NATIVE_CACHE`, indicando que el cache personalizado, `~/.cache` y `/tmp` tienen un ancestro que el loader considera no confiable (`cache root has a parent writable by another user without trusted sticky protection`). El intento previo con `SWC_NATIVE_BINDING_CACHE` apuntando al cache dedicado de chat-scratch también fue rechazado por la misma validación. No borré caches ni reinstalé paquetes.

Como ruta local separada, ejecuté el siguiente harness existente en el código del proveedor con `ts-node` y fetchers simulados, sin llamadas de red. Inicio: `2026-12-06T19:12:36.088Z`.

```bash
TS_NODE_TRANSPILE_ONLY=true node -r ts-node/register <<'NODE'
const assert = require('node:assert/strict');
const { createRealProvider, CONTRACT_SHA, CONTRACT_VERSION } = require('./src/catalog/provider');
const { problem } = require('./src/catalog/errors');
const { parseQuery } = require('./src/catalog/query');
const env = {
  CATALOG_SOURCE: 'real', CATALOG_INTEGRATION_APPROVED: 'true',
  PRODUCTOS_BASE_URL: 'https://provider.example', PRODUCTOS_AUTH_MODE: 'service-token',
  PRODUCTOS_SERVICE_TOKEN: 'synthetic-token', PRODUCTOS_CONTRACT_SHA: CONTRACT_SHA,
  PRODUCTOS_CONTRACT_VERSION: CONTRACT_VERSION,
};
const query = parseQuery(new URLSearchParams());
(async () => {
  const timeoutProvider = createRealProvider(env, async () => { throw new DOMException('private timeout detail', 'TimeoutError'); });
  let timeoutError;
  try { await timeoutProvider.search(query); } catch (error) { timeoutError = error; }
  assert.deepEqual({ code: timeoutError?.code, status: timeoutError?.status, diagnostic: timeoutError?.diagnostic },
    { code: 'CATALOG_TIMEOUT', status: 503, diagnostic: 'PROVIDER_TIMEOUT' });
  const response = problem(timeoutError, 'review-correlation');
  assert.equal(response.status, 503);
  assert.equal(response.code, 'CATALOG_TIMEOUT');
  assert.equal(response.requestId, 'review-correlation');
  assert.equal(JSON.stringify(response).includes('private timeout detail'), false);
  const unavailableProvider = createRealProvider(env, async () => new Response('private provider body', { status: 503 }));
  let unavailableError;
  try { await unavailableProvider.search(query); } catch (error) { unavailableError = error; }
  assert.deepEqual({ code: unavailableError?.code, status: unavailableError?.status, diagnostic: unavailableError?.diagnostic },
    { code: 'CATALOG_UNAVAILABLE', status: 503, diagnostic: 'PROVIDER_HTTP_503' });
  console.log(JSON.stringify({ result: 'PASS', mode: 'LOCAL_MOCKED_BEHAVIOR_ONLY',
    timeout: { code: timeoutError.code, status: timeoutError.status, diagnostic: timeoutError.diagnostic,
      sanitizedProblem: response },
    upstream503: { code: unavailableError.code, status: unavailableError.status, diagnostic: unavailableError.diagnostic },
    providerBodyExposed: false, networkCalls: 0 }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
NODE
```

El comando terminó con `exit_code=0`, ambos asertos locales pasaron y `networkCalls=0`. La simulación confirma el mapeo/sanitización local de timeout y HTTP 503; **no** reemplaza Jest completo, ni acredita 503/timeout controlados en el G6 publicado, ni permite cerrar #49.

## Pendientes precisos de #49

- Repetir búsqueda positiva, sin coincidencias y límites en el BFF publicado cuando el entorno permita obtener respuesta HTTP; registrar SHA/runtime, headers, cuerpos sanitizados y IDs efectivamente devueltos.
- Probar el 503 y el timeout controlados a través de la integración desplegada con G6. Las respuestas observadas en cortes anteriores no fueron inducidas de forma controlada y no se cuentan como este criterio.
- La revisión independiente y el criterio de correlación/runtime siguen separados de este intento. Jim permitió cerrar #49 por su evidencia propia sin esperar #45, pero no se modifica el estado remoto.
