# Contrato OpenAPI completo para APIM

## Artefacto y alcance

El archivo [`marketplace-bff-v1.openapi.yaml`](./marketplace-bff-v1.openapi.yaml) consolida **68 operaciones en 63 paths** con OpenAPI 3.0.3:

- 42 operaciones de negocio bajo `/api/v1`.
- 18 aliases de carrito, marcados `deprecated: true`.
- 8 rutas operativas: raíz, health/readiness/liveness, documentación y métricas.

Las cinco especificaciones en `docs/contratos/` son la fuente de los contratos de negocio. Las rutas nuevas de recompra y las operativas se describen a partir de sus controladores. La especificación conserva la seguridad por operación de las fuentes. El generador adapta las formas de nulabilidad OpenAPI 3.1 del contrato de catálogo a `nullable: true` en 3.0.3 y falla ante formas que no pueda representar. `GET /v1/metrics` declara el header `X-Metrics-Token` y `x-internal: true`; el secreto no está incluido.

## Mapeo de rutas

- La mayoría de las operaciones públicas `/v1/...` corresponden a `/api/v1/...` en el backend.
- Las rutas públicas de health y documentación se mapean a las rutas raíz del backend (`/`, `/health`, `/ready`, `/live` y `/docs/...`).
- Los aliases públicos `/v1/cart/...` corresponden al prefijo heredado `/api/cart/...`.
- Los aliases `/v1/carts/...` sin el segmento `current` corresponden a `/api/v1/carts/...`.

Las operaciones especiales incluyen `x-backend-path` como **metadato informativo**. Azure APIM no aplica el routing a partir de esa extensión. El contrato no incorpora el host del backend, y no se han configurado políticas ni realizado una importación.

**No aplicar a este artefacto** [`v1-backend-rewrite.policy.xml`](./v1-backend-rewrite.policy.xml): esa política genérica se preparó para el antiguo subset de 41 operaciones y enviaría rutas raíz y aliases heredados al path equivocado. `/metrics` también requiere una restricción efectiva de acceso en APIM; `x-internal` y el esquema OpenAPI no la implementan.

Antes de importar, revisar el path/sufijo configurado para la API para evitar duplicar `/v1`, preparar routing explícito para `x-backend-path`, y restringir métricas. El artefacto no demuestra que ninguna de estas configuraciones exista en Azure.

## Generación y validación offline

```bash
npm run build:apim:v1
npm run check:apim:v1
npm run check:apim:v1:rewrite
```

`check:apim:v1` valida las 68 operaciones, los 63 paths, los aliases obsoletos, el endpoint interno de métricas, la seguridad por operación y las referencias locales. `check:apim:v1:rewrite` conserva una verificación histórica del candidato subset de 41 operaciones; no valida ni habilita el routing del contrato completo.

Esta PR solo prepara y verifica el contrato local. No importa ni despliega cambios en Azure, no modifica `azure-apim/**` y no cambia la revisión activa.
