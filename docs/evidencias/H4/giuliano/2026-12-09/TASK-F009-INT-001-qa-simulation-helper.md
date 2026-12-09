# SIMULADA — NO-G6 — helper QA de F009

**Alcance:** escenario QA `sort` estricto dentro del harness aislado de F007. Ejecuta el `CatalogModule`/provider reales de G1 frente a un fixture sintético en loopback; no llama a G6/APIM y no acredita el orden del proveedor real.

**Base:** rama F007 `integration/giuliano-f007-query-edges-20261127`, SHA `c364d5958a6e41ca63850e114ea97361c7673de7` (incluye el harness publicado en `425253b914036c24f915c21ab281ec47b80d02e6`; no incluye la rama F008).

## Allowlist exacta

El servicio exige la autenticación técnica existente, `X-QA-Run-ID` igual al UUID configurado en ese servicio y `X-QA-Scenario: sort`. El único request externo permitido para este escenario es:

```http
GET /api/v1/catalog/products?q=SIMULADO-F009-<runId>&page=0&pageSize=2&sort=NAME_DESC
```

No se aceptan otros métodos/rutas, otro `q`, valores distintos de página/tamaño/orden, parámetros adicionales ni claves repetidas. Las variantes se rechazan antes de llamar al fixture. El fixture loopback también aplica allowlist exacta a `GET /api/v1/productos` con solo `canal=MARKETPLACE`, `q=SIMULADO-F009-<runId>`, `pagina=1`, `tamanio=2`, `orden=NOMBRE_DESC`, Bearer sintético interno y `X-Correlation-Id` UUID.

La secuencia está aislada por `(runId, scenario)` y admite exactamente tres intentos: `503 CATALOG_UNAVAILABLE` → `503 CATALOG_TIMEOUT` → `200`. El tercer response contiene dos productos con el mismo nombre y `product_id` ascendentes:

1. `f0090000-0000-4000-8000-000000000001`
2. `f0090000-0000-4000-8000-000000000002`

El timeout usa la latencia sintética ya configurada para F007. Después de tres intentos, el servicio rechaza nuevas llamadas de esa secuencia. Los escenarios `home` y `search` de F007 conservan sus rutas, parámetros, responses y secuencias.

Todas las respuestas de los escenarios del servicio llevan `X-QA-Simulation: SIMULADA; NO-G6`. `X-Catalog-Source: REAL` solo describe que el adapter real de G1 está conectado al fixture; no significa que el proveedor G6 haya sido consultado.

## Prueba local

```sh
npm run test:catalog:f009-simulation
```

La prueba incluye los escenarios existentes Home/Search de F007, los rechazos por orden/query/parámetros ampliados y la secuencia F009 completa. Comprueba los IDs, nombres, metadatos de página, queryHash, request/correlation IDs y logs sanitizados. Esta corrida es local y **SIMULADA; NO-G6**.

En este entorno Jest estándar falla antes de recolectar los casos con `Failed to load native binding` de `@swc/core`. La misma spec se ejecutó con el transformador temporal TypeScript (`transpileModule`), config en `/tmp` y permiso de loopback concedido:

```sh
./node_modules/.bin/jest --config /tmp/f009-jest.config.json --runInBand \
  --runTestsByPath src/catalog/f007-simulation.spec.ts
```

Resultado: **6/6 PASS** (secuencias completas F009, Search y Home, y controles del allowlist). El worktree también pasó un `tsc --noEmit --strict` focal sobre los archivos QA tocados y sus imports. El `npm run typecheck` global permanece fallido por el cliente Prisma generado ausente y errores consecuentes en distintas áreas del repo. No se modificaron dependencias/lockfiles; la configuración Jest alternativa vive solo en `/tmp`.

Para el run ID sintético de la spec (`49f00700-0000-4000-8000-000000000049`), las lecturas F009 usan request IDs de prueba `49f00700-0000-4000-8000-000000000301` (503), `49f00700-0000-4000-8000-000000000302` (timeout) y `49f00700-0000-4000-8000-000000000303` (200); sus logs usan `queryHash=50ce2faaee6e2bd8e6969693f7ac2a31d3dc8160e68afe8261ca0d8e66ebaf19`. Son datos fijos de fixture/prueba, no request IDs de Render ni de G6.

## Instrucciones de despliegue manual (no ejecutado)

1. Usar únicamente el servicio existente `g1-f007-qa-simulation-v2` (`srv-dccbrn942hec73cs1a6g`). Verificar en el panel que el destino sigue siendo el recurso QA aislado y que el plan/instancia indica **Free**. Si no indica Free, no desplegar; no crear otro servicio ni cambiar el plan. Render puede apagar servicios web Free después de inactividad y su primer request puede esperar el cold start; no aumentar el plan para este ensayo ([límites Free](https://render.com/docs/free)).
2. Desde Deploys, seleccionar **Manual Deploy → Deploy a specific commit** y pegar el SHA publicado de esta rama que se entregue en el handoff. No seleccionar `develop`, `main`, otro branch ni un alias. El deploy manual por SHA desactiva autodeploy automáticamente; no cambiar sus ajustes después. Mantener el build/start command y todas las variables existentes sin cambios (`npm ci && npm run build`; `npm run start:catalog-f007-simulation`). No editar ni revelar valores de configuración/secrets ([manual deploy por commit](https://render.com/docs/deploys)).
3. Solo tras confirmar que ese SHA quedó Live en el servicio QA y que permanece Free, reutilizar privadamente el `runId` y Bearer ya configurados. No imprimirlos ni guardarlos en el repo. Enviar tres GET secuenciales al URL del servicio con el request exacto de arriba, headers `X-QA-Run-ID`, `X-QA-Scenario: sort`, `X-Request-Id` UUID distinto por intento y `Authorization: Bearer …`. No paralelizar, repetir ni enviar parámetros extra.
4. Resultado esperado: primero `503 CATALOG_UNAVAILABLE`, luego `503 CATALOG_TIMEOUT`, y finalmente `200` con ambos nombres idénticos en orden de los IDs ascendentes. Cada respuesta debe incluir `X-QA-Simulation: SIMULADA; NO-G6`. Contrastar los mismos request IDs entre `catalog_error`/`catalog_read`, `http_access`, `qa_f007_fixture_attempt` y, para el timeout, `qa_f007_fixture_client_abort`; los eventos deben llevar `scenario=sort` y el mismo queryHash, sin query cruda ni Bearer.

### Rollback

Si el helper no inicia o falla el recorrido, en **ese mismo servicio QA** buscar el deploy conocido del harness F007, commit `425253b914036c24f915c21ab281ec47b80d02e6`. Si aparece como deploy exitoso con artefacto retenido, seleccionar **Rollback** y confirmar; luego verificar que su SHA quedó Live y que Home/Search vuelven a responder con la configuración existente. Render Free limita rollback a los dos deploys previos; si ese artefacto no está disponible, no improvisar ni cambiar de servicio: solicitar al owner que haga un deploy manual por SHA al commit conocido. No cambiar configuración, variables, plan, Production ni servicios compartidos ([rollbacks](https://render.com/docs/rollbacks)).

**Estado de este artefacto:** helper y prueba local preparados para revisión; no se desplegó ni se envió tráfico al servicio Render. La secuencia sintética no sustituye la evidencia REAL de #57 (G6/APIM, versión/universo ni revisión independiente).
