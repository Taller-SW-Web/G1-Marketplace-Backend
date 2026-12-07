# TASK-F010-INT-001 — retest de páginas 0 y 1 en el corte APIM vigente

**Issue:** [Backend #61](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/61)
**Inicio:** `2026-12-06T19:17:06.038Z`
**Destino:** BFF público `https://g1-marketplace-backend.onrender.com`
**Consulta:** `q=G6 QA Marketplace Desempate`, tamaño 1, páginas 0 y 1, sin sort explícito.

## Identidad del corte consultada

La metadata de Render indicó que el servicio `g1-marketplace-backend` (`srv-db05v0navr4c73e9mnug`) tenía `dep-dcaq7ulg1s2s73c1d840` como deploy `live`, con commit `d89622c6d6ba11e80afa6f40e32868f91003b6f0`; el deploy finalizó a las `2026-12-06T18:06:48.461111Z`. GitHub compara el SHA previo del corte APIM, `bcac2f6b279954c43bfa067a773c6629c6bbc502`, como ancestro de `d89622c` (`ahead_by=320`, `behind_by=0`). `src/catalog/provider.ts` en `d89622c` mantiene el proveedor REAL que usa `createG6Auth`.

Esta comprobación identifica el commit/deploy en la metadata de Render y la relación de código. No prueba el valor efectivo de `PRODUCTOS_BASE_URL`, la configuración/runtime del proveedor ni que una petición haya alcanzado APIM.

## Resultado de una sola tanda

Los dos `GET` forman parte del comando exacto registrado en [el retest F-008](TASK-F008-INT-001-apim-retest.md#comando-ejecutado); se enviaron en paralelo, sin cookies ni credenciales. Ambos fallaron en resolución DNS local (`TypeError`, causa `EAI_AGAIN`) antes de recibir una respuesta HTTP:

| Caso | ID generado para el header saliente | Duración | Resultado |
| --- | --- | ---: | --- |
| página 0, tamaño 1 | `98190989-190a-415e-b6ad-985159530291` | 22 ms | `NETWORK_OR_TIMEOUT`, `EAI_AGAIN` |
| página 1, tamaño 1 | `20e8f1f7-7e0c-4091-89a6-ec578169de66` | 22 ms | `NETWORK_OR_TIMEOUT`, `EAI_AGAIN` |

Esos UUID son **solo IDs generados localmente para el header que se intentó enviar**; ninguno fue devuelto por el BFF y no hay `X-Request-Id` del BFF ni correlación de APIM. No hubo status, headers, cuerpo o productos observables. El código de salida del proceso fue `0` porque el harness imprime cada resultado y no convierte un bloqueo de red en error de proceso; no es un pase.

No se interpreta `EAI_AGAIN` como fallo del servicio. No se reintentó esta tanda.

## Pendiente exacto

Sebastian dio conformidad al caso API fuera de rango page=2&pageSize=1 en el corte previo (200/REAL, vacío, metadatos conservados). La tanda del 06/12 no obtuvo respuesta por EAI_AGAIN local. El seguimiento del 07/12 sí registra páginas 0/1 sin sort explícito, por la ruta FE→BFF, con productos distintos y request IDs en la sección siguiente. Esa evidencia no expone SHA del Backend ni traza APIM, y no reejecuta el fuera de rango. UI, reset de URL y OPEN-03 se reportan aparte en FE #36. La dependencia formal #49 y la revisión siguen pendientes; el PO permite evaluar #61 separadamente de #45.

### Páginas 0 y 1 por proxy FE → BFF — 2026-12-07

**Ventana de observación:** 00:29–00:50 UTC. **Deployment Frontend:** Vercel READY dpl_9dievsioRncHS6Z8BKp2yF434nJi, source FE 4ebc1aedee88f4c4ce0633ebd207d296db61efe1. Las solicitudes pasaron por /api/catalog/products del FE al BFF. Ambas respuestas fueron 200/REAL/no-store, total 2 y 2 páginas, con el orden esperado de los dos homónimos. No se especificó sort; los IDs son los devueltos por la ruta FE→BFF.

| Página | Producto | Request ID |
| --- | --- | --- |
| 0 | ord-002 | fee95914-8ad1-4092-8459-95b4ef818905 |
| 1 | ord-001 | c68aa00a-a09b-449a-a465-25342bcb0e05 |

Esto aporta el retest positivo de páginas 0/1 que no pudo obtenerse en la tanda del 06/12 por EAI_AGAIN local. La respuesta no expone SHA de Backend ni correlation/trace de APIM. Esta tanda de páginas no reejecutó el caso fuera de rango; una observación posterior por la misma ruta FE→BFF queda separada en la sección siguiente.

**Pendiente:** correlación upstream APIM y gates/dependencias formales conservados en el resumen #328. La observación por proxy no demuestra por sí sola versión de proveedor ni un comportamiento negativo/timeout.


### Retest API actual fuera de rango por proxy FE → BFF — 2026-12-07

Al consultar /api/catalog/products?page=2&pageSize=1&sort=NAME_ASC desde la UI, la ruta del proxy FE→BFF respondió HTTP 200/REAL con data=[], page=2, total=2 y pages=2. Request ID devuelto: d90b9e0e-6107-4c52-b236-55cab6840f9c.

Esta es la respuesta del endpoint vía proxy; no identifica SHA del Backend ni aporta correlation/traza de APIM. No se incluye aquí el click del botón de recuperación: esa interacción de UI se registra por separado en FE #36 y no se atribuye como resultado de #61. Se conserva la dependencia #49 y la revisión independiente.
