# TASK-F009-INT-001 — orden y páginas de homónimos por proxy FE → BFF

**Issue:** [Backend #57](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/57)
**Ventana:** 2026-12-07, 00:29–00:50 UTC.
**Deployment Vercel:** READY dpl_9dievsioRncHS6Z8BKp2yF434nJi.
**Source Frontend:** 4ebc1aedee88f4c4ce0633ebd207d296db61efe1.
**Ruta:** solicitudes de catálogo originadas desde la UI del Frontend y reenviadas por su proxy al BFF.

Las cuatro respuestas fueron HTTP 200/REAL/no-store y total 2. En el orden combinado de páginas 0/1 para ambos sentidos, los homónimos empataron por nombre y el desempate ascendente por ID dejó ord-002 (8ad24563-c9da-4305-b650-1dd47a14fffb) antes que ord-001 (93f7f500-077d-432e-be98-31cb9ee0d66d).

| sort | página | Request ID devuelto |
| --- | ---: | --- |
| NAME_ASC | 0 | bd83ca53-86c7-4c5a-8f01-948a75a51dbe |
| NAME_ASC | 1 | c81fd181-d439-4253-88d1-2323ededd604 |
| NAME_DESC | 0 | ab46095b-69fe-4d45-b582-ba26360e499b |
| NAME_DESC | 1 | 5bdc4101-d2a9-4c80-8145-b0c37b41ad54 |

Estos IDs son los observados en las respuestas de la ruta FE→BFF; no son correlation IDs de APIM. La observación demuestra solo el orden de estos dos homónimos y páginas en este corte, no orden global ni disponibilidad continua.

**Pendiente:** no se ejecutaron los negativos o timeout controlados/autorizados de G6 ni se capturó una traza upstream. La conformidad positiva anterior de Sebastián sigue acotada a las cuatro consultas; esta corrida no cierra los gates restantes de #57.
