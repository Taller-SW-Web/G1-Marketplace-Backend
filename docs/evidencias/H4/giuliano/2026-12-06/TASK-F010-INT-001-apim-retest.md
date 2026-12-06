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

Sebastian dio conformidad al caso API fuera de rango `page=2&pageSize=1` en el corte APIM previo (200/REAL, vacío, metadatos conservados). Su observación para el flujo completo fue repetir páginas 0 y 1 en el SHA vigente y enlazar los IDs devueltos. Este intento no aporta esas dos respuestas, IDs BFF ni evidencia de productos distintos. UI, reset de URL y OPEN-03 pertenecen a FE/QA según esa revisión. La dependencia formal #49 sigue abierta; el PO permite evaluar #61 separadamente de #45.
