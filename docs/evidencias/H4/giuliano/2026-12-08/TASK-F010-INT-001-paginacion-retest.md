# TASK-F010-INT-001 — contraste de paginación y límites por entorno

**Fecha:** 08/12/2026. **Issue:** [Backend #61](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/61), permanece abierta. No se editaron su estado, labels, dependencias ni DoD.

## Resultado

El universo acotado de dos productos está documentado como confirmado por G6; hay observaciones previas del BFF Render y del proxy FE→BFF para páginas 0/1 y fuera de rango. La evidencia separa esos resultados REAL de los fixtures locales añadidos en este corte. No se declara resuelta la integración REAL: los requests citados no tienen correlación APIM/G6 y no se verificó desde metadata el SHA runtime de las respuestas de diciembre. Tampoco se reejecutó la UI ante URL fuera de rango para comprobar OPEN-03.

## Evidencia REAL reutilizada

| Entorno y referencia | Resultado para la consulta `G6 QA Marketplace Desempate` | Límite conservado |
| --- | --- | --- |
| Universo QA documentado por G6, en [el retest F-009](../2026-11-27/TASK-F009-INT-001.md) | G6 identificó dos productos: `ord-001` (`93f7f500-077d-432e-be98-31cb9ee0d66d`, S/ 39.90) y `ord-002` (`8ad24563-c9da-4305-b650-1dd47a14fffb`, S/ 49.90). El conteo esperado de ese conjunto de QA es 2. | Es un conjunto de QA acotado, no el catálogo completo ni una garantía de snapshot entre solicitudes. Esta referencia lo identifica como G6-confirmado; no se contactó G6 directamente en este corte. |
| BFF publicado, 27/11, [reporte API #61](../2026-11-27/TASK-F010-INT-001-API.md) | Sin `sort`, tamaño 1: page 0 y page 1 informaron `totalElements=2`, `totalPages=2`, cada una devolvió un producto, IDs distintos, `sort=null`, HTTP 200 y `X-Catalog-Source: REAL`. | No expuso versión de proveedor ni correlation ID de G6/APIM; no demuestra que ambas lecturas compartieran snapshot. |
| Render staging, deploy `dep-dcb38nojo6nc73d8of7g`, SHA `dff3886a317341601f8e7a38088b9edf68891dd3`, 06/12, [retest F-006–F-010](../../../H5/giuliano/2026-12-06/TASK-F006-F010-STAGING-RETEST-2026-12-06.md) | Page 0 `ord-002` (`ab950f3e-3f14-41f7-9e1f-2bd733ddfd9b`), page 1 `ord-001` (`1e6c7c3d-9edf-4211-8eef-7340e6d6ae`); ambas 200/REAL, total 2/páginas 2. Page 2 fue 200/REAL con `data=[]`, total 2/páginas 2 (`21258206-821a-4d5a-9e20-e4f77d188c22`). | Render correlacionó los IDs con logs del BFF; la respuesta no aportó correlation ID de G6/APIM. El SHA/deploy citado corresponde a esa corrida, no a un runtime de este corte. |
| Vercel Preview por proxy FE→BFF, 07/12, [retest API #61](../2026-12-06/TASK-F010-INT-001-apim-retest.md) | Pages 0/1: 200/REAL/no-store, total 2/páginas 2, `ord-002` y `ord-001`, request IDs `fee95914-8ad1-4092-8459-95b4ef818905` y `c68aa00a-a09b-449a-a465-25342bcb0e05`. Page 2: 200/REAL vacío, total 2/páginas 2, request `d90b9e0e-6107-4c52-b236-55cab6840f9c`. | No expuso SHA de Backend ni traza/correlation APIM. `X-Catalog-Source: REAL` no confirma por sí solo URL/configuración upstream. |
| UI Preview QA, 07/12, [retetest de staging/Preview](../../../H5/giuliano/2026-12-06/TASK-F006-F010-STAGING-RETEST-2026-12-06.md) | Se recorrieron páginas normales con mouse/teclado; Enter llevó a `page=1` y Espacio a `page=2` en un catálogo de 3 páginas. | No fue el estado fuera de rango del conjunto de dos productos ni comprobó OPEN-03. El comentario publicado de FE #36 sobre `page=2&pageSize=1` informa vacío correcto pero sin CTA explícita de regreso a page 0 conservando la búsqueda ([comentario #7227941389](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/36#issuecomment-7227941389)). |

La evidencia anterior permite afirmar ausencia de duplicados observados entre las dos páginas del conjunto de dos productos. No permite inferir ausencia global fuera de esas páginas ni estabilidad de un catálogo cambiante.

## Validación local nueva — datos MOCK/fixture

Se agregó [`issue61.spec.ts`](../../../../../src/catalog/issue61.spec.ts), que lee el fixture local con `q=running`, `brandIds=mock-brand`, `sort=NAME_DESC`, tamaño 4. Verifica páginas 0–3 (`totalElements=16`, `totalPages=4`, cuatro productos por página), 16 IDs únicos y page 5 vacía preservando `{ number: 5, size: 4, totalElements: 16, totalPages: 4 }`. El resultado cubre extremos, metadatos y duplicados **solo en MOCK**.

La suite local [`catalog-g6-contract.e2e-spec.ts`](../../../../../test/catalog-g6-contract.e2e-spec.ts) usa un servidor HTTP sintético, no G6. Su caso de página 1 verifica que G1 `page=1&pageSize=1` se traduzca a G6 `pagina=2&tamanio=1` y responda total 2/páginas 2. Se añadió una secuencia **SIMULADA** para la misma página: timeout upstream → reintento → 200, conservando page 1 y sus metadatos. La misma suite ejercita respuestas upstream 401/403/429/503 y timeout, sin atribuirlos a G6 ni al servicio publicado.

Comprobaciones del corte sobre la rama integrada con `develop` (`origin/develop` `f7e508f`):

- `issue61.spec.ts`, `catalog-h4.spec.ts`, `issue60.spec.ts`: **27/27 PASS**.
- `test/catalog-g6-contract.e2e-spec.ts`: **16/16 PASS**, listener/upstream sintético en loopback.
- `npm run test:catalog:h4:checks`: **PASS**.
- `tsc --noEmit --strict` focal para `issue61.spec.ts`: **PASS**.
- `git diff --check`: **PASS**.

El binding nativo de SWC faltaba en el `node_modules` disponible; las suites Jest focales se ejecutaron con un transformador temporal basado en `typescript.transpileModule`. No se generó Prisma ni se cambiaron dependencias. La suite más amplia `test/catalog.e2e-spec.ts` no pudo cargar porque falta `.prisma/client/default`; el intento no generó archivos ni tocó el checkout compartido. ESLint no estaba instalado en el `node_modules` disponible, por lo que no se ejecutó.

## Pendientes que mantienen el gate abierto

- La dependencia formal [Backend #49](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/49) sigue abierta; su PR [#560](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/560) está abierta, no Draft y mergeable. Este informe no presupone que la PR deba fusionarse para revisar #61 ni la presenta como ya aceptada.
- El [Backend #273](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/273) ya está fusionado y el código contempla acceso `public-read-only`; las respuestas de staging aquí citadas no acreditan el `PRODUCTOS_BASE_URL` ni el modo efectivo del proveedor runtime.
- Falta correlación por request entre el BFF y APIM/G6 para las lecturas citadas, además de SHA runtime verificado para la tanda FE→BFF. Los IDs registrados son del BFF/proxy.
- No se ha completado el caso publicado fuera de rango con OPEN-03: mostrar una acción explícita y volver a page 0 conservando criterios/URL, ni el reset al cambiar filtros en esa UI. La navegación normal a page 1/2 en Preview no cubre ese estado.
- Los fallos/timeouts nuevos son locales y sintéticos; no sustituyen una respuesta negativa/timeout real de G6 ni una inyección autorizada en su entorno.

En este corte no se consultaron ni modificaron servicios Render/Vercel; tampoco se cambió estado, labels o comentarios de issues. El despliegue oficial no se tocó.
