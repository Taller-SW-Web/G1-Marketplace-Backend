# Máxima operativa — terminal seguro para pruebas REAL

Esta regla aplica a toda prueba de integración que requiera client secret, JWT u otro secreto.

1. Abrir una **terminal interactiva separada y dedicada** para la prueba.
2. Ejecutar un script PowerShell preparado para el flujo. Solicitar cada secreto dentro del terminal con entrada oculta, por ejemplo `Read-Host -AsSecureString`; nunca pedirlo ni recibirlo en el chat.
3. El script debe intercambiar el secreto por el token y usar el JWT en memoria para las llamadas aprobadas. No imprimir ni persistir secreto o token; no ponerlos en argumentos, archivos, logs, capturas ni evidencia.
4. La salida que se inspecciona o comparte debe estar sanitizada: timestamp, método/ruta, status HTTP, `X-Correlation-Id`, campos comerciales permitidos y archivo de evidencia. No leer/copiar el scrollback completo si pudiera contener credenciales.
5. Si no se puede garantizar la entrada oculta, el manejo en memoria o la salida sanitizada, **detener la prueba** y preparar otro flujo seguro; nunca recurrir al chat como alternativa.
6. Si un JWT se imprime o queda expuesto, tratarlo como comprometido: no volver a usarlo; obtener uno fresco antes de continuar.
7. Mantener los límites operativos: G6 solo lecturas/evaluaciones autorizadas, sin consumir cupones, reservar stock ni crear pedidos; G5 es una ventana separada para pruebas de pedidos.

## Registro para el cotejo

Guardar hora con zona horaria, operación, HTTP status, request/response `X-Correlation-Id`, resultado comercial mínimo y clasificación REAL/MOCK. Nunca guardar headers `Authorization`, `Ocp-Apim-Subscription-Key`, client secret, JWT ni datos personales.
