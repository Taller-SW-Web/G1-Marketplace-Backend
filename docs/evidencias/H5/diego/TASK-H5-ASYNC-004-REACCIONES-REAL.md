# TASK-H5-ASYNC-004 (`BE #316`): Evidencia REAL de reacciones a eventos de Seguridad (G7 → RabbitMQ → Marketplace)

- **Issue:** [BE #316](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/316)
- **Responsable:** `@DiesmEsp` · **Revisor:** `@saire22`
- **Implementación promovida a `main`:**
  - [PR #389](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/389) (`9b2280d`): reacciones transaccionales en `SecurityUserReactionService`, tabla `security_user_states` y validación en `AuthGuard` / `SessionStore`.
  - [PR #409](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/409) (`769e3b7`): compatibilidad de timestamp `fecha` UTC (0 a 9 decimales).
  - [PR #390](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/390) (`f50938b`): métricas, logs con `correlationId` y recuperación.
  - [PR #534](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/534) (`625ce81`, merge `88c0393` en `develop`) y [PR #536](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/536) (`dff3886` en `main`): serialización por usuario (`pg_advisory_xact_lock`), guarda por `fecha` (`last_event_occurred_at`), `occurred_at` en inbox y verificación de reconciliación previa al arranque (`assertNoUnreconciledStates`).

## 1. Entorno autorizado y precondiciones

- **Servicio consumidor:** `g1-marketplace-backend` en Render (`srv-db05v0navr4c73e9mnug`, deploy `dep-dcbdf7etlv9c73fa3bq0`, SHA `dff3886`), con las 16 migraciones de Prisma aplicadas (`20261206000100_security_user_state_last_event_occurred_at` incluida) y `0` filas heredadas sin reconciliar en `security_user_states`.
- **Único consumidor:** `SECURITY_EVENTS_ENABLED=true`, `SECURITY_EVENTS_PREFETCH=1`, `SECURITY_EVENTS_MAX_RETRIES=3`, `SECURITY_EVENTS_BACKOFF_BASE_MS=1000`, `SECURITY_EVENTS_BACKOFF_MAX_MS=30000` únicamente en `g1-marketplace-backend`; `g1-marketplace-backend-staging` permaneció con `SECURITY_EVENTS_ENABLED` desactivado (`false`).
- **Broker:** CloudAMQP aislado (`marketplace.usuarios`, DLX `seguridad.usuarios.dlx`, routing key `descartado`, `seguridad.usuarios.dlq`, `Consumers = 1`, `0` mensajes pendientes al iniciar).
- **Cuentas sintéticas (sin PII ni secretos):**
  - **Cuenta C (intervenida):** cuenta de prueba dedicada sin MFA, preparada con `1` sesión activa (`auth_sessions`), `1` ítem en carrito (`carts` `ACTIVE` / `cart_items`) y `1` ítem en favoritos (`wishlist_items`).
  - **Cuenta B (control, no intervenida):** cuenta de prueba testigo con sesión activa, `1` ítem en carrito y `1` ítem en favoritos.

## 2. Verificación previa de conexión G7 → Marketplace (07/12/2026)

| Evento | `eventoId` | Emisión G7 (UTC) | Procesamiento G1 (UTC) | Resultado observado |
|---|---|---|---|---|
| `usuario.creado` | `71cec279-9f41-4cf2-adc2-a19bd786aec0` | `2026-12-07T20:18:53Z` (`occurred_at`: `20:18:53.29Z`) | `2026-12-07T20:18:54.526Z` | Log `security_user_event_processed` (`processedTotal: 1`) y fila única en `security_user_event_inbox` (`security_user_states` permaneció en `0` filas). |

## 3. Corrida REAL de reacciones y restauraciones (08/12/2026 UTC / 07/12/2026 noche Lima)

Ventana coordinada con Seguridad (G7), apuntando su despliegue temporalmente al broker aislado de G1 y revirtiendo al cierre. En todos los pasos los conteos de BD se verificaron por consultas de solo lectura en `marketplace-db` (`dpg-dc8ah4u8bjmc73cv2060-a`) y los logs de aplicación de Render (`srv-db05v0navr4c73e9mnug`).

| Paso | Evento | `eventoId` | Emisión G7 (UTC) | Consumo G1 (UTC) | Estado en `security_user_states` (Cuenta C) | Efecto en Cuenta C (`sesión / carrito / favoritos`) | Cuenta B (control) |
|---:|---|---|---|---|---|---|---|
| 1 | `usuario.roles_cambiados` (`VENDEDOR`) | `286a283c-5d46-4e21-b657-00dacae18afc` | `2026-12-08T04:21:41Z` (`occurred_at`: `04:21:41.706Z`) | `2026-12-08T04:21:42.210Z` | `ROLE_CHANGED` (`invalidated_at` / `last_event_occurred_at`: `04:21:41.706Z`) | `1 / 1 / 1 → 0 / 0 / 0`; luego reautenticación con `VENDEDOR` y recarga a `1 / 1 / 1` | `2 / 1 / 1` (intacta) |
| 2 | `usuario.bloqueado` | `c634d148-0c26-4ba7-bcb6-73124953b7a5` | `2026-12-08T04:34:09Z` (`occurred_at`: `04:34:07.891Z`) | `2026-12-08T04:34:11.055Z` | `BLOCKED` (`invalidated_at` / `last_event_occurred_at`: `04:34:07.891Z`) | `1 / 1 / 1 → 0 / 0 / 0` | `2 / 1 / 1` (intacta) |
| 3 | `usuario.desbloqueado` | `05d9e024-f63d-434f-9ac2-fd71d8460774` | `2026-12-08T04:37:26Z` (`occurred_at`: `04:37:26.424Z`) | `2026-12-08T04:37:29.914Z` | `ACTIVE` (`last_event_occurred_at`: `04:37:26.424Z`, `invalidated_at` preservado en `04:34:07.891Z`) | Reautenticación habilitada y recarga a `1 / 1 / 1` | `2 / 1 / 1` (intacta) |
| 4 | `usuario.desactivado` | `0fe821ef-93fa-483b-badf-148302ffb4fa` | `2026-12-08T04:44:13Z` (`occurred_at`: `04:44:12.933Z`) | `2026-12-08T04:44:14.257Z` | `DEACTIVATED` (`invalidated_at` / `last_event_occurred_at`: `04:44:12.933Z`) | `1 / 1 / 1 → 0 / 0 / 0` | `1 / 1 / 1` (intacta) |
| 5 | `usuario.reactivado` | `4a0b17f3-e4d2-4c19-bcdb-11dbb07f405b` | `2026-12-08T04:47:57Z` (`occurred_at`: `04:47:56.995Z`) | `2026-12-08T04:47:57.501Z` | `ACTIVE` (`last_event_occurred_at`: `04:47:56.995Z`, `invalidated_at` preservado en `04:44:12.933Z`) | Cuenta restaurada a `ACTIVE` | `2 / 1 / 1` (intacta, `0` filas en `security_user_states`) |

Logs estructurados observados en `g1-marketplace-backend`: `security_user_event_processed` para cada `eventoId` (usando el mismo `eventoId` como `correlationId`), con `6` filas únicas totales en `security_user_event_inbox` contando el evento previo `usuario.creado`.

## 4. Límites declarados y evidencia complementaria

- **Ventana coordinada:** la prueba se ejecutó con el servicio desplegado de G7 apuntando temporalmente al broker aislado de G1 y revirtiendo al concluir la ventana; al cierre no quedó flujo permanente desde el broker propio de G7.
- **Preservación de historial de checkout:** en esta corrida Cuenta C no tenía `checkout_operations` asociadas; la preservación de carritos vinculados a `checkout_operations` (cambio a `ABANDONED` sin pérdida de historial) y el descarte concurrente de eventos atrasados (`stale`) permanecen cubiertos en `test/security-user-reactions.integration-spec.ts` sobre PostgreSQL 16 desechable (CI en verde sobre [PR #534](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/534) y [PR #536](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/536)).
- **Resiliencia en broker compartido (`#315` / `#394`):** esta corrida valida las reacciones de dominio y restauraciones de `#316`; no sustituye las pruebas separadas de redelivery duplicada o backoff/DLQ por agotamiento en el broker compartido.
