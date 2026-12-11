# A03 — Inyección y validación de entradas (búsqueda, filtros y cupón)

- **Fecha y hora:** 2026-12-01 00:57 (America/Lima, UTC-5); actualizado el 2026-12-07 al publicar las pruebas en `develop`.
- **Responsable:** Sebastián Malca
- **Categoría OWASP:** A03:2021 — Injection
- **Funciones:** F-007 búsqueda, F-009 filtros/orden y F-024 cupón
- **Etiqueta:** **MOCK / LAB LOCAL**. No se llamó a G6, no se creó ningún pedido, no se reservó stock y no se consumió ningún cupón.
- **Alcance:** entradas de búsqueda, filtros, orden, paginación y código de cupón. No incluye DAST contra staging ni una prueba REAL de G6.

## 1. Controles implementados

| Capa | Control | Archivo |
|---|---|---|
| Frontend | Lista blanca de parámetros (`q`, `page`, `pageSize`, `sort`, `categoryIds`, `brandIds`, `minPrice`, `maxPrice`), rechazo de duplicados, enum de orden, límites de página/precio y regex de categoría/marca. Una URL inválida no dispara la consulta de productos. | `src/features/catalog/criteria.ts`, `src/features/catalog/Catalog.tsx` |
| Frontend | La búsqueda se normaliza (trim, espacios colapsados, 2–120 caracteres) y se envía como un único `q` codificado con `URLSearchParams`; el texto se renderiza como texto, sin HTML. | `src/features/catalog/SearchBox.tsx`, `src/features/catalog/Catalog.tsx` |
| BFF | Revalidación independiente: solo claves permitidas, sin duplicados, `q` de 2–120 caracteres, categoría/marca `^[\p{L}\p{N}_-]{1,120}$`, precios y páginas numéricos, `sort` limitado a `NAME_ASC`/`NAME_DESC`. La consulta a G6 se construye con `URLSearchParams`, sin concatenar SQL ni filtros. | `src/catalog/query.ts`, `src/catalog/provider.ts` |
| BFF | Cupón: `couponCode` opcional con `MaxLength(30)` en el DTO y formato `^[A-Za-z0-9_-]{3,30}$` antes de llamar a G6; un formato inválido responde `400 INVALID_COUPON_FORMAT` y conserva la cotización. | `src/checkout/dto/quote.dto.ts`, `src/checkout/coupon-code.ts`, `src/checkout/checkout.service.ts` |
| Frontend | Preflight del cupón con el mismo formato: un código inválido no se envía al BFF y se muestra el mensaje público; la cotización actual se conserva. **No integrado en `develop`**: el cambio existe en la rama `feat/avances-frontend-2026-11-30`, sin PR. | `src/features/checkout/api.ts` (rama) |

## 2. Pruebas con cargas maliciosas

### Backend (Jest)

Comando:

```powershell
npm run test:unit -- --runTestsByPath src/catalog/query.security.spec.ts src/checkout/coupon-code.spec.ts
```

Resultado:

- `src/catalog/query.security.spec.ts`: **5/5 aprobadas**.
- `src/checkout/coupon-code.spec.ts`: **2/2 aprobadas**.

Cargas cubiertas:

- SQL: `' OR 1=1--`, `1 OR 1=1`, `1;DROP`, `PRICE_ASC' OR '1'='1`.
- XSS: `<img src=x onerror=alert(1)>`, `<script>alert(1)</script>`.
- Categoría/marca: comas, longitud >120 y caracteres fuera del contrato.
- Parámetros desconocidos y duplicados.
- Límites de `q` (1 y 121 caracteres), página negativa, precios inyectados.
- Cupón: longitud <3 y >30, espacios, `;`, SQL, XSS y emoji.
- Caso positivo: un `q` con texto SQL/XSS se conserva como texto literal y no se interpreta como filtro; el cupón `ENTRENA5` sí se acepta.

### Frontend (Vitest)

Comando, ejecutado en el checkout de la rama `feat/avances-frontend-2026-11-30`:

```powershell
npm run test:components -- tests/components/security-a03-input-validation.test.ts
```

Resultado: **22/22 aprobadas**. Comprueba que:

- `criteriaError` rechaza SQL/XSS en categoría, marca, orden, página y parámetros desconocidos/duplicados.
- `catalogHref` codifica el texto y no emite etiquetas HTML.
- `recoverCatalogHref` descarta criterios inválidos y conserva la búsqueda válida.
- `isValidCouponCode` acepta los códigos del contrato y rechaza SQL/XSS/espacios/longitudes fuera de rango.
- `checkoutApi.applyBenefit` responde `400 INVALID_COUPON_FORMAT` y **no llama a `fetch`** ante un cupón inválido; con `ENTRENA5` sí envía el cuerpo esperado.

Esa prueba y el preflight del cupón **no están integrados en `develop`**: dependen del cambio de `api.ts` que sigue en la rama citada. La evidencia de Frontend se publica aparte como registro histórico, no como cobertura del código desplegado.

## 3. SAST (Semgrep)

Escaneo local con las mismas familias de reglas del pipeline:

```powershell
# Frontend
semgrep scan src/features/catalog/criteria.ts src/features/catalog/Catalog.tsx src/features/catalog/SearchBox.tsx src/features/checkout/api.ts `
  --config .security/semgrep.yml --config p/typescript --severity ERROR --error --metrics=off

# Backend
semgrep scan src/catalog/query.ts src/checkout/coupon-code.ts src/checkout/checkout.service.ts `
  --config p/typescript --config p/nodejs --config p/security-audit --severity ERROR --error --metrics=off
```

Resultado: **0 hallazgos bloqueantes** en ambos escaneos (28 reglas/4 archivos en Frontend; 27 reglas/3 archivos en Backend).

CI del repositorio: [Security Gates run 46565377375](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/46565377375), `develop` en `e36b0cb978b1f0fa4fc943d03d86960a42e843b1`, **success** (Semgrep, Gitleaks y SCA). Ese run es anterior a este PR; la validación del corte publicado corresponde al CI del PR.

## 4. DAST (OWASP ZAP)

CI del repositorio: [DAST ZAP Baseline run 46565377245](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/actions/runs/46565377245), `develop` en `e36b0cb978b1f0fa4fc943d03d86960a42e843b1`, **success**.

- Objetivo: instancia efímera propia `http://127.0.0.1:10000` (nunca producción).
- Baseline: **High 0 · Medium 3 · Low 3 · Informational 1**.
- Los 3 medios son de cabeceras/recursos de `/docs` (CSP, anti-clickjacking y SRI de Swagger UI) y corresponden a **A05**, no a inyección.
- Los escaneos API de los contratos (`auth`, `checkout`, `catálogo`, `product-detail`, `h3`) no reportaron alertas de inyección: solo Low/Informational.
- Artefactos: `backend-owasp-zap-dast-report` del run (HTML, JSON, Markdown y reportes API).

**Lectura honesta:** el baseline tiene 3 medios de cabeceras; no se declara «ZAP sin hallazgos». Para A03 lo relevante es que no hay alertas de inyección y que los controles anteriores se probaron con cargas SQL/XSS.

## 5. Cambios de este avance

- `src/catalog/query.security.spec.ts` (nuevo): pruebas de regresión A03 sobre `parseQuery`, ya integrado en `develop`.
- `src/checkout/coupon-code.ts` (nuevo): helper puro con el formato público del cupón.
- `src/checkout/coupon-code.spec.ts` (nuevo): casos positivos y negativos del formato.
- `src/checkout/checkout.service.ts`: usa `isValidCouponCode` en lugar del regex inline; el comportamiento no cambia.
- Frontend: `src/features/checkout/api.ts` (preflight) y `tests/components/security-a03-input-validation.test.ts` siguen en la rama `feat/avances-frontend-2026-11-30`, fuera de este cambio.

Los dos archivos de prueba se publicaron originalmente con el runner `node:test`; se convirtieron a Jest para que `npm run test:unit` los ejecute en CI, porque `jest.config.js` toma todo `*.spec.ts` bajo `src/`.

## 6. Límites

- La suite completa del Backend no se ejecutó en el checkout donde se redactó este documento (dependencias incompatibles y `@swc/core` sin binario nativo). El resultado que acredita esta evidencia es el CI del PR; si falla, esta página debe corregirse.
- Los runs de Semgrep y ZAP citados son los últimos de `develop` (`e36b0cb`) y **no incluyen** estos cambios; el PR los reejecuta.
- El DAST se ejecutó contra una instancia efímera local, no contra staging; no sustituye una prueba REAL de G6.
- El preflight del cupón en el navegador no está integrado; la cobertura descrita en la sección 2 corresponde a la rama, no a `develop`.
- F-015 y F-024 mantienen su etiqueta MOCK en este documento; la verificación REAL de F-024 se registra en `docs/evidencias/H5/sebastian-malca/F024-promociones-real-2026-12-06.md`.
