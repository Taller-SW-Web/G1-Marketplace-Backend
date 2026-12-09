# BE #45 — simulación aislada de fallos y recuperación · 08/12/2026

> **SIMULADO.** Incluye pruebas locales con upstream HTTP sintético en loopback y la repetición del flujo de Home en un servicio Render QA separado. No es una ejecución contra G6, APIM, Render staging, Production ni la UI; no se atribuye al proveedor una falla real.

## Criterio y alcance

El DoD de [Backend #45](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/45) pide pruebas positivas, negativas y de timeout autorizadas, contrato/configuración y gates enlazados, y evidencia separada de sandbox y mock. El retest positivo REAL de Render staging y sus límites están en [el registro del 08/12](TASK-F006-INT-001-staging-retest.md). Este informe conserva el ensayo local y agrega una corrida de Home en un servicio Render QA dedicado. Jim acepta esta vía de simulación; no depende de que G6 u OPS modifiquen sus servicios.

El caso automatizado está en [`src/catalog/issue45.spec.ts`](../../../../../src/catalog/issue45.spec.ts). Usa el código de producción `CatalogService` y `createRealProvider`, native `fetch` de Node y un servidor HTTP con fixtures sintéticos ligado a `127.0.0.1` en un puerto efímero. El proveedor recibe el timeout `250 ms` por configuración propia del test, no por `process.env` ni por Render. El servicio local usa TTL `30 s` para comprobar que un fallo no se conserva como respuesta cacheada.

## Resultados SIMULADOS

| Falla inyectada | Respuesta observada en `CatalogService.home` | Recuperación en la misma instancia |
|---|---|---|
| `GET /api/v1/categorias` devuelve HTTP 503 | `CATALOG_UNAVAILABLE`, HTTP 503, diagnóstico `PROVIDER_HTTP_503` | PASS: un nuevo Home obtiene categoría y fixture destacado |
| Categorías no responde hasta el deadline | `CATALOG_TIMEOUT`, HTTP 503, diagnóstico `PROVIDER_TIMEOUT` | PASS: un nuevo Home obtiene categoría y fixture destacado |
| Lectura del producto editorial fixture devuelve HTTP 503 | `CATALOG_UNAVAILABLE`, HTTP 503, diagnóstico `PROVIDER_HTTP_503` | PASS: un nuevo Home obtiene categoría y fixture destacado |
| Lectura del producto editorial fixture no responde hasta el deadline | `CATALOG_TIMEOUT`, HTTP 503, diagnóstico `HOME_SELECTION_TIMEOUT` | PASS: un nuevo Home obtiene categoría y fixture destacado |

Después de cada recuperación, una tercera lectura usa el resultado recuperado en la caché de proceso; `cacheControlFor` sigue devolviendo `no-store`. La categoría `running` y el UUID `00000000-0000-4000-8000-000000000045` con nombre `Synthetic editorial fixture` son datos inventados solo para este test. No representan el candidato aprobado de G6 ni un producto real.

## Corrida en Render QA dedicado · SIMULADA · 08/12/2026

La corrida atravesó el `CatalogModule` de la rama [BE #49 PR #560](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/560), que monta un upstream sintético exclusivamente en loopback. El servicio QA separado fue `g1-f007-qa-simulation-v2` (`srv-dccbrn942hec73cs1a6g`), URL `https://g1-f007-qa-simulation-v2.onrender.com`; deploy `dep-dccbrnh42hec73cs1cgg`, SHA `425253b914036c24f915c21ab281ec47b80d02e6`. La ventana fue 2026-12-08 21:37:02–21:37:03 hora Lima (2026-12-09 02:37:02–02:37:03Z), `runId=8df2d89d-7b42-4fa2-ae22-ebbd20ee5090`.

| Intento | Resultado del catálogo | `X-Request-Id` |
|---:|---|---|
| 1 | `503 CATALOG_UNAVAILABLE` al leer categorías; el producto editorial fixture respondió 200 | `ca9084ca-cf3e-4b1f-812e-0f0da1636d91` |
| 2 | `503 CATALOG_TIMEOUT` a ~502 ms en categorías; el producto editorial fixture respondió 200 | `00f6bc31-7f51-4234-9101-e419c91bdb5d` |
| 3 | `200`, una categoría sintética y el producto destacado QA sintético | `d3f82b2a-6f49-41c8-8f3a-598d87d81ea1` |

Las tres respuestas incluyeron `X-QA-Simulation: SIMULADA; NO-G6`. Render registra, para cada ID, `qa_f007_fixture_attempt`, `catalog_error` o `catalog_read` y `http_access`; el ID de request coincide con `correlationId` del fixture. En los intentos 1–3 también aparece `qa_f007_fixture_featured_product` con status 200. La configuración QA y el Bearer pertenecen a este servicio; no se modificaron variables ni deploys de `g1-marketplace-backend-staging` o Production. La secuencia reutiliza la implementación y evidencia técnica descrita en el PR #560; esta PR documenta su aplicación al criterio de Home #45.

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

La simulación local cubre el servicio de catálogo y el provider HTTP frente a respuestas sintéticas; la corrida QA añade el controlador HTTP entrante y los logs del servicio desplegado, también contra un fixture sintético. No cubre Frontend/browser, DNS/TLS hacia G6, APIM, credenciales reales ni trazas entre servicios. No se afirma una falla real del proveedor. Los logs de otros grupos quedan como consulta complementaria de solo lectura; la revisión independiente de #45 sigue pendiente.

La configuración de esta prueba no cambia variables de Render. No se usó ni se probó el ranking «Más vendidos»; el único producto es un fixture editorial local.
