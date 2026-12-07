# C-001: comprobación local de seguridad del renderer — 7 de diciembre de 2026

Alcance: comprobación offline del renderer del commit `82f6107649b2a6e47638c85d9391760f5ff9cd07` en la rama local `fix/f033-email-mobile-logo-20261207`. Se usaron datos sintéticos. No se consultó ningún proveedor, no se envió correo y no se modificó staging.

## Ejecución y resultado

- Compilación focal de `src/notifications/email-template.ts` con TypeScript, destino ES2022/CommonJS, `strict` y `skipLibCheck`: exit `0`.
- Harness Node sobre el JS compilado: **7 comprobaciones, PASS**.

| Caso | Resultado |
|---|---|
| Escapa `<script>` en el nombre del producto y no lo emite como markup | PASS |
| Rechaza un `orderUrl` de otro origen | PASS |
| Rechaza un `orderUrl` del mismo origen con query de token | PASS |
| Rechaza CRLF en `orderId`, antes de interpolarlo al asunto | PASS |
| HTML renderizado sin `<img>` remoto | PASS |
| Marca textual `Inka Athletics` visible | PASS |

La salida del harness fue `PASS`, con siete aserciones. El fixture usó el identificador sintético `PED-DEMO-001` y un nombre de producto con markup controlado.

## Límites de esta evidencia

- Jest no llegó a ejecutar la suite focal: 0/1 suites, 0 tests, error de carga del binding nativo de `@swc/core`.
- `prisma generate` terminó con exit `0`, pero no produjo un cliente Prisma utilizable. El typecheck global falla por tipos/modelos de Prisma y módulos ausentes; no se atribuye al renderer.
- El GET de staging a `/internal/v1/notifications/render` devolvió `404`. No se ejecutaron casos contra un proveedor real, fallos inyectados ni timeout en staging.
- Esta evidencia local no sustituye Jest, DAST ni la integración/deployment del flujo de correo.
