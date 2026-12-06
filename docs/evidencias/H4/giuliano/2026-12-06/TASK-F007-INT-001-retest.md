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

## Pendientes precisos de #49

- Repetir búsqueda positiva, sin coincidencias y límites en el BFF publicado cuando el entorno permita obtener respuesta HTTP; registrar SHA/runtime, headers, cuerpos sanitizados y IDs efectivamente devueltos.
- Probar el 503 y el timeout controlados a través de la integración desplegada con G6. Las respuestas observadas en cortes anteriores no fueron inducidas de forma controlada y no se cuentan como este criterio.
- La revisión independiente y el criterio de correlación/runtime siguen separados de este intento. Jim permitió cerrar #49 por su evidencia propia sin esperar #45, pero no se modifica el estado remoto.
