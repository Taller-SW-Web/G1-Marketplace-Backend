# Contrato completo para el APIM existente

## Artefactos y destino

- OpenAPI importable: [`marketplace-bff-v1.openapi.yaml`](./marketplace-bff-v1.openapi.yaml)
- Policy candidata de routing y seguridad: [`marketplace-bff-v1.policy.xml`](./marketplace-bff-v1.policy.xml)
- API destino confirmada: `marketplace-api`, sufijo `v1`
- Gateway: `https://apim-g1-marketplace-20.azure-api.net/v1`
- Backend origin: `https://g1-marketplace-backend.onrender.com`

El contrato OpenAPI 3.0.3 contiene **71 operaciones en 65 paths**: 45 operaciones de negocio, 18 aliases de carrito obsoletos y 8 rutas operativas. Los paths OpenAPI son relativos al sufijo APIM `v1`: por ejemplo, el path `/catalog/products` queda publicado en `/v1/catalog/products`. Así se evita importar paths `/v1/...` dentro de un API cuyo sufijo ya es `/v1`.

Las cinco especificaciones en `docs/contratos/` son la fuente de los contratos de negocio. Las rutas nuevas de recompra y las operativas se describen a partir de sus controladores. El generador conserva la seguridad por operación y adapta las formas de nulabilidad OpenAPI 3.1 a OpenAPI 3.0.3.

## Routing del backend

El `servers[0].url` declara el origen backend confirmado que debe quedar configurado como `serviceUrl` al importar. APIM debe aplicar la policy candidata en el scope del API para convertir los paths públicos en las rutas NestJS:

| Path en OpenAPI | URL pública con sufijo `v1` | Ruta backend |
| --- | --- | --- |
| `/catalog/products` | `/v1/catalog/products` | `/api/v1/catalog/products` |
| `/orders/{orderId}/lines` | `/v1/orders/{orderId}/lines` | `/api/v1/orders/{orderId}/lines` |
| `/cart/current` | `/v1/cart/current` | `/api/cart/current` |
| `/health` | `/v1/health` | `/health` |
| `/docs/specs` | `/v1/docs/specs` | `/docs/specs` |
| `/metrics` | `/v1/metrics` | `/metrics` |
| `/` | `/v1/` | `/` |

La policy copia los query parameters. Los 18 aliases de carrito siguen marcados `deprecated: true`; los paths `/cart/...` se reescriben al prefijo heredado `/api/cart/...`, mientras `/carts/...` conserva `/api/v1/carts/...`. `x-backend-path` documenta las excepciones; la policy no depende de que APIM interprete esa extensión.

## Seguridad incluida en el candidato

- `validate-jwt` se aplica solo a las **26 operaciones cuya seguridad OpenAPI exige Bearer en todas las alternativas** y exige el claim `tipo=acceso`, igual que `AuthGuard`. Los paths públicos, los flujos con cookies, las operaciones de carrito que permiten acceso anónimo, el webhook y las métricas no se bloquean por un JWT genérico.
- La consulta de líneas deja pasar la cookie original al BFF para que valide la sesión y obtenga el token. El BFF también admite un Bearer explícito.
- El BFF continúa siendo responsable de validar cookies, el token del webhook y las credenciales de cada servicio.
- `GET /metrics` conserva `x-internal: true` y el esquema `X-Metrics-Token`. La policy candidata devuelve `401` antes de enrutar si el token no coincide con el Named Value secreto `metrics-api-key`; ese Named Value debe contener exactamente el mismo secreto que el `METRICS_API_KEY` del backend. No se incluye ningún valor secreto.
- Se conserva la configuración documentada de CORS, correlación, límite de 60 llamadas por minuto y caché limitada a `GET /v1/health` y `GET /v1/docs/specs`. La suscripción APIM debe seguir requerida con el header `api-key`.

## Importación y límites de validación

Al autorizar una importación, actualizar el API existente `marketplace-api` con sufijo `v1`; no crear otro API con un sufijo adicional. Confirmar que el `serviceUrl` queda en el origin indicado, que se conserva el requisito de suscripción y que el Named Value de métricas está configurado. Aplicar y validar la policy por separado en QA antes de promoverla.

La policy en `azure-apim/policies/api-policy.xml` no se modifica. El XML de `marketplace-bff-v1.policy.xml` es un candidato offline para revisión y aplicación explícita; todavía no se ha validado contra el runtime ni contra la policy efectiva de Azure. Su `<base />` ejecuta primero las policies heredadas; por eso sus rewrites usan `context.Request.OriginalUrl.Path` para conservar el path público aunque una policy previa lo haya reescrito. Esto **no** puede deshacer un rechazo JWT heredado que ya haya ocurrido. Antes de aplicarlo, confirmar el scope efectivo y reemplazar o reconciliar cualquier rewrite/JWT genérico que lo preceda; no apilarlo a ciegas sobre la política actual. No se ha importado ni desplegado nada.

En QA, verificar la caché externa con lecturas repetidas de `/v1/health` y `/v1/docs/specs`; probar `/v1/cart/current` y `/v1/carts/current`, y confirmar que `GET /v1/catalog/products?page=0&pageSize=10` llega al backend con ambos query params intactos. Para `/v1/metrics`, probar token ausente e inválido (401) y token válido (APIM permite llegar al BFF, que vuelve a validar el secreto). Estos checks de runtime siguen pendientes; los checks offline solo inspeccionan la policy candidata. Por eso el artefacto no certifica que el APIM activo esté listo para tráfico.

No usar [`marketplace-bff-v1.subset.openapi.yaml`](./marketplace-bff-v1.subset.openapi.yaml) ni [`v1-backend-rewrite.policy.xml`](./v1-backend-rewrite.policy.xml) para esta importación completa: son candidatos históricos para un subset de 41 operaciones y sus paths incluyen `/v1`, por lo que no corresponden al API con sufijo `v1`.

### Retest de líneas de pedido en APIM QA

Tras aplicar el contrato y la policy, comprobar que ninguna policy heredada exige Bearer en esta operación. Usar el mismo pedido sintético propio y la misma suscripción APIM en las dos solicitudes a `GET /v1/orders/{orderId}/lines`:

1. Enviar solo la cookie de sesión válida del titular (`g1_session` o `__Host-g1_session`, según el entorno), sin `Authorization`. Esperar 200 con las líneas en `data` y `Cache-Control: no-store`.
2. Repetir sin cookie ni `Authorization`. Esperar 401 del BFF.

Registrar el estado HTTP, la hora y el identificador de correlación de cada solicitud. El 401 debe poder correlacionarse con el backend para distinguirlo de un rechazo de APIM. Omitir cookies, tokens y la clave de suscripción de la evidencia.

## Generación y validación offline

```bash
npm run build:apim:v1
npm run check:apim:v1
npm run check:apim:v1:openapi
npm run check:apim:v1:routing
npm run check:apim:v1:rewrite
```

`check:apim:v1` valida las 71 operaciones, los 65 paths, aliases, seguridad declarada y referencias locales. `check:apim:v1:openapi` valida el documento contra el esquema OpenAPI. `check:apim:v1:routing` verifica cobertura del rewrite candidato para las 71 operaciones, query preservation, cache allowlist y token `tipo=acceso` frente a `AuthGuard`; también comprueba los resultados esperados para token de métricas ausente, inválido y válido. No ejecuta el runtime de APIM ni su caché externa. `check:apim:v1:rewrite` conserva únicamente la comprobación del candidato histórico de 41 operaciones.
