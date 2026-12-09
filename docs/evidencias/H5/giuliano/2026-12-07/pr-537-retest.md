# F-033 · retest local de PR #537

Fecha: 2026-12-07 UTC. Retest del renderer `d85f1f588f0773294092299c7263b54bb093f8e7` incluido en PR #537. Los ensayos adicionales de C-001/C-002 se ejecutaron contra `e220706461ef73a9aff7d362232f370febc6c143`. Usan datos sintéticos; no envían correo ni hacen solicitudes externas.

## Pruebas locales

- `git show --check d85f1f588f0773294092299c7263b54bb093f8e7`: **exit 0**.
- `git diff --check origin/develop...HEAD`: **exit 0**.
- TypeScript focal de `email-template.ts` y su spec: **exit 0**.
- Jest focal directo con la configuración del repositorio: **no ejecutó pruebas**; exit 1, `Test Suites: 0`, `Tests: 0`. `@swc/core` falló al cargar su binding nativo antes de inicializar la suite.
- Compilé esos dos archivos a JavaScript en `/tmp` con TypeScript y ejecuté el mismo spec con Jest `transform: {}`: **1 suite, 7 tests PASS**. Esto ejecuta las aserciones compiladas, sin validar SWC ni CI.
- Harness directo de `renderTransactionalEmail` con Node 22.23.1: **7 aserciones PASS** para marca, ausencia de `<img>`, tabla fija, ajuste de palabras largas, escape HTML y CTA en texto. Esto no es un cliente de correo ni un mensaje recibido.
- Las pruebas focales de `email-template.spec.ts` y `commercial-mail-delivery.spec.ts`, compiladas a JS y ejecutadas con Jest `transform: {}`, dieron **2 suites, 24 tests PASS**. La suite de entrega usa `mockFetch`; no contacta Mailpit ni Brevo.
- Render directo de C-001 `PAGADO` y C-002 `DESPACHADO` con IDs sintéticos únicos `QA-PR537-C001-20261207` y `QA-PR537-C002-20261207`: **12 aserciones PASS** para marca textual, ausencia de imágenes, tabla fija, CTA, texto plano, escape del nombre largo, estado y omisión de fecha estimada. No se usó un pedido previo ni se generó un correo.
- Inspeccioné las capturas locales ya incluidas `email-320.png`, `email-390.png` y `email-600.png`. Son previsualizaciones sintéticas de C-001, no capturas nuevas ni de un cliente de correo. Muestran CTA y marca textual; el nombre largo se ajusta a varias líneas. No hay captura actualizada de C-002.

Los binarios de TypeScript y Jest se tomaron del `node_modules` del checkout principal del Backend; el worktree de la PR no tiene `node_modules`.

Comando adicional para C-001/C-002 y ambas specs:

```bash
node --experimental-strip-types --input-type=module - <<'NODE'
import assert from 'node:assert/strict';
import { renderTransactionalEmail } from './src/notifications/email-template.ts';
const origin = 'https://marketplace.example.invalid';
const config = { marketplaceOrigin: origin, orderUrl: `${origin}/mis-pedidos`, trackingUrl: `${origin}/mis-pedidos`, supportUrl: `${origin}/ayuda` };
const c001 = renderTransactionalEmail({ type: 'ORDER_CONFIRMATION', orderId: 'QA-PR537-C001-20261207', state: 'PAGADO', occurredAt: '2026-12-07T14:00:00Z', totalCents: 37980, items: [{ name: 'PRODUCTO'.repeat(24) + ' <edición & ruta>', quantity: 1, lineTotalCents: 37980 }] }, config);
const c002 = renderTransactionalEmail({ type: 'SHIPMENT_UPDATE', orderId: 'QA-PR537-C002-20261207', state: 'DESPACHADO', occurredAt: '2026-12-07T14:05:00Z' }, config);
for (const [mail, cta] of [[c001, 'Ver mi pedido'], [c002, 'Ver seguimiento']]) {
  assert.match(mail.html, /Inka Athletics/);
  assert.doesNotMatch(mail.html, /<img\b/i);
  assert.match(mail.html, /aria-label="Resumen del pedido"[^>]*table-layout:fixed/);
  assert.ok(mail.text.includes(cta));
  assert.ok(mail.text.includes(`${origin}/mis-pedidos`));
}
assert.ok(c001.html.includes('PRODUCTO'.repeat(24)));
assert.ok(c001.html.includes('&lt;edición &amp; ruta&gt;'));
assert.ok(c001.html.includes('overflow-wrap:anywhere'));
assert.ok(c002.text.includes('Despachado'));
assert.ok(!c002.text.includes('Entrega estimada'));
assert.ok(c001.payloadVersion === 'v1' && c002.payloadVersion === 'v1');
console.log('C-001/C-002 synthetic renderer smoke: 12 assertions PASS; zero email sends');
NODE

/mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules/.bin/tsc \
  --outDir /tmp/f033-email-mailtests-20261207 --rootDir . \
  --baseUrl /mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules \
  --strict --target ES2022 --module commonjs --lib ES2022,DOM --types jest,node \
  --typeRoots /mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules/@types \
  --skipLibCheck src/notifications/email-template.spec.ts src/notifications/commercial-mail-delivery.spec.ts

NODE_PATH=/mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules \
  node /mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules/jest/bin/jest.js \
  --config='{"rootDir":"/tmp/f033-email-mailtests-20261207","transform":{},"testEnvironment":"node"}' \
  --runInBand --runTestsByPath \
  /tmp/f033-email-mailtests-20261207/src/notifications/email-template.spec.js \
  /tmp/f033-email-mailtests-20261207/src/notifications/commercial-mail-delivery.spec.js
```

Comandos del retest:

```bash
NODE_PATH=/mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules \
  node /mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules/jest/bin/jest.js \
  --runInBand --no-cache --runTestsByPath src/notifications/email-template.spec.ts

/mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules/.bin/tsc \
  --noEmit --strict --target ES2022 --module commonjs --lib ES2022,DOM \
  --types jest \
  --typeRoots /mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules/@types \
  --skipLibCheck src/notifications/email-template.ts src/notifications/email-template.spec.ts

mkdir -p /tmp/f033-email-test-82-20261207
/mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules/.bin/tsc \
  --outDir /tmp/f033-email-test-82-20261207 --rootDir src/notifications \
  --strict --target ES2022 --module commonjs --lib ES2022,DOM --types jest \
  --typeRoots /mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules/@types \
  --skipLibCheck src/notifications/email-template.ts src/notifications/email-template.spec.ts

NODE_PATH=/mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules \
  node /mnt/disco-1tb/Escritorio/Lecturas/Ciclo_8/TallerWeb/Proyecto/G1-Marketplace-Backend/node_modules/jest/bin/jest.js \
  --config='{"rootDir":"/tmp/f033-email-test-82-20261207","transform":{},"testEnvironment":"node"}' \
  --runInBand --runTestsByPath /tmp/f033-email-test-82-20261207/email-template.spec.js

node --experimental-strip-types --input-type=module - <<'NODE'
import assert from 'node:assert/strict';
import { renderTransactionalEmail } from './src/notifications/email-template.ts';
const config = { marketplaceOrigin: 'https://marketplace.example.invalid', orderUrl: 'https://marketplace.example.invalid/orders', trackingUrl: 'https://marketplace.example.invalid/orders', supportUrl: 'https://marketplace.example.invalid/support' };
const repeatedName = 'PRODUCTO'.repeat(24);
const msg = renderTransactionalEmail({ type: 'ORDER_CONFIRMATION', orderId: 'DEMO-EMAIL-001', state: 'PAGADO', occurredAt: '2026-11-22T18:15:00Z', totalCents: 37980, items: [{ name: `${repeatedName} <&>`, quantity: 1, lineTotalCents: 37980 }] }, config);
assert.match(msg.html, /Inka Athletics/);
assert.doesNotMatch(msg.html, /<img\b/i);
assert.match(msg.html, /table-layout:fixed/);
assert.match(msg.html, /overflow-wrap:anywhere/);
assert.ok(msg.html.includes(repeatedName));
assert.ok(msg.html.includes('&lt;&amp;&gt;'));
assert.ok(msg.text.includes('Ver mi pedido: https://marketplace.example.invalid/orders'));
console.log('renderer harness: 7 assertions PASS');
NODE
```

## Staging y estado del PR

- Render confirmó `g1-marketplace-backend-staging` en `main`, con auto-deploy al recibir commits y previews desactivados. El deployment live consultado es `dep-dcb38nojo6nc73d8of7g`, SHA `dff3886a317341601f8e7a38088b9edf68891dd3`. En ese SHA, el renderer todavía incluye `<img src="${escapeHtml(content.logoUrl)}">` y las celdas del resumen aún no tienen el ajuste agregado por la PR; GitHub devuelve el blob `b471e27f92e7176e77cf5f42c28cf05d23218bcb` para `email-template.ts`.
- El Render MCP disponible no ofrece una operación para cambiar la rama del servicio ni para crear una preview de PR; `get_service` confirmó `previews.generation=off` y `pullRequestPreviewsEnabled=no`. `trigger_deploy` sólo redeplegaría la rama configurada `main`. Crear un servicio nuevo requeriría configurar su runtime; el conector no permite copiar los valores secretos del servicio existente. No se cambió el servicio.
- El deployment live no contiene el HEAD de PR #537. No se desplegó código nuevo, no se cambiaron variables y no se envió C-001 al buzón QA.
- En el SHA `e220706`, los cinco workflows de GitHub terminaron en `success`: [Backend PR validation](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47836942271), [CI-CD](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47836942297), [Security Gates](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47836942506), [Performance Smoke](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47836942612) y [DAST](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47836942324). PR #537 está abierta para review de código, sin merge; FE #82 sigue abierta.

## Evidencia previa de C-001 y C-002

- El [ensayo de C-001 del 4 de diciembre](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7423348009) documenta un pedido sintético, pago simulado, un correo recibido y conteo `1 → 1` al reconsultar. Se ejecutó con el backend `5daff65`; [Sebastian validó ese flujo](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7424032336). Esta evidencia acredita el flujo C-001 de ese corte, no el HTML que agrega PR #537.
- El [QA de Mailpit](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/323#issuecomment-7122203279) usó fixtures estáticos e incluye 11 capturas de C-001/C-002 en móvil/escritorio, texto plano, preheader e imágenes bloqueadas. La evidencia declara explícitamente que no usó el flujo integrado ni prueba el despliegue.
- La [deduplicación real de C-002](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7204545580) se probó en el corte histórico `f17896d`. No valida la plantilla nueva ni el deployment live actual.

## Gate pendiente de #82

La prueba previa de C-001 valida la entrega y deduplicación del flujo con una versión anterior. El staging disponible apunta a `main` y conserva el HTML anterior; el Render MCP no permite desplegar la rama ni crear previews. Mailpit no está instalado y no hay Docker ni Podman; los intentos de conectar a loopback `1025`/`8025` terminaron en `EPERM`. El Playwright MCP se quedó colgado al listar pestañas y se terminó la llamada; Chrome local terminó con `setsockopt: Operation not permitted`. No se ejecutó `mail:demo`: fija el pedido histórico `PED-2026-90001` y admite transporte Brevo, por lo que no es seguro para esta prueba.

Para el DoD de FE #82 falta disponer de un entorno no productivo que ejecute el HEAD de PR #537 y revisar allí C-001 y C-002 recibidos —asunto, preheader, HTML, texto plano, CTA e imágenes bloqueadas— en móvil y escritorio, con capturas sanitizadas. Las pruebas y previews locales no acreditan el comportamiento de un cliente de correo. No se usó el buzón QA ni se generaron mensajes; no se hicieron cambios de Render. PR #537 puede revisarse como código, pero no debe fusionarse ni cerrarse FE #82 hasta completar la revisión del HTML actualizado en un cliente real.
