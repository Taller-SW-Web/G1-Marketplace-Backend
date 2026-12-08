# BE #45 — simulación aislada de fallos y recuperación · 08/12/2026

> **SIMULADO.** Esta evidencia usa un upstream HTTP sintético en loopback. No es una ejecución contra G6, APIM, Render staging, Production ni la UI; no libera el DoD REAL de #45.

## Criterio y alcance

El DoD de [Backend #45](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/45) pide pruebas positivas, negativas y de timeout autorizadas, contrato/configuración y gates enlazados, y evidencia separada de sandbox y mock. El retest positivo REAL de Render staging y sus límites están en [el registro del 08/12](TASK-F006-INT-001-staging-retest.md). Este ensayo agrega una reproducción local del error y la recuperación en las lecturas de Inicio.

El caso automatizado está en [`src/catalog/issue45.spec.ts`](../../../../../src/catalog/issue45.spec.ts). Usa el código de producción `CatalogService` y `createRealProvider`, native `fetch` de Node y un servidor HTTP con fixtures sintéticos ligado a `127.0.0.1` en un puerto efímero. El proveedor recibe el timeout `250 ms` por configuración propia del test, no por `process.env` ni por Render. El servicio local usa TTL `30 s` para comprobar que un fallo no se conserva como respuesta cacheada.

## Resultados SIMULADOS

| Falla inyectada | Respuesta observada en `CatalogService.home` | Recuperación en la misma instancia |
|---|---|---|
| `GET /api/v1/categorias` devuelve HTTP 503 | `CATALOG_UNAVAILABLE`, HTTP 503, diagnóstico `PROVIDER_HTTP_503` | PASS: un nuevo Home obtiene categoría y fixture destacado |
| Categorías no responde hasta el deadline | `CATALOG_TIMEOUT`, HTTP 503, diagnóstico `PROVIDER_TIMEOUT` | PASS: un nuevo Home obtiene categoría y fixture destacado |
| Lectura del producto editorial fixture devuelve HTTP 503 | `CATALOG_UNAVAILABLE`, HTTP 503, diagnóstico `PROVIDER_HTTP_503` | PASS: un nuevo Home obtiene categoría y fixture destacado |
| Lectura del producto editorial fixture no responde hasta el deadline | `CATALOG_TIMEOUT`, HTTP 503, diagnóstico `HOME_SELECTION_TIMEOUT` | PASS: un nuevo Home obtiene categoría y fixture destacado |

Después de cada recuperación, una tercera lectura usa el resultado recuperado en la caché de proceso; `cacheControlFor` sigue devolviendo `no-store`. La categoría `running` y el UUID `00000000-0000-4000-8000-000000000045` con nombre `Synthetic editorial fixture` son datos inventados solo para este test. No representan el candidato aprobado de G6 ni un producto real.

## Validaciones

- Pruebas dirigidas de catálogo: **5 suites, 76/76 tests PASS** (`issue45.spec`, `home-selection.spec`, `featured.spec`, `catalog.service.spec`, `catalog-review.spec`).
- TypeScript del nuevo test y sus imports: **PASS** con las opciones strict del proyecto.
- La suite con servidor loopback requirió ejecución elevada porque el sandbox normal rechazó `listen(127.0.0.1)` con `EPERM`. Solo usó `127.0.0.1` y puerto efímero; no hizo llamadas externas.
- El worktree no tiene `node_modules` y el `@swc/jest` requerido no estaba disponible en el checkout principal. Para esta ejecución se usaron el Jest y TypeScript ya instalados en el checkout principal y un transform temporal de TypeScript bajo `/tmp`; no se modificaron sus fuentes, lockfiles ni configuración. Con dependencias instaladas en un checkout limpio, el comando de proyecto es:

```sh
npm run test:unit -- --runTestsByPath \
  src/catalog/issue45.spec.ts \
  src/catalog/home-selection.spec.ts \
  src/catalog/featured.spec.ts \
  src/catalog/catalog.service.spec.ts \
  src/catalog/catalog-review.spec.ts
```

## Límites conservados

Esta simulación cubre el servicio de catálogo, la adaptación HTTP BFF→upstream y la señal de timeout del provider frente a respuestas sintéticas. No cubre el controlador HTTP entrante, Frontend/browser, DNS/TLS, APIM, credenciales reales, G6, trazas entre servicios, aceptación independiente ni los negativos/timeouts autorizados en staging. La correlación web→BFF→G6 y la revisión requerida por #45 siguen pendientes según el retest de staging.

La configuración de esta prueba no cambia variables de Render. No se usó ni se probó el ranking «Más vendidos»; el único producto es un fixture editorial local.
