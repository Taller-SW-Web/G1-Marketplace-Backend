# A07 · Fallos de identificación y autenticación (OWASP Top 10 2021) · límite de intentos

**Fecha:** 3/12/2026 · **Responsable:** Jim Segovia · **Criterio:** Seguridad y desarrollo seguro OWASP (≥ 2 categorías)

## Riesgo
Sin un freno propio, una persona podía **adivinar contraseñas y códigos OTP** probando sin límite contra `POST /auth/login`, `POST /auth/otp/verificar` y `POST /password/recuperar`. El BFF solo repetía el `429` que a veces devolvía Seguridad (G7); si G7 no limitaba o fallaba, no había ningún freno en Marketplace.

## Antes
- `src/auth/g7.client.ts` y `account.service.ts` solo **traducían** un `429` recibido de G7 a `RATE_LIMITED` / `DEMASIADAS_SOLICITUDES`.
- No existía ningún contador de intentos en el BFF (no hay `throttler` ni equivalente en `src/`).

## Después
`AttemptLimiter` (`src/auth/attempt-limiter.ts`), conectado en `AuthController` y `AccountController`:

| Endpoint | Qué se cuenta | Clave | Límite |
|---|---|---|---|
| `POST /auth/login` | Solo los intentos **fallidos** (401). Un acierto reinicia el contador | Correo | 5 por 15 min |
| `POST /auth/otp/verificar` | Solo los códigos **incorrectos** (401). Un acierto reinicia | Desafío OTP (cookie `g1_challenge`) | 5 por 15 min |
| `POST /password/recuperar` | **Cada solicitud** (evita inundar un buzón) | Correo | 5 por 15 min |

Al pasarse responde `429 RATE_LIMITED` con `retryAfterSeconds` y el mensaje **neutro** «Espera antes de volver a intentarlo.»: no dice si la cuenta existe ni cuántos intentos quedan. El Frontend ya traduce ese código («Has realizado varios intentos. Espera antes de volver a intentarlo.»).

### Decisiones de diseño
- **Se limita por cuenta y por sesión, no por IP.** El Backend recibe las solicitudes desde el servidor del Frontend (Vercel), así que todas las personas llegan con la misma IP: limitar por IP bloquearía a todos a la vez.
- **El OTP se limita por la cookie del desafío (`g1_challenge`), no por toda la cabecera `Cookie`**: variar cookies irrelevantes no da un contador nuevo. Si la cookie falta o viene duplicada (ambigua), la solicitud no llega a validar ningún código y no se cuenta.
- **Solo cuentan fallos de credenciales** (401). Un error de Seguridad (503) no consume intentos.
- **Memoria acotada:** como máximo `MAX_TRACKED_KEYS` = 10.000 claves en seguimiento. Al llenarse se descartan primero las vencidas y, si aún falta lugar, las más antiguas (las que vencen antes). Un fallo repetido de la misma clave no ocupa lugar extra.
- **Los contadores viven en memoria y las claves se guardan como hash (SHA-256).** Se reinician al reiniciar el servicio; el límite fuerte sigue siendo el de G7.
- **Configurable:** `AUTH_RATE_LIMIT_MAX` (5) y `AUTH_RATE_LIMIT_WINDOW_SECONDS` (900). `AUTH_RATE_LIMIT_ENABLED=false` lo apaga; en `NODE_ENV=test` está apagado salvo que se active con `true`.

## Pruebas
| Archivo | Qué demuestra |
|---|---|
| `src/auth/attempt-limiter.spec.ts` (14) | 5 fallos permitidos y el sexto da 429; mensaje neutro; segundos de espera y liberación al terminar la ventana; acertar reinicia; cuentas y tipos independientes; correo normalizado; configuración válida e inválida; apagado en pruebas; **memoria acotada** (nunca supera 10.000 claves, descarta vencidas primero, una cuenta reciente sigue limitada tras saturarla) |
| `src/auth/auth-rate-limit.spec.ts` (13) | Login, OTP y recuperación por controlador; no se vuelve a consultar a Seguridad tras el bloqueo; **variar cookies irrelevantes no evade el límite del OTP**; cookie del desafío duplicada no se cuenta; Seguridad caído no consume intentos; funciona sin limitador inyectado |
| `test/auth-rate-limit.e2e-spec.ts` (3) | **Por HTTP:** 5 × 401 y la sexta 429 con `code: RATE_LIMITED` y `retryAfterSeconds`; el 429 es **idéntico exista o no la cuenta**; otra cuenta sigue iniciando sesión |

Local: **1073 pruebas unitarias en verde**, 119 de extremo a extremo de acceso y cuenta, `lint` y `typecheck` limpios.

### Cómo reproducirlo
```
npm run test:unit -- --runTestsByPath src/auth/attempt-limiter.spec.ts src/auth/auth-rate-limit.spec.ts
npm run test:e2e  -- --runTestsByPath test/auth-rate-limit.e2e-spec.ts
```

## Límites declarados
- El contador es **por instancia y en memoria**: con varias instancias del BFF cada una cuenta aparte, y se reinicia al reiniciar el servicio.
- Con la memoria llena (10.000 claves activas) se descartan las más antiguas: quien envíe 10.000 correos o desafíos distintos dentro de una ventana de 15 minutos podría desplazar el contador de otra cuenta. Cada intento además pasa por Seguridad (G7), que mantiene su propio límite.
- Limitar por cuenta permite que alguien **bloquee temporalmente** a otra persona (15 min) fallando a propósito su correo. Se aceptó a cambio de no depender de la IP; la ventana corta lo acota.
- No cubre `POST /password/restablecer`, cuyo token tiene alta entropía y lo valida Seguridad.
- No se probó contra Seguridad (G7) en vivo desde local: las pruebas usan el servicio simulado.
