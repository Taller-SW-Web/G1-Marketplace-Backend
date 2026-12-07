# Retest F-006–F-010 en Backend staging — 06/12/2026

## Corte y método

- Servicio: `g1-marketplace-backend-staging` (`srv-dc92ocgjo6nc73ba61q0`), Render Oregon.
- Rama configurada: `main`.
- Deployment live al completar el retest: `dep-dcb38nojo6nc73d8of7g`, commit `dff3886a317341601f8e7a38088b9edf68891dd3` (merge de develop #536).
- Operación: sólo GET al BFF de staging; el script no añadió credenciales ni ejecutó mutaciones; cache desactivada. No inspeccioné un jar de cookies del navegador. El BFF devolvió `X-Catalog-Source: REAL` y `X-Request-Id` en cada respuesta.
- Render registró los 17 `requestId` en `catalog_read`/`catalog_error` y `http_access` con el mismo status. Son IDs del BFF; el response no expuso correlation ID de G6/APIM.

El deployment anterior del mismo merge compiló, pero falló al arrancar con `G1_WEB_ORIGIN must be an exact origin`. Corregí sólo `G1_WEB_ORIGIN` en Render staging al origen documentado del alias QA (`https://g1-marketplace-frontend-git-qa-f233b3-andres-projects-3859b690.vercel.app`). El deployment `dep-dcb38nojo6nc73d8of7g` quedó `live`. No cambié producción ni valores de otras variables.

## Backend #49 — búsqueda F-007

| Caso | Resultado observado | Request ID |
| --- | --- | --- |
| Positiva, `q=G6 QA Marketplace Desempate`, `NAME_ASC`, page 0, tamaño 2 | 200 REAL; `ord-002`, `ord-001`; total 2 | `c08be719-cc5d-4e4c-8e1b-ea9426e40245` |
| Sin coincidencias, page 0, tamaño 2 | 200 REAL; `data=[]`, total 0 | `37ace83a-c665-459c-b155-d07af6da758f` |
| Mínimo válido, 2 caracteres (`xx`) | 200 REAL; sin coincidencias | `a7294b60-332f-468a-b7bf-c1ac8950c494` |
| Mínimo inválido, 1 carácter (`a`) | 400 `INVALID_SEARCH_QUERY` | `378998d8-8c4c-4064-9885-f95cbc812e35` |
| Máximo válido, 120 caracteres | 200 REAL; sin coincidencias | `6e1d6784-1197-4253-8e71-a1f78b3cbea9` |
| Excede el máximo, 121 caracteres | 400 `INVALID_SEARCH_QUERY` | `437f8883-dedb-4ba3-9cf5-8daf8b37a19d` |

## Backend #53 — filtros de precio F-008

| Rango | Resultado | Request ID |
| --- | --- | --- |
| S/ 0–100 | 200 REAL; `ord-002`, `ord-001`; total 2 | `7c5e330d-e59b-4074-b6d1-9eb24a877495` |
| S/ 0–60 | 200 REAL; `ord-002`, `ord-001`; total 2 | `691e46e8-bb7b-4cd1-8c52-d2a308232648` |
| S/ 0–45 | 200 REAL; sólo `ord-001`; total 1 | `a69fe839-ede8-4f2f-807b-f9816f49b81f` |
| S/ 40–50 | 200 REAL; sólo `ord-002`; total 1 | `0f320432-3a03-4cd4-bc56-aeddd40a9df1` |

## Backend #57 — orden y continuidad F-009

Las cuatro consultas devolvieron 200 REAL, `totalElements=2`, `totalPages=2`, y conservaron el orden `ord-002 → ord-001` entre páginas para estos dos productos homónimos.

| Orden | Página 0 | Página 1 |
| --- | --- | --- |
| `NAME_ASC` | `ord-002` · `8001d9a0-ce34-46fa-92d3-355444563b58` | `ord-001` · `8f168d59-b520-47d2-8ffe-71128a0b20f1` |
| `NAME_DESC` | `ord-002` · `62b74984-0579-420e-b8db-b7945fd6d41a` | `ord-001` · `06a7b563-e4cb-4b06-be0f-57f708e3d0e4` |

## Backend #61 — paginación F-010

Sin `sort` explícito y tamaño 1, las páginas 0 y 1 devolvieron IDs distintos (`ord-002`, `ord-001`), HTTP 200 REAL, `totalElements=2` y `totalPages=2`. `page=2` devolvió HTTP 200 REAL con `data=[]` y conservó los totales.

| Página | Resultado | Request ID |
| ---: | --- | --- |
| 0 | `ord-002` · 200 REAL · 2 resultados / 2 páginas | `ab950f3e-3f14-41f7-9e1f-2bd733ddfd9b` |
| 1 | `ord-001` · 200 REAL · 2 resultados / 2 páginas | `1e6c7c3d-9edf-4211-8eef-7340e6e6d6ae` |
| 2 | `data=[]` · 200 REAL · 2 resultados / 2 páginas | `21258206-821a-4d5a-9e20-e4f77d188c22` |

## Límites y estado de revisión

- Este retest confirma respuestas positivas, vacías, límites de entrada, rangos, desempate/páginas y página fuera de rango en el BFF del corte actual. No representa una garantía global del orden ni de disponibilidad continua.
- No se inyectó un 503 ni timeout de proveedor: no hay un fault injector controlado habilitado en este staging. Los episodios previos no fueron controlados y no se cuentan como pase. Para acreditar estos gates hace falta acordar una simulación con G6/OPS; no alteré `PRODUCTOS_BASE_URL`, credenciales ni el APIM compartido.
- No hay correlation ID de G6 en las respuestas, por lo que queda pendiente la traza de extremo a extremo y la revisión de esa limitación.
- La verificación UI en el Preview Vercel no se hizo en esta corrida. El acceso de esta conexión al team de Vercel requiere aprobación del usuario; ya se compartió el enlace de consentimiento de un solo uso.
- Por esos gates, #49, #53, #57 y #61 siguen incompletas para cierre. La evidencia de resultados positivos/funcionales del corte actual queda preparada para revisión independiente.

## Retest del Preview QA Vercel — 07/12/2026

Esta sección actualiza el estado del párrafo anterior que decía que la UI no se había verificado: el Preview QA sí se abrió y se recorrió el 07/12. La rama de Preview observada fue `qa/c001-staging`, deployment `dpl_9Egyb5uDEeEW2v1Kor2KjcVz6KrZ`, commit `46ae7bcfc3e63b40e71e30d171027abf30c30f0f`, URL [QA Preview](https://g1-marketplace-frontend-7a0kver4e-andres-projects-3859b690.vercel.app/).

- Home devolvió HTTP 200 con `X-Catalog-Source: REAL`, 11 categorías y 1 destacado en la API; request ID `9005c76f-7725-4f32-a583-a118f3eecaa5`. El hero y el CTA se muestran; al activar «Ver todo el catálogo» se abrió `/catalogo` con 50 productos.
- La UI Home mostró 10 tarjetas de categoría; la respuesta REAL de `/api/catalog/home` incluye 11 categorías, una de QA que el Home omite. Cinco tarjetas quedaron con marcador sin imagen: Calzado, Calzado Black Friday, Equipamiento y Accesorios, Ropa y Zapatillas en Tendencia. El Home activo arma el mosaico con imágenes de productos de la primera página del catálogo: esos cinco grupos no tenían un producto de muestra en dicha página. El contrato de categoría trae ID y nombre, no URL de imagen. El worktree `origin/develop` ya contiene ilustraciones semánticas aprobadas por nombre, pero `HomeLanding` no las usa como fallback. Se está preparando una corrección local para usar esos assets únicamente cuando falte la imagen REAL del producto.
- La corrección local para #144 ya quedó en la rama aislada `codex/f144-home-fallback-20261207`, commit `c5a75e3d4e48034aa35ad44fa7f1c1f9d17ba3c9`: conserva la imagen REAL del producto y usa las ilustraciones semánticas existentes sólo si falta; nombres desconocidos mantienen el marcador neutro. TypeScript, ESLint focal, harness estático y Vitest focal pasaron; Vitest ejecutó 7/7. No se subió ni desplegó; queda comprobar el cambio en el Preview QA integrado antes de aceptar #144.
- En móvil, el menú se abrió y mostró el acceso a cuenta y los enlaces de categorías. Capturas: [Home desktop](../2026-12-07/qa-home-desktop.png), [Home móvil](../2026-12-07/qa-home-mobile.png), [menú móvil](../2026-12-07/qa-menu-mobile.png).
- El filtro combinado categoría Balones + S/ 40–50 devolvió 1 producto en REAL (request ID `882cea57-abc6-4cab-b030-5bb8f6ed6f56`); [captura móvil](../2026-12-07/qa-filter-range-mobile.png). `NAME_ASC`/`NAME_DESC` devolvieron 200 REAL, y cambiar el orden desde página 2 restableció la consulta a página 1. Buscar `G6 QA Marketplace Desempate` devolvió 2 productos; la búsqueda sin coincidencias devolvió 0 (ambas 200 REAL).
- El paginador avanzó con mouse y teclado en el Preview QA. Con foco en el botón nativo «Siguiente →», Enter llevó a `/catalogo?page=1` (Página 2 de 3, request REAL `ee55e0de-2293-4ff4-a856-d6159244f1f1`) y Espacio llevó a `/catalogo?page=2` (Página 3 de 3, request REAL `dd097392-f9cd-4721-8c5b-d4c1622635b1`). Captura móvil de la página 3: [paginación teclado](../2026-12-07/qa-pagination-mobile-page3.png). La verificación anterior del 06/12 no había enfocado el botón «Siguiente»; queda sustituida por este resultado positivo.
- En el detalle se seleccionó Color Negro + Tallas S, M y L para el mismo producto. Los tres precios devolvieron HTTP 200 `REAL`, S/ 59.00 PEN (`priceVersion=1`); disponibilidad devolvió `AVAILABLE` para S/M y `STOCK_LOW` para L. Request IDs de precio/disponibilidad: S `4264d92c-0e30-4430-a03a-2261b314e346` / `2a3c10a8-d230-4134-9c29-e4e656116107`; M `896463cf-825b-4e06-8d8e-9ee3f82a7d57` / `eda1493e-f7c0-41fd-863e-49d46315b8f0`; L `4cef509b-bd4b-48f4-acec-ba0b4ac2f4da` / `c7823045-9255-4893-97ce-cfa5b9c099bd`. Capturas: [sin variante](../2026-12-07/qa-product-price-unavailable-mobile.png), [precio/disponibilidad S móvil](../2026-12-07/qa-product-price-stock-real-mobile.png), [S escritorio](../2026-12-07/qa-product-price-stock-desktop.png) y [stock bajo L](../2026-12-07/qa-product-stock-low-desktop.png). La ficha también recibe en su descripción desde G6 la frase «Disponibilidad y precios simulados para el catálogo académico», que contradice las respuestas `REAL`. Falta G6/OPS homologar el origen del dato y corregir esa descripción; no se presume que estos positivos resuelvan errores/timeout ni traza upstream.

Los casos REAL positivos, vacíos y de interacción anteriores mejoran la evidencia de #28, #30, #32, #34, #36 y del positivo de #145, pero no liberan los gates controlados de error/timeout de #45, #49, #53, #57 y #61. Siguen faltando una inyección autorizada con G6/OPS y correlation ID de extremo a extremo. El fallback de imágenes mantiene pendiente #144; la contradicción de la descripción y la homologación/traza upstream mantienen #145 abierta para cierre.
