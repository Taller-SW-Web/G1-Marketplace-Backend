# TASK-F006-INT-001 — observación positiva de Home por proxy desplegado

**Issue relacionada:** [Backend #45](https://github.com/Taller-SW-Web/G1-Marketplace-Backend/issues/45) y [Frontend #28](https://github.com/Taller-SW-Web/G1-Marketplace-Frontend/issues/28)
**Ventana de observación:** 2026-12-07, 00:29–00:50 UTC.
**Origen consultado:** https://g1-marketplace-frontend.vercel.app/api/catalog/home.
**Deployment Vercel:** READY dpl_9dievsioRncHS6Z8BKp2yF434nJi.
**Source Frontend:** 4ebc1aedee88f4c4ce0633ebd207d296db61efe1.

La ruta de API del Frontend respondió HTTP 200, X-Catalog-Source: REAL y Cache-Control: no-store. Devolvió 11 categorías y featuredProducts incluyó g6-qa-marketplace-ord-001, UUID 93f7f500-077d-432e-be98-31cb9ee0d66d. En la Home hidratada se observaron categorías y tarjetas. Request ID devuelto por la ruta del proxy: 1d230255-9f32-4811-b800-7c314af51fe9.

Este resultado acredita únicamente el positivo observado a través del proxy FE→BFF. No aporta SHA de Backend ejecutado, traza APIM, negativa ni timeout controlados; tampoco cubre el recorrido O-003 hacia Producto. La conformidad previa de Sebastián en FE #28 se limitaba al retest anterior de Home y no se amplía aquí. #45 conserva sus gates de integración negativos/timeout y trazabilidad; FE #28 conserva O-003 y los demás criterios QA.
