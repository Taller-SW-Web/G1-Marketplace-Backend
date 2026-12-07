# F-024 — verificación REAL de promoción G6

**Fecha y hora:** 06/12/2026, 19:57:45 (Lima)  
**Entorno:** producción, Frontend Vercel → BFF Marketplace en Render → promociones G6  
**Operación BFF:** `POST /api/v1/checkout/benefits`  
**Resultado BFF:** HTTP 200; 2.589 ms  
**`requestId` del BFF:** `8a8a8e71-b8bc-4f36-a662-8fb2d226ba67`

## Solicitud y resultado

- Cupón: `ENTRENA5`
- SKU: `ADI-ENT22-AZU-M`, cantidad 1
- Canal: `MARKETPLACE`
- Resultado visible en el resumen: cupón aplicado, fuente de beneficios `G6 (REAL)`, descuento S/ 3,99; subtotal S/ 79,90 y total estimado S/ 83,91 incluyendo envío G2 de S/ 8,00.
- El BFF recibió la respuesta y actualizó la cotización vigente. No se avanzó a pago ni se creó pedido o reserva de inventario.

Render registró el `POST /api/v1/checkout/benefits` con estado 200 y duración 2.589 ms. El adaptador asigna un `X-Correlation-Id` propio a la solicitud upstream de G6, pero no lo incluye en el log ni en la respuesta del BFF; por eso esta evidencia conserva el `requestId` de entrada del BFF y no atribuye ese valor como correlación G6.

La evaluación inicial del 02/12 había devuelto 503 (`ad9e56ca-3d96-409d-a929-c3ea3d2a0704`). Esta verificación se realizó tras el aviso de G6 de corrección desplegada. No se compartieron credenciales ni tokens.

## Pruebas automatizadas

El repositorio contiene pruebas unitarias sintéticas del adaptador G6 de promociones y del gateway. En el checkout local de esta corrida no pudieron arrancar: SWC no materializó su binding nativo por las ACL del caché del entorno. El resultado REAL anterior es la verificación end-to-end del despliegue; no se presenta como ejecución de esa suite unitaria.
