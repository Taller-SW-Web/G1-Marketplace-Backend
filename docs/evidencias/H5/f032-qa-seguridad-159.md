# F-032 · QA de seguridad / DevSecOps · Backend #159

**Corte:** 2026-12-01 (America/Lima)
**Responsable:** Fernando Saire (`saire22`) · **Revisor asignado en el issue:** Jim Segovia
**Issue:** [TASK-F032-QA-002 #159](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/159) · **Base revisada:** `develop` `486593187cd1aa1a636027b7e500c9de74a04b0b`
**Entorno:** local, con datos sintéticos y herramientas aisladas. Esta ficha no declara integración REAL ni cierre del issue.

## Alcance funcional revisado

- `OrdersTrackingService.getMyOrderTracking` verifica la titularidad mediante la consulta del pedido antes de consultar la bandeja de eventos. Las pruebas focales comprueban que un pedido ajeno o no disponible no continúa hacia la consulta de eventos.
- La proyección de seguimiento entrega estado, número de seguimiento, fecha estimada e hitos; no incluye coordenadas ni datos del repartidor.
- El receptor de Ventas toma `VENTAS_WEBHOOK_TOKEN` de configuración del servidor. Las pruebas locales cubren autenticación/correlación y que el token no aparezca en la respuesta. No se leyó ni se registró el valor de ningún secreto.
- El comportamiento de proveedor y persistencia se validó con dobles/fixtures locales. No demuestra intercambio REAL con Ventas, Despacho ni el Frontend desplegado.

## Pruebas locales

| Verificación | Resultado | Límite |
| --- | --- | --- |
| `orders-tracking.service.spec.ts`, `shipment-webhook.spec.ts`, `prisma-shipment-event.sink.spec.ts` | 3 suites; **28/28** pruebas aprobadas | Mocks/fixtures locales |
| `shipment-webhook-correlation.e2e-spec.ts` | 1 suite; **2/2** pruebas aprobadas | E2E local; no se conectó a Ventas real |
| `npm run typecheck` con `tsBuildInfoFile` en D: | Exit 0 | TypeScript; no es CI |

La primera ejecución de las suites tuvo tres fallos de setup porque la copia local de Prisma Client estaba desactualizada. Después de `npm run prisma:generate`, las 28 pruebas focales pasaron. No se modificó `package-lock.json` para esta tarea.

## DevSecOps y dependencias

| Herramienta | Resultado | Alcance |
| --- | --- | --- |
| Semgrep, reglas locales `.security/semgrep.yml` | 4 reglas; 235 archivos de código; **0 hallazgos** | El análisis terminó correctamente con métricas desactivadas |
| Gitleaks 8.30.1 | **Sin secretos detectados** | Escaneo de solo lectura de `src/` y `test/`; no se escaneó el historial Git |
| `npm audit` del árbol completo | 20 moderadas; **0 altas/críticas** | No equivale a 0 vulnerabilidades |
| `npm audit --omit=dev` | **0 vulnerabilidades** | Dependencias de producción según el lockfile actual |
| OSV Scanner 2.7.1 | 8 avisos en 5 CVE; ninguno alto/crítico | Detectó avisos moderados en `glob`, `minimatch` y `terser`; se conservó el lockfile y queda el triage/revisión de dependencias. El scanner terminó con exit 1 por hallazgos, no por error de ejecución. |

## DAST local

Se ejecutó ZAP 2.17.0 en modo baseline pasivo en una red Docker interna con Postgres temporal, Prism y contrato G7 fijado al commit `1b8f2e35448075a6c396b70fdd4ec1d5b1aa9201`. El código de la aplicación procede de `develop` `486593187cd1aa1a636027b7e500c9de74a04b0b`; el archivo de reporte registra el snapshot de rama `6ee55ac9c694477968e693d1bb29b77e659d0461`, cuyo delta era solo la primera ficha de evidencia. El resultado fue **59 PASS, 0 FAIL y 2 avisos Low (Medium)**. El código de salida 2 de ZAP corresponde a esos avisos; el runner terminó y limpió los contenedores, la red y el volumen.

Avisos observados:

- `X-Powered-By` reportado en 4 rutas: capacidades de auth, OTP solicitar/verificar y registro.
- Falta `X-Content-Type-Options` reportado en 4 rutas: capacidades, sesión, política de contraseña y logout.

El seed ejercitó rutas de autenticación/contraseña, direcciones de checkout no autenticadas y `GET /api/v1/orders/DAST-159-SYNTHETIC-ORDER-0001/tracking` sin token. Tracking respondió **401** y el seed comprobó que el ID sintético no apareciera en el cuerpo. Esto acredita que la ruta exige autenticación y que la respuesta anónima no devuelve ese identificador; no prueba el control de titularidad entre dos usuarios autenticados. Tampoco cubre el webhook de envíos ni el bundle Frontend. El reporte sanitizado está en [`dast-159/baseline.json`](dast-159/baseline.json).

Para ejecutar el baseline se copió temporalmente el runner a una carpeta de D: y se ajustó allí el comando de arranque de Prisma para usar el binario local, ya que la imagen de runtime elimina `npx`. No se cambió el `tools/dast/compose.yaml` del repositorio como parte de esta rama; la corrección del runner base se propone por separado en [BE PR #465](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/465).

## Brechas y estado

- No hubo credenciales de producción/sandbox, request/response REAL ni traza de Ventas o Despacho; no se inventaron valores. El estado de **#158 continúa abierto y bloqueado** por I-03/I-06, así que la frontera de integración real sigue pendiente.
- No se comprobó en esta rama el bundle del Frontend, CI ni un despliegue.
- SCA reporta dependencias moderadas que requieren decisión/revisión; el análisis no reportó altas/críticas y el árbol de producción dio 0.
- Se solicita revisión independiente de la evidencia y de los avisos de cabeceras, y complementar DAST con dos identidades sintéticas autorizadas para probar pedido propio/ajeno cuando el entorno permita una sesión de prueba; la integración con G5 sigue requiriendo su propio gate.
- **#159 permanece abierto.** Esta rama aporta evidencia local reproducible y no declara terminada la tarea ni sustituye el gate REAL.

## Artefactos

- [Reporte ZAP sanitizado](dast-159/baseline.json)
- [Rama de evidencia](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/tree/codex/f032-qa159-security-current-20261201)
- [PR de evidencia #466](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/466) (borrador)