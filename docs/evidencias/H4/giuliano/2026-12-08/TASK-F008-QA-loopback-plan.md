# TASK-F008-INT-001 — harness QA aislado de filtros

**Clasificación:** `SIMULADA; NO-G6`. Este cambio prepara un retest en el BFF real con un fixture de proveedor limitado a loopback. No representa una llamada a APIM/G6 ni cierra el gate integrado de #53.

## Recurso QA auditado en modo lectura

Se auditó `g1-f007-qa-simulation-v2` (`srv-dccbrn942hec73cs1a6g`):

- Repositorio: `Taller-SW-Web/G1-Marketplace-Backend`.
- Rama actualmente asociada al servicio: `integration/giuliano-f007-query-edges-20261127`.
- `autoDeploy=no`, trigger `off`; servicio activo, sin suspensión.
- Plan `free`, región Oregon, una instancia.
- Solo se consultaron nombres de variables. No se copiaron ni publicaron valores.
- El entrypoint de la simulación construye un módulo mínimo con `CatalogModule` y un proveedor HTTP sintético ligado a `127.0.0.1`; no arranca `AppModule` ni conecta a base de datos.

El servicio no se modificó ni se desplegó durante esta tarea. No se creó otro recurso.

## Cambio preparado

La rama `qa/giuliano-f008-filters-simulation-20261209` parte del harness F007 ya asociado al servicio (`c364d59`, cuyo código QA ejecutado corresponde a `425253b`). El commit de código es [`77f0344`](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/commit/77f03443f5f688805f068306160c5e51cc1c1024).

Diff resumido:

- Agrega `X-QA-Scenario: filters` solo para dos consultas GET exactas: un caso combinado categoría/marca/precio/orden con datos sintéticos, y el rango invertido `20–10` para comprobar el rechazo de validación.
- El caso positivo pasa por `CatalogModule` y `createRealProvider`. El fixture loopback admite únicamente `categoriaId=qa-simulado`, `marcaId=qa-marca`, `precioMin=0`, `precioMax=100`, `orden=NOMBRE_ASC`, página/tamaño fijados y los parámetros comunes esperados.
- La secuencia independiente de filtros devuelve `503 CATALOG_UNAVAILABLE → 503 CATALOG_TIMEOUT → 200`; el fixture demora su respuesta exitosa más allá del timeout del proveedor. El rango invertido devuelve `400 INVALID_PRICE_RANGE` y no hace llamada al fixture.
- Mantiene los allowlists de `home` y `search` y añade pruebas que ejecutan las tres secuencias. Los logs identifican `SIMULADA`, `noG6`, escenario y request ID; los valores del filtro se resumen mediante hashes. El fixture tampoco devuelve su token interno en el cuerpo sintético `503`.

## Comprobaciones

- `npm ci`: PASS; no se modificó `package-lock.json`.
- `npm run typecheck`: PASS.
- `npm run build`: PASS.
- Smoke local con `ts-node` y listener loopback: PASS para filtros `503 → timeout → 200`, rango invertido `400` sin upstream y secuencias F007 `search` y `home`.
- `npm run test:catalog-f007-simulation`: las suites no arrancaron (0 tests) porque `@swc/core` no pudo cargar el binding nativo. El smoke local anterior ejecutó el mismo módulo y comportamiento sin Jest.
- `git diff --check`: PASS.

## Ejecución prevista en el recurso existente

Después de revisar esta rama, desplegar manualmente el SHA `77f03443f5f688805f068306160c5e51cc1c1024` en el servicio QA existente, seleccionando **Manual Deploy → Deploy a specific commit** para el repositorio ya enlazado. No cambiar rama, configuración, variables ni auto deploy. El build/start de la simulación está definido por el repo/registro F007:

```text
Build: npm ci && npm run build
Start: npm run start:catalog-f007-simulation
```

El servicio requiere las variables ya configuradas `QA_SIMULATION_ENABLED`, `QA_SIMULATION_BEARER_TOKEN`, `QA_SIMULATION_RUN_ID` y `QA_SIMULATION_BIND_HOST`; Render proporciona `PORT`. Para esta rama, el proceso debe seguir escuchando en `0.0.0.0`; el token sigue siendo base64url generado de al menos 32 bytes. Reutilizar los valores directamente desde la configuración protegida del servicio para la prueba y no copiarlos al informe. Las solicitudes deben incluir el bearer, el UUID de ejecución, `X-QA-Scenario: filters` y los únicos query strings permitidos por el guard.

El servicio está en plan Free, por lo que no se cambia a un plan con tarifa. Render ofrece despliegue manual de un commit y rollback a un deploy exitoso anterior sin reemplazar la configuración actual. El uso Free consume cuotas compartidas de horas de instancia, minutos de build y bandwidth; por ello, con el plan actual no se puede afirmar costo absoluto cero sin consultar el uso mensual. Fuentes: [despliegues manuales y por SHA](https://render.com/docs/deploys), [rollbacks](https://render.com/docs/rollbacks), [límites del plan Free](https://render.com/docs/free).

Al momento de escribir este plan todavía no se había ejecutado el deploy; el resultado desplegado posterior está documentado en [TASK-F008-QA-deployed-retest.md](../2026-12-09/TASK-F008-QA-deployed-retest.md). Aunque la corrida desplegada confirme el comportamiento, solo acredita el timeout simulado entre BFF y fixture loopback; no prueba G6/APIM ni sustituye la traza externa que falta para #53.
