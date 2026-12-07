# F-015 — verificación REAL de recomendaciones G6

**Fecha y hora:** 03/12/2026, 11:48:26 (Lima)  
**Entorno:** Azure Chile, Gateway G6 → Recommendations  
**Operación:** `GET /api/v1/recomendaciones?productoId=abab3400-46eb-58f7-78d5-8204418b60d9&canal=MARKETPLACE`  
**Resultado:** HTTP 200; 5.038 s  
**`X-Correlation-Id`:** `e0dfebd0-72a7-4848-9614-72a692d686d4`

## Evidencia reportada

- G6 confirmó que la correlación fue procesada en Azure a las 11:48:25 y recorrió Gateway, Recommendations y los servicios relacionados.
- El adaptador local H6 enriqueció los productos adidas Entrada 22 y Nike Park VII a partir de la respuesta.
- El resultado acredita una lectura REAL directa de Recommendations y el enriquecimiento en el adaptador local para esta corrida.

## Límite de la evidencia

No acredita por sí sola la validación del BFF desplegado ni el render de las tarjetas en el Frontend. El intento posterior con correlación `98dda630-5915-4659-afcb-ece0bb0c077d` no aparece en las trazas de ingreso de G6, por lo que no se interpreta como una respuesta vacía de G6. No se repite la llamada directa; para cerrar el recorrido pendiente se requiere validar una solicitud observada desde el BFF desplegado hasta la interfaz.

G6 reportó que el HTTP 200 directo anterior seguía siendo válido para la prueba. Esta evidencia conserva la correlación confirmada por G6 y no la sustituye por un identificador distinto.
