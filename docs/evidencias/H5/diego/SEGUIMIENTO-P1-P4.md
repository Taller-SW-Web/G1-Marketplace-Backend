# Seguimiento de 33 issues de Diego

Corte del 2 de diciembre de 2026, hora de Lima. GitHub registra **2 cerradas y 31 abiertas**. Este seguimiento conserva el alcance del plan original. Cada fila indica qué se puede ejecutar y qué evidencia queda por obtener.

## P1. Registrar lo hecho y cerrar el primer QA

| Issue | Trabajo | Estado en GitHub | Pendiente o criterio de cierre | Observaciones y trazabilidad |
|---|---|---|---|---|
| [BE #288](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/288) | Gobierno de repositorios | Abierta | Completar la revisión y promoción de [BE PR #475](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/475) y verificar el SHA activo en Vercel. | [BE PR #456](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/456) y [BE PR #462](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/462) fusionadas en `develop`. [Settings de BE y FE](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/288#issuecomment-7326924216). [Evidencia del despliegue](TASK-H5-CICD-008-GOBIERNO-REPOS.md#verificación-del-sha-de-producción). |
| [FE #97](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/97) | QA de catálogo F-006/F-007 | Cerrada | Completa. | Positivo, vacío, error y regresión responsive en nube. Jim aceptó el timeout inducido local y la recuperación. [FE PR #205](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/205) fusionada. [Conformidad](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/97#issuecomment-7327187779). |
| [BE #323](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/323) | C-001/C-002 en clientes de correo | Cerrada | Completa. | Fernando confirmó la evidencia. Mailpit cubre HTML y texto plano y [BE PR #459](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/459) suma Gmail y Outlook móvil. |
| [BE #312](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/312) | Políticas de APIM y Analytics | Abierta | Andrés debe confirmar operación cacheable, revisión, cabecera de HIT y acceso a QA/Analytics. Ejecutar y adjuntar captura del mismo intervalo. | [BE PR #400](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/400) fusionada con 401, 429 y trazabilidad. Caché observada como MISS. |

## P2. Integraciones por dependencia

| Issue | Trabajo | Estado en GitHub | Pendiente o criterio de cierre | Observaciones y trazabilidad |
|---|---|---|---|---|
| [BE #298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298) | Sandboxes G2/G5/G6/G7 | Abierta | Confirmar las operaciones y destinos autorizados por módulo, disponer las variables en el ámbito que consume Actions y guardar reportes de las corridas. | El [workflow](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/workflows/real-sandbox-integration.yml) ya está en main. Actions aún no registra corridas. Un health o una ruta protegida sin JWT acreditan solo ese caso. |
| [BE #316](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/316) | Reacciones a eventos de G7 | Abierta | Coordinar con G7 una cuenta sintética con sesión, carrito y favoritos y otra de control. Cotejar publicación, consumo y estado antes/después. | Usar usuario.bloqueado, usuario.desactivado y usuario.roles_cambiados. El alias usuario.eliminado se conserva para compatibilidad del consumidor. [BE PR #389](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/389) y [nombres confirmados por G7](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/316#issuecomment-7230871151). |
| [BE #320](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/320) | Reintento y duplicado de webhook | Abierta | Pedir a Ventas y Despacho sus trazas sanitizadas para el eventId de despacho y demostrar que el duplicado deja un solo efecto. | [BE PR #435](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/435) acredita en Marketplace 503 → 200 y una fila. Cada intento tiene un correlationId diferente. Falta el cotejo de los otros módulos y un duplicado REAL explícito. |
| [FE #102](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/102) | Checkout de dirección a pedido | Abierta | Acordar cuenta, dirección, carrito y cupón sintéticos, y una ventana con cotización y pedido habilitados. Ejecutar la batería y acreditar F-034 asíncrona. | Separar cotización comercial de solo lectura, compra simulada y pedido REAL. La conformidad del pedido final requiere respuesta autoritativa y un solo efecto. |
| [FE #103](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/103) | Evento real para F-032/F-035 | Abierta | Confirmar emisor y transporte, ejecutar positivo, negativo, timeout y duplicado. Pedir revisión de Jim. | Reusar [BE #320](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/320) para despacho solo si se puede enlazar al mismo evento y verificar el resultado en la UI. |
| [BE #291](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/291) | Matriz de integración | Abierta | Incorporar casos verificables al llegar los resultados de #298, #316 y #320. Mantener bloqueos y casos sin ejecutar visibles. | La matriz F-001 a F-040 está en develop por [BE PR #430](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/430). Registrar operación, resultado, entorno, SHA, fuente y traza. |

## P3. Cierre de H4 por funcionalidad

| Issue | Trabajo | Estado en GitHub | Pendiente o criterio de cierre | Observaciones y trazabilidad |
|---|---|---|---|---|
| [FE #88](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/88) | F-036 · Agregar favorito | Abierta | QA desplegado con usuarios A/B y revisión independiente. | Compartir corrida con [BE #177](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/177) y [BE #178](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/178). |
| [BE #177](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/177) | F-036 · Integración de agregar favorito | Abierta | Confirmar grants, datos y proveedor aplicable por operación, y ejecutar el caso desplegado. | Enlazar [FE #88](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/88) y la cobertura de [BE #298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298) cuando corresponda. |
| [BE #178](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/178) | F-036 · QA de seguridad | Abierta | Completar titularidad y resultados desplegados, y adjuntar revisión de seguridad. | Compartir fixtures A/B con [FE #88](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/88) sin asumir equivalencia de cobertura. |
| [FE #90](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/90) | F-037 · Ver favoritos | Abierta | Probar lista, precio, disponibilidad y responsive en el despliegue. | Correlacionar con [BE #182](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/182) y [BE #183](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/183). |
| [BE #182](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/182) | F-037 · Integración de listado | Abierta | Acordar G6, grants, datos y casos de precio/disponibilidad. Ejecutar con proveedor REAL. | Enlazar [FE #90](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/90) y los resultados aplicables de [BE #298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298). |
| [BE #183](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/183) | F-037 · QA de seguridad | Abierta | Completar aislamiento A/B y seguridad desplegada. Obtener revisión. | Reutilizar la corrida de [FE #90](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/90) con evidencia por frontera. |
| [FE #92](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/92) | F-038 · Quitar y deshacer | Abierta | Ejecutar quitar, deshacer y titularidad en despliegue. | Alinear casos con [BE #187](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/187) y [BE #188](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/188). |
| [BE #187](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/187) | F-038 · Integración de quitar | Abierta | Verificar contrato, identidad y proveedor aplicable en el entorno acordado. | Reutilizar los casos de [FE #92](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/92) donde coincida el alcance. |
| [BE #188](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/188) | F-038 · QA de seguridad | Abierta | Verificar rechazo por titularidad, cobertura desplegada y revisión. | Enlazar [BE #187](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/187) y [FE #92](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/92). |
| [FE #94](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/94) | F-039 · Favorito al carrito | Abierta | Validar la semántica vigente con SPECS y ejecutar el flujo desplegado. | Alinear [BE #192](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/192) y [BE #193](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/193) con [SPECS #15](https://github.com/Taller-SW-Web/G1-Marketplace-SPECS/pull/15). |
| [BE #192](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/192) | F-039 · Integración de favorito al carrito | Abierta | Acordar datos y frontera comercial G6, y verificar que el favorito se conserva según el contrato. | Enlazar [FE #94](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/94) y los casos de [BE #298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298) que correspondan. |
| [BE #193](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/193) | F-039 · QA de seguridad | Abierta | Validar titularidad A/B y escenarios de seguridad desplegados. | El criterio de conservar el favorito se coteja con [BE #192](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/192). |
| [FE #95](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/95) | F-040 · UI de evaluación | Abierta | Verificar UI desplegada con prompt autorizado, envío y estado posterior. | Alinear fuente del prompt y resultados con [BE #197](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/197) y [FE #96](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/96). |
| [FE #96](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/96) | F-040 · QA funcional | Abierta | Cubrir elegibilidad, envío y duplicado con datos sintéticos en el entorno acordado. | Compartir casos con [BE #195](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/195) y [BE #197](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/197). |
| [BE #195](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/195) | F-040 · Backend | Abierta | Cotejar la lógica entregada con contratos de prompt/elegibilidad y revisar casos desplegados. | El registro de CSAT con prompt sembrado manualmente en [BE PR #435](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/435) es evidencia parcial. |
| [BE #196](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/196) | F-040 · BD/Prisma | Abierta | Verificar persistencia, titularidad y unicidad con la matriz de casos y solicitar revisión. | Enlazar con [BE #195](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/195) y la corrida conjunta de [FE #96](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/96). |
| [BE #197](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/197) | F-040 · Integración | Abierta | Confirmar I-03, I-04 y G-PROMPT con G5, permisos, datos y entorno REAL. | Relacionar con [BE #298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298). Un prompt sembrado no acredita toda la integración. |
| [BE #198](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/198) | F-040 · QA de seguridad | Abierta | Completar aislamiento y evidencia de seguridad del despliegue aplicable. | Cotejar los mismos datos y SHA de [BE #197](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/197) y [FE #96](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/96). |
| [BE #199](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/199) | F-040 · Documentación | Abierta | Actualizar fuentes, evidencia y límites tras la revisión del bloque. | Enlazar resultados de [BE #195](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/195), [BE #196](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/196), [BE #197](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/197), [BE #198](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/198) y [FE #96](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/96). |
| [BE #208](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/208) | Seguimiento de 40 funciones | Abierta | Actualizar situaciones y confirmar contrato, datos, permisos y escalamiento por función con Jim. | Reutilizar corridas de F-036 a F-040 y la fuente consolidada de [BE #291](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/291). |
| [BE #214](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/214) | Matriz QA por función | Abierta | Completar positivo, vacío, error, timeout y cuentas A/B donde aplique, con revisión de Fernando. | Vincular las corridas de [BE #298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298) y [BE #291](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/291) mediante SHA y traza. |
| [BE #219](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/219) | Reestimación H5/H6 | Abierta | Confirmar capacidad, fechas, proveedor de eventos y ventana de carga con el equipo y con Jim. | Usar [BE #208](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/208) y [BE #214](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/214) para distinguir trabajo pendiente y bloqueos. |

## P4. Consolidar CI/CD

| Issue | Trabajo | Estado en GitHub | Pendiente o criterio de cierre | Observaciones y trazabilidad |
|---|---|---|---|---|
| [BE #384](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/384) | Cuatro pipelines CI y CD unificado | Abierta | Inventariar checks y hacer un plan de transición. Validar los nuevos en PRs antes de actualizar reglas y retirar los anteriores. | [BE #288](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/288) es la referencia de gobierno y del control de producción. El inventario puede avanzar con la configuración vigente. |

## Observaciones entre issues

- **P1 → P2.** #288 y #312 siguen abiertas. Los casos independientes avanzan con su entorno y SHA verificados. Si una ejecución exige un despliegue nuevo o una política concreta de APIM, documentar esa condición en su propia fila.
- **#298 → #291, #208 y #214.** Incorporar cada caso por separado. Un health acredita disponibilidad de la ruta y un rechazo sin JWT acredita ese rechazo. Un caso con dobles queda como LOCAL/MOCK. Una corrida sin respuestas HTTP queda NO_DISPONIBLE.
- **#316 → #291.** Mantener evento, publicación, consumo y efectos en una misma fila. Usar una cuenta intervenida y una de control. Para cambio de rol comprobar sesión previa y nuevo acceso según el rol; verificar purga de carrito y favoritos en los eventos a los que aplica.
- **#320 → #103 y #291.** Para el pedido sintético PED-2026-90013, el receptor observó el mismo eventId con dos correlationId. Pedir a Ventas y Despacho el mapeo por intento. El 503 seguido de 200 y una fila no acredita un duplicado posterior. Para el duplicado registrar también el efecto persistido. [Informe aprobado de #435](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/blob/e906e064462ae2520f2b95f737537f905d787f3f/docs/evidencias/H5/informe-po-392-27nov.md#32-reintento-idempotente-del-webhook-de-ventas).
- **#102 → F-034.** Registrar la notificación asíncrona solo con evidencia propia del envío/consumo. El aviso visible de Frontend y los correos de QA de #323 cubren fronteras distintas.
- **#103 → F-032/F-035.** Verificar el cambio de seguimiento visible, el receptor y, cuando aplique, una sola notificación de despacho. La evidencia del webhook cubre el receptor. El envío/recepción real del correo necesita su comprobación.
- **P3 → #219.** Usar resultados de QA y evidencia por funcionalidad para reestimar. Ventanas, permisos y dependencia del proveedor se registran como condiciones separadas.
- **#288 → #384.** Usar el inventario vigente como entrada. Verificar nombres, destino y ejecuciones de los checks nuevos antes de sustituirlos como requisitos de rama.

## Avances verificados del 02/12

- **Backend.** Abrí [PR #474](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/474) desde `develop`. Corrige el código de salida de #298 si ningún caso recibe una respuesta HTTP, amplía la cobertura local de `usuario.desactivado` de #316 y actualiza #291 con la evidencia y los ID por intento de #320. La base fue `b77b757`, el head publicado es `7f0739c`. Las pruebas locales pasaron **8/8** para runner y matriz, **31/31** para eventos de G7 y **2/2** para el receptor del webhook.
- **CI de #474.** Los **7 checks obligatorios pasaron** y al verificar no había jobs fallidos ni en curso. Se reintentaron los jobs que recibieron EOF al descargar las imágenes de Gitleaks y ZAP de GHCR. [Checks de la PR](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/474/checks).
- **Configuración de #298.** El workflow activo en `main` lee secretos de Actions, sin seleccionar un entorno de GitHub. No aparecen nombres `G*_SANDBOX_*` en los índices consultados del repositorio y de la organización accesible a este repositorio. Se necesita provisionar los destinos autorizados antes de la primera corrida útil.
- **Frontend.** En `develop` `a73a7fe` pasaron **59/59** pruebas de componentes y **19/19** de rutas con fixtures y dobles. Cubren dirección/beneficios, pago/confirmación, recuperación, aviso de correo, detalle de pedido, rutas del BFF y timeout. Guardar este resultado como LOCAL y usar la batería de la siguiente sección para #102 y #103 en QA.
- **Inventario de #384.** GitHub exige los mismos siete checks de Backend en `main` y `develop`: `Build, Compile y Test`, `SAST (Semgrep + SARIF)`, `Secret Scan (Gitleaks código + historial)`, `SCA (npm audit + OSV) y Licencias`, `Quality Gate (Cobertura Jest)`, `backend (22)` y `backend (24)`. Frontend exige `Build, Compile y Test`, `e2e-cart-checkout` y `web` en las dos ramas.

Para repetir las dos tandas locales desde el repositorio de Frontend, con sus dependencias instaladas.

```sh
npm run test:components -- tests/components/checkout-address-benefits.test.tsx tests/components/checkout-bff-verify.test.tsx tests/components/checkout-payment-confirmation.test.tsx tests/components/checkout-recovery.test.tsx tests/components/order-detail-display.test.tsx tests/components/order-email-notice.test.tsx
npm run test:server -- tests/server/checkout-api-retry-after.test.ts tests/server/checkout-bff-route.test.ts tests/server/orders-detail-route.test.ts tests/server/orders-request-timeout.test.ts
```

## Casos que hay que preparar para la primera ventana de P2

| Issue | Caso | Observación que debe quedar en evidencia |
|---|---|---|
| [BE #298](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/298) | Lectura positiva y negativo por sandbox | Operación autorizada, contrato, SHA, hora UTC, HTTP, duración y correlación sanitizada. Registrar por separado operaciones de negocio, disponibilidad y rechazos. |
| [BE #316](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/316) | Bloqueo, desactivación y cambio de rol | Cuenta QA y control. Evento, correlación, estado, sesión, carrito/favoritos según el evento y resultado de la cuenta de control. |
| [BE #320](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/320) | Fallo, reintento y duplicado | Ventas, Despacho y Marketplace con la identidad del evento y los ID por intento. Evidenciar 503, 200 y efecto persistido, más el duplicado explícito. |
| [FE #102](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/102) | Dirección → cotización → pedido y cupón | Registrar origen y entorno de dirección, cotización, beneficio y pedido. Verificar cupón válido/rechazado y el correo F-034 cuando se habilite su transporte. |
| [FE #102](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/102) | Timeout, doble clic y resultado incierto | Registrar operación, estado y recuperación. Comprobar que PREPARED y CREADO no se muestran como confirmación final y que se conserva un solo pedido. |
| [FE #103](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/103) | Evento real, timeout y duplicado | Vincular emisión, consumo, cambio visible y resultado persistido. La repetición autorizada del mismo evento debe conservar un solo efecto. |

## Coordinación pendiente

| Issue | Contacto | Qué pedir |
|---|---|---|
| #298 | Andrés y los responsables de G2, G5, G6 y G7 | Por módulo, confirmar entorno, operaciones y ventana QA, y provisionar las variables del workflow por el canal habitual. Compartir las corridas existentes si coinciden con el caso y el contrato. |
| #316 | Seguridad G7, con Jim o Fernando como enlace de G1 | Acordar ventana, cuenta intervenida y cuenta de control. Conservar hora UTC, eventId y correlación de publicación para cotejar con el efecto observado en Marketplace. |
| #320 | Michael Orosco y Fernando como enlaces con Ventas y Despacho | Cotejar el evento y los dos IDs por intento recogidos en #435. Si falta el duplicado explícito, acordar una repetición acotada con datos sintéticos en QA. |
| #102 y #103 | Jim, con los responsables de cotización, pedido y eventos según el caso | Confirmar entorno y SHA, carrito y cupón de prueba para #102, y emisor, transporte y ventana para #103. |

### Registro para cada ejecución

Fecha UTC · issue/caso · SHA de cada componente · entorno · contrato/operación · resultado esperado y observado · ID de evento/correlación sanitizado · evidencia · revisión. Registrar explícitamente REAL, LOCAL/MOCK, BLOQUEADO o SIN EJECUTAR. No incluir secretos ni PII.

## Ventanas propuestas para #102 y #103

Propuesta para el 3 de diciembre de 2026, sujeta a disponibilidad de los equipos y al GO de Jim. Ambas pruebas siguen sin ejecutar en staging.

| Issue | Ventana propuesta | Confirmaciones antes del GO |
|---|---|---|
| FE #102 | 11:30–12:15 Lima (16:30–17:15 UTC) | Andrés confirma la URL de staging, los SHAs activos de Frontend y Backend y el destino BFF del Frontend. Ventas confirma cuenta QA activa, SKU, cupón válido en ese entorno y simulación sin cobro. Jim valida la ventana y el mecanismo de timeout. Se usará una dirección sintética. |
| FE #103 / BE #320 | 14:00–14:45 Lima (19:00–19:45 UTC), solo coordinación y preflight | Saire y Michael confirman disponibilidad con Despacho y Ventas. Deben acordar quién emite y quién entrega H-05, con entorno aislado y método de timeout y duplicado. Giuliano confirma buzón C‑002 activo y quién verificará recepción. La ejecución se agenda cuando Jim dé el GO. |

Los registros de GitHub del entorno `pruebas` consultados no publican una URL que acredite el staging activo. La cuenta A fue confirmada para un ensayo anterior de G5 y G7. Su vigencia para esta ventana queda pendiente. [Confirmación histórica de la cuenta QA](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/133#issuecomment-6700954606).

Para #103, conservar el mismo `eventId` al repetir el evento y registrar la correlación de cada salto e intento. El 503 inducido y el timeout se registran como escenarios separados. La aceptación del duplicado requiere demostrar un solo efecto en Marketplace y, para C‑002, un solo aviso recibido en el buzón QA. [Acuerdo del webhook H‑05](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/318#issuecomment-7202913749).

### Observación de Vercel para #288

GitHub confirmó que `7d8766e067217248ed8f2e6d1ebec56be0e1c374` era el head de `main` al revisar y que `f87705c14218bb69ccbea17f1e600010110d471d` es el merge de [FE #210](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/pull/210) en `develop`. El [run 46933750909](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/actions/runs/46933750909) comprobó el SHA de GitHub y usó modo hook. El 200 al verificar el sitio acredita disponibilidad. La comprobación del commit desplegado quedó pendiente. GitHub muestra el nombre `VERCEL_DEPLOY_HOOK_URL` en secretos de repositorio. El entorno `production` no tiene otro valor con ese nombre en su inventario.

Las capturas del 2 de diciembre muestran un redeploy del merge de FE #195 (`cee4926`). El último estado del registro de GitHub para `7d8766e` figura como `inactive`. Sigue pendiente verificar el SHA activo de Vercel. [Captura de Vercel](capturas-gobierno/be288-vercel-production-details.jpg) · [Historial de estados](https://api.github.com/repos/Taller-SW-Web/G1-Marketplace-Frontend/deployments/8238366802/statuses)

### Cambio de gobierno solicitado por Jim

Se aplicó y verificó por la API de GitHub una aprobación por PR en `main` y `develop` de Backend y Frontend, con CODEOWNERS sin aprobación obligatoria. Se conservaron los checks de CI vigentes, siete en Backend y tres en Frontend, y la invalidación de aprobaciones obsoletas. En ambos entornos `production` se retiraron los revisores obligatorios y se conservó la restricción a ramas protegidas. Los workflows siguen disparándose por push a `main`. Esta configuración reemplaza el requisito de aprobación manual del entorno documentado en los cortes anteriores.

La evidencia de gobierno [#462](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/462) y los cambios de integración [#474](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/pull/474) ya están fusionados en `develop`. La promoción selectiva a `main` incluye esos dos cambios y el seguimiento de este archivo.
