# TASK-F008-QA-002 — retest desplegado de filtros

**Clasificación:** `SIMULADA; NO-G6`. La corrida usa el BFF real de esta rama contra un fixture local loopback. No llama a APIM ni a G6 y no cierra ese gate externo de BE #53.

## Despliegue

- Servicio Render QA Free: `g1-f007-qa-simulation-v2` (`srv-dccbrn942hec73cs1a6g`), solo del equipo de prueba.
- Deployment manual: [`dep-dccdn45bedkc73dr832g`](https://dashboard.render.com/web/srv-dccbrn942hec73cs1a6g/deploys/dep-dccdn45bedkc73dr832g), Live, SHA `77f03443f5f688805f068306160c5e51cc1c1024`.
- Inicio: `2026-12-09T04:39:44Z` (08/12, 23:39:44 hora Lima); quedó Live a `04:40:46Z` (23:40:46 Lima).
- La rama asociada al servicio siguió siendo `integration/giuliano-f007-query-edges-20261127`; auto-deploy permaneció apagado y no se modificaron variables. El deploy F-007 previo (`dep-dccbrnh42hec73cs1cgg`, SHA `425253b914036c24f915c21ab281ec47b80d02e6`) quedó deactivated al activarse F-008. Tras la corrida, Giuliano restauró el SHA F-007 por deploy manual [`dep-dcce82c9v7es73ch5je0`](https://dashboard.render.com/web/srv-dccbrn942hec73cs1a6g/deploys/dep-dcce82c9v7es73ch5je0), que quedó `live` a `2026-12-09T05:17:03Z` (00:17:03 hora Lima).
- Billing consultado antes de la prueba: Free Instance Hours `114.42/750`, Pipeline `39/500 min`, Bandwidth `130 MB/5 GB`. La corrida cabe holgadamente en los incluidos; el campo de accrued charges no aparecía en la captura, así que el costo `$0` se considera esperado, no un monto de cargos acumulados verificado.

## Solicitudes y resultados

| Etapa | Hora UTC (Lima) | Request ID | Resultado observado | Correlación Render |
|---|---|---|---|---|
| Autenticación preliminar, no cuenta como intento F-008 | `04:53:51Z` (`23:53:51`, 08/12) | `21e9dd74-d19b-44a5-a9d5-6b770b5345d0` | `401`, bearer no aceptado. | `http_access`, ruta `UNMATCHED`, `elapsedMs=1`; no evento del escenario, no consumió intento. |
| Filtro válido, upstream simulado no disponible | `04:58:08Z` (`23:58:08`, 08/12) | `ce10e298-e2e0-42e9-913a-8aeff6379aff` | `503 CATALOG_UNAVAILABLE`; status, modo y request ID confirmados en Render. | Intento 1 `upstream_503`, `catalog_error`, `http_access`, `simulation=SIMULADA`, `noG6=true`. |
| Mismo filtro, upstream fixture demora más que timeout BFF | `04:58:33Z` (`23:58:33`, 08/12) | `56fe8db5-9f52-45a5-a9d5-6b770b5345d0` | `503 CATALOG_TIMEOUT`, mismo marcador QA. | Intento 2 `delayed_200_timeout` (fixture planificó 200 tras 2000 ms); BFF timeout ~500 ms, `catalog_error`, `http_access`, y aborto del cliente fixture. |
| Mismo filtro, recuperación del fixture | `05:01:08Z` (`00:01:08`, 09/12) | `03ea6540-3add-42c2-a4e0-2717527c8e2d` | `200`, un producto sintético `f007-simulated-product`, página `0/2`, total 1; mismo marcador QA. | Intento 3 `recovery_200`, `catalog_read`, `http_access`, todos status 200. |
| Rango invertido `minPrice=20&maxPrice=10` | `05:04:15Z` (`00:04:15`, 09/12) | `ea9f9d7b-6524-4df4-8dc1-0d847b0bc49e` | `400 INVALID_PRICE_RANGE`, `X-QA-Simulation: SIMULADA; NO-G6`. | `catalog_error` y `http_access`, `elapsedMs=1`; no aparece `qa_f007_fixture_attempt`, por lo que se rechazó antes del upstream. |

Los bodies/headers compartidos por Giuliano para timeout, recuperación y rango inválido coinciden con Render por request ID y hora; el primer `503 CATALOG_UNAVAILABLE` está confirmado en los logs. El header `X-Catalog-Source: REAL` identifica la ruta del BFF real; no significa que el proveedor sea G6. Los logs marcan explícitamente `simulation=SIMULADA`, `noG6=true`, escenario `filters` y el ID de ejecución. Los valores del bearer y del ID de ejecución se omiten.

## Estado y reversión

- La secuencia desplegada esperada quedó completa: `503 CATALOG_UNAVAILABLE → 503 CATALOG_TIMEOUT → 200`, más `400 INVALID_PRICE_RANGE` sin llamada upstream.
- Render MCP disponible aquí no proporciona rollback a un deployment anterior ni permite seleccionar un SHA para deploy. No se activó el branch head por riesgo de sustituirlo por otro commit; Giuliano restauró por SHA desde el Dashboard.
- **Estado final:** servicio QA en F-007, SHA `425253b914036c24f915c21ab281ec47b80d02e6`, deployment `dep-dcce82c9v7es73ch5je0` `live`. La rama configurada, variables y auto-deploy permanecen sin cambios.
- La restauración F-007 inició a `2026-12-09T05:15:53Z` y quedó Live a `05:17:03Z` (00:17:03 hora Lima). El deployment F-008 `dep-dccdn45bedkc73dr832g` quedó deactivated. Render API confirmó servicio no suspendido, plan Free, rama F-007 y auto-deploy desactivado.
- No se tocó Production, el servicio oficial ni staging compartido. BE #53 sigue pendiente de la traza/APIM/G6 y revisión independiente; toda esta evidencia es una simulación del upstream en loopback.
