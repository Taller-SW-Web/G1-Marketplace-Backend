# F-033 · retest local de PR #537

Fecha: 2026-12-07 UTC. Retest local del código de PR #537 cuando su HEAD era `d9f0a6533c7895d262caf2b09c5d676ff0889ffa`, con el cambio de renderer `d85f1f588f0773294092299c7263b54bb093f8e7`. Usa datos sintéticos; no envía correo ni hace solicitudes externas.

## Pruebas locales

- `git show --check d85f1f588f0773294092299c7263b54bb093f8e7`: **exit 0**.
- `git diff --check origin/develop...HEAD`: **exit 0**.
- TypeScript focal de `email-template.ts` y su spec: **exit 0**.
- Jest focal directo con la configuración del repositorio: **no ejecutó pruebas**; exit 1, `Test Suites: 0`, `Tests: 0`. `@swc/core` falló al cargar su binding nativo antes de inicializar la suite.
- Compilé esos dos archivos a JavaScript en `/tmp` con TypeScript y ejecuté el mismo spec con Jest `transform: {}`: **1 suite, 7 tests PASS**. Esto ejecuta las aserciones compiladas, sin validar SWC ni CI.
- Harness directo de `renderTransactionalEmail` con Node 22.23.1: **7 aserciones PASS** para marca, ausencia de `<img>`, tabla fija, ajuste de palabras largas, escape HTML y CTA en texto. Esto no es un cliente de correo ni un mensaje recibido.

Los binarios de TypeScript y Jest se tomaron del `node_modules` del checkout principal del Backend; el worktree de la PR no tiene `node_modules`.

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
- El deployment live no contiene el HEAD de PR #537. No se desplegó código nuevo, no se cambiaron variables y no se envió C-001 al buzón QA.
- GitHub Actions para el SHA `d9f0a65` completó en `success`: [Backend PR validation](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47769218093), [CI-CD](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47769217973), [Security Gates](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47769217874), [Performance Smoke](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47769217936) y [DAST](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/47769218140). La PR sigue abierta y en borrador.

## Evidencia previa de C-001 y C-002

- El [ensayo de C-001 del 4 de diciembre](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7423348009) documenta un pedido sintético, pago simulado, un correo recibido y conteo `1 → 1` al reconsultar. Se ejecutó con el backend `5daff65`; [Sebastian validó ese flujo](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7424032336). Esta evidencia acredita el flujo C-001 de ese corte, no el HTML que agrega PR #537.
- El [QA de Mailpit](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/323#issuecomment-7122203279) usó fixtures estáticos e incluye 11 capturas de C-001/C-002 en móvil/escritorio, texto plano, preheader e imágenes bloqueadas. La evidencia declara explícitamente que no usó el flujo integrado ni prueba el despliegue.
- La [deduplicación real de C-002](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/162#issuecomment-7204545580) se probó en el corte histórico `f17896d`. No valida la plantilla nueva ni el deployment live actual.

## Gate pendiente de #82

La prueba previa de C-001 valida la entrega y deduplicación del flujo con una versión anterior. Para verificar este diff falta disponer de un entorno no productivo que ejecute el HEAD de PR #537 y revisar allí el C-001 recibido —asunto, preheader, HTML, texto plano, CTA e imágenes bloqueadas— en móvil y escritorio, con capturas sanitizadas. El renderer compartido también sirve C-002; su visualización con este diff requiere verificación con ese estado. El staging disponible apunta a `main` y conserva el HTML anterior; no se cambió su configuración ni se desplegó desde esta tarea. El preview local no acredita el comportamiento de un cliente de correo. Mantener PR #537 como borrador hasta completar la revisión del HTML actualizado en un cliente real.
