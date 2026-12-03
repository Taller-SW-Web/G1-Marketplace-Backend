# Transición de CI/CD de Backend

Inventario y primera etapa de [Backend #384](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/384). Se consultaron la protección clásica de `main` y los rulesets efectivos de `develop`. Ambas ramas exigían los mismos siete contextos.

| Contexto obligatorio vigente | Origen | Cobertura candidata |
|---|---|---|
| `backend (22)` y `backend (24)` | `backend-ci.yml` | Tests y Calidad en ambas versiones de Node. |
| `Build, Compile y Test` | `cicd.yml` | Compilación en Calidad, pruebas en Tests, PostgreSQL en Base de datos y los tres análisis en Seguridad. |
| `Quality Gate (Cobertura Jest)` | `security-gates.yml` | Tests ejecuta `test:cov` y archiva el reporte. |
| `SAST (Semgrep + SARIF)` | `security-gates.yml` | Seguridad ejecuta Semgrep y conserva el SARIF. |
| `Secret Scan (Gitleaks código + historial)` | `security-gates.yml` | Seguridad analiza código e historial y conserva el SARIF sanitizado. |
| `SCA (npm audit + OSV) y Licencias` | `security-gates.yml` | Seguridad conserva las tres comprobaciones y sus reportes. |

Tests conserva los contratos OpenAPI y la comprobación de G7 con Prism. Base de datos utiliza PostgreSQL 16 desechable, comprueba formato y drift, incluye ambas suites de integración vigentes de Backend PR validation y ejecuta el aislamiento de favoritos, CSAT y sesiones con el runner existente. El modelo Prisma registra el nombre de la clave foránea que ya crea la migración de reorden. Calidad conserva el análisis de tipos y la compilación actuales.

Los cuatro YAML pasaron `actionlint` v1.7.12. Prisma 5.22 validó el esquema y reportó `No difference detected` comparándolo con PostgreSQL 18.4 local, tras aplicar las 14 migraciones. GitHub Actions verifica la variante desechable de PostgreSQL 16.

## Secuencia de adopción

1. Revisar los cuatro candidatos en una PR y cotejar los resultados con los siete checks vigentes. Durante esta etapa sus nombres son distintos y el disparo automático se limita a PR que cambian el archivo del candidato.
2. Completar el baseline de ESLint y Prettier, y cotejar los casos de sesión y el análisis específico que hoy vive en `auth-h4.yml`. Revisar también Trivy, SBOM, DAST, performance y las pruebas de contratos antes de retirar sus workflows de origen.
3. Dar a los checks que se volverán obligatorios un disparo en toda PR hacia `develop` y `main`. Mantener siempre disponible un contexto obligatorio si se filtran trabajos de BD por rutas. Verificar ambos destinos antes de tocar protecciones.
4. Validar CD en una PR aparte. Inventariar el disparador activo de Render y conservar una sola fuente de despliegue, la promoción a GHCR, los jobs de release y smoke, y el despliegue APIM limitado a sus cambios. Mantener el keep-alive separado.
5. Pedir la revisión interna de los contextos nuevos por rama, actualizar la protección y observar una PR de validación. Retirar los workflows heredados una vez demostrado el reemplazo de cada job. Si un contexto nuevo falta o queda en espera, restaurar los siete contextos inventariados mientras los workflows anteriores sigan disponibles.
