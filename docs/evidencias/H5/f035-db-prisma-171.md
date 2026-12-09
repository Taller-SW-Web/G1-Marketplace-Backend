# Evidencia DB/Prisma — Backend #171

**Corte:** 2026-12-01
**Issue:** Backend #171 (`TASK-F035-DB-001`), abierto y asignado a `saire22` según la verificación de este ciclo.
**Worktree/rama:** `.codex-worktrees/h5-be171-postgres16-current`, `codex/f035-be171-postgres16`.
**Base:** `e36b0cb978b1f0fa4fc943d03d86960a42e843b1` (`origin/develop`).
**Alcance:** persistencia local de `NotificationDelivery` en PostgreSQL 16 temporal. No se integró ni envió correo.

## Contexto y revisión de alcance

`NotificationDelivery` conserva la entrega durable por tipo/evento, pedido externo, cliente, destinatario cifrado, versión de payload, estado y datos de reintento. En esta base, el modelo está en `prisma/schema.prisma` y su tabla, índices y constraints forman parte de la migración baseline `prisma/migrations/0_init/migration.sql`. No hizo falta crear entidad ni migración.

Se inspeccionó y reutilizó el test sintético `test/notification-delivery.integration-spec.ts` de la worktree antigua sin modificarla. El test usa `SANDBOX_CUSTOMERS`, claves de evento únicas por proceso, bytes sintéticos y un identificador de proveedor fixture. Verifica persistencia/consulta por propietario, unicidad, constraints, rollback y concurrencia. En el `package.json` de esta base, `test:integration:ci` no enumeraba este archivo; se añadió al comando. `package-lock.json` no se modificó.

Según la revisión GitHub recibida para el corte original, #204 y #170 estaban cerrados; #171 seguía abierto y no se encontró PR abierto asociado. #172 seguía abierto/bloqueado por I-05/G-MAIL. Estos resultados DB locales no prueban integración del evento, envío ni recepción real de correo.

**Actualización de estado para BE #174 (2026-12-03):** #171 continúa abierta y la PR [#463](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/463) ya está fusionada en `develop`; incorporó esta prueba de persistencia a `test:integration:ci`. La ejecución PostgreSQL descrita en este informe sigue siendo el corte histórico de la base `e36b0cb978b1f0fa4fc943d03d86960a42e843b1`; no representa una reejecución sobre `develop` actual ni valida el flujo de correo F-035.

## Comprobaciones

Dependencias instaladas solo en esta worktree, con npm cache y temporales en D:

```powershell
npm ci --prefer-offline --cache 'D:\tallerweb- marketplace\.codex-worktrees\npm-cache-f035-be171-postgres16-20261130' --no-audit --no-fund
```

Resultado: exit `0`, 653 paquetes añadidos. `package-lock.json` quedó intacto.

Validación Prisma:

```powershell
npx prisma validate
npx prisma generate
```

`prisma validate`: exit `0`, schema válido. El `prisma generate` explícito posterior terminó con exit `1` por `EPERM` al intentar desvincular `node_modules/.prisma/client/index.js`. El cliente instalado ya estaba presente y su declaración de tipos incluía `NotificationDelivery`; no se afirma que esa invocación explícita de generate pasara.

Diagnóstico/reintento del 01/12: no había procesos `node`/`prisma` activos y `index.js` no tenía atributo `ReadOnly`. El fallo coincidía con la restricción de escritura del sandbox al reemplazar archivos en D:. Ejecuté de nuevo `npm run prisma:generate` con escritura autorizada en esta worktree:

```powershell
npm run prisma:generate
```

Resultado: exit `0`; Prisma Client v5.22.0 generado en `node_modules/@prisma/client`. Así queda resuelto el `EPERM` local de generación. Solo se regeneró el cliente ignorado bajo `node_modules`; no se modificaron schema, migraciones, baseline, package-lock ni datos de base. Después de regenerar el cliente, el root repitió la migración limpia y la prueba focal el 01/12: se aplicaron las 12 migraciones y aprobaron las 4/4 pruebas. La verificación usó un segundo contenedor PostgreSQL 16 temporal codex-be171-audit-20261201, imagen ya cacheada de 661069103 bytes, puerto localhost 55440, tmpfs de 256 MB, opción --rm y sin volumen persistente; el contenedor se detuvo y eliminó.

PostgreSQL 16 se ejecutó en `postgres:16` cacheada (667 MB), contenedor propio `codex-be171-pg16-20261130-a21bfc`, con `--rm`, datos en tmpfs, usuario/base sintéticos y puerto publicado solo en `127.0.0.1:55439`. No hubo volúmenes persistentes. El contenedor se detuvo y desapareció; los dos contenedores anteriores (`marketplace_adminer` y `marketplace_postgres`) siguieron detenidos y sin cambios.

Variables de la prueba: `DATABASE_URL` y `TEST_DATABASE_URL` apuntaron ambas a `127.0.0.1:55439/marketplace_h3_test?schema=public`; `NODE_ENV=test`, `H3_ALLOW_TEST_DATABASE_WRITES=true`. La URL no contiene credenciales reales.

Migración temporal:

```powershell
npx prisma migrate deploy
```

Resultado: exit `0`; se aplicaron las 12 migraciones encontradas, incluida `0_init` que crea `notification_deliveries` y sus constraints.

Test focal:

```powershell
npx jest --config ./test/jest-integration.json --runInBand --runTestsByPath test/notification-delivery.integration-spec.ts
```

Resultado: exit `0`, 1 suite aprobada, 4/4 pruebas aprobadas. La evidencia local cubre:

| Criterio | Caso comprobado | Resultado |
|---|---|---|
| Persistencia y separación por cliente | Crea fila sintética, actualiza estado/intentos y consulta por cliente A; cliente B no obtiene esa fila. | PASS |
| Unicidad y constraints | Duplicado del mismo tipo/evento da `P2002`; la misma clave en otro tipo se permite; `attempt_count` negativo y estado SENT inválido chocan con los CHECK constraints nombrados. | PASS |
| Rollback | Excepción dentro de transacción no deja fila de entrega. | PASS |
| Concurrencia | Dos inserts simultáneos del mismo tipo/evento producen una fila; el duplicado termina en `P2002`. | PASS |

## Frontera de la evidencia

Esto es una integración local del modelo Prisma con PostgreSQL 16 desechable, usando fixtures sintéticos. No prueba que los disparadores estén conectados al flujo real de pedido ni que un destinatario reciba mensajes. No se llamó a Ventas, G-MAIL, Brevo, staging ni producción; no se usaron buzones ni secretos. #172/I-05/G-MAIL permanece fuera de este alcance y bloquea el cierre REAL.

## Estado local

Cambios de esta tarea: `package.json` para incluir el test en `test:integration:ci`, `test/notification-delivery.integration-spec.ts` y este informe. No se cambiaron schema, migraciones ni lógica de producto. Sin commit, push ni cambios de GitHub.
