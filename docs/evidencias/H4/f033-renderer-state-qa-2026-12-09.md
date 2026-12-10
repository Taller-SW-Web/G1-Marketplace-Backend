# F-033 — QA de renderizado de estados de despacho (2026-12-09)

## Alcance

Esta evidencia cubre el hueco de aserciones de renderizado asociado a Frontend #82. El renderer `v1` ya reconoce `ASIGNADO`, `EN_CAMINO` e `INCIDENCIA`; la cobertura previa verificaba otros estados y que la entrega comercial no enviara correo para esos tres. Faltaban comprobaciones directas de su representación HTML y texto plano.

La PR añade casos unitarios a `src/notifications/email-template.spec.ts`. Para cada estado se comprueba etiqueta en asunto, tabla HTML y texto plano, CTA de seguimiento en ambos formatos y repetibilidad del resultado con el mismo snapshot. No cambia el renderer ni la compuerta de entrega.

## Fixture y límites

Se usan únicamente datos sintéticos embebidos en el test (`PED-DEMO-001`, fecha fija y dominio reservado `marketplace.example.invalid`). La prueba invoca `renderTransactionalEmail` en memoria: no usa una cuenta o proveedor de correo, no envía mensajes y no consulta PII, secretos ni servicios desplegados. El resultado es evidencia local de renderer, no una captura de cliente de correo ni validación de staging.

La evidencia visual/manual real después de la entrega de PR #537 continúa pendiente para Frontend #82. Esta PR solo cubre el hueco automatizable de estados.

## Verificación local

- Compilación TypeScript aislada del renderer y su spec en `/tmp`: correcta.
- Jest sobre los archivos compilados, con transformaciones desactivadas: **9 pruebas aprobadas**.
- Jest estándar del repositorio no llegó a ejecutar la suite porque `@swc/core` no pudo cargar su binding nativo en el clon aislado.
- `npm run typecheck` no pasó en este clon: el chequeo global reporta modelos y métodos de Prisma generados ausentes, incluidos errores en suites ajenas a F-033. No se ejecutó generación de cliente ni se leyeron variables de entorno.

Los comandos y resultados describen un entorno de prueba local aislado; los checks de CI de esta PR deben completar la verificación del repositorio.
