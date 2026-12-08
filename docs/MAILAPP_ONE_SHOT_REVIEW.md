# Prueba individual de MailApp: revisión y autorización

> **No hay envío ejecutado ni autorizado por el mero hecho de mergear este archivo.**
> No cambia la función Supabase, el outbox ni los deployments existentes @199, @200 y @201.

## Objetivo

Probar **MailApp** con un mensaje sintético a la dirección de prueba ya autorizada, `alanmulloa@gmail.com`, sin habilitar el transporte automático.

- **Destinatario único:** `alanmulloa@gmail.com`.
- **Asunto exacto:** `[PRUEBA - NO OPERATIVO] Nueva incidencia registrada · Urbanización Flores de Riviera`.
- **Remitente mostrado por MailApp:** `Parking Comunidad · No responder`.
- **Contenido:** cabecera verde menta con imagen de marca textual de la urbanización, aviso destacado `PRUEBA CONTROLADA - DATOS FICTICIOS. No existe ninguna incidencia real.`, incidencia `MAILAPP-PRUEBA-001`, tipo `Incidencia ficticia para probar notificaciones`, estado `Prueba, no operativa`, instrucciones genéricas de acceso y pie de no responder.
- **Adjuntos:** ninguno.
- **Personas reales, datos personales de incidencias, outbox, histórico:** ninguno.
- **Entrega:** si se aprueba y se ejecuta `parkingOneShotSend_`, MailApp confirma aceptación de la invocación, no entrega en bandeja.

El HTML y texto se generan con el renderer usado en Apps Script @201; se insertan avisos explícitos. El asunto, el cuerpo de texto, HTML, nombre de remitente y adjuntos quedan cubiertos por SHA-256 del borrador. Cualquier modificación posterior obliga a una nueva revisión.

## Instalación segura (solo después de CI y revisión del PR)

1. Verificar que en el proyecto Apps Script actual siguen `PARKING_MAILAPP_ENABLED=false` y `PARKING_MAILAPP_LIVE_ENABLED=false`. **No activar ninguno.**
2. Añadir `legacy-apps-script/MailAppOneShotReview.gs` al **HEAD** de Apps Script. No crear ni actualizar deployments, no instalar triggers.
3. Ejecutar `parkingOneShotReview_` en el editor. Capturar destinatario, asunto, mensaje, HTML, ausencia de adjuntos y digest de revisión. **No envía correo.**
4. El propietario revisa el contenido exacto, confirma destinatario y autoriza explícitamente **un único envío real de prueba** antes de ejecutar los pasos siguientes.
5. Únicamente tras esa aprobación, ejecutar `parkingOneShotApprove_` en el editor: genera una autorización temporal de 10 minutos vinculada al digest del borrador, sin mandar.
6. Ejecutar `parkingOneShotSend_` una sola vez desde el editor dentro del plazo. La función graba la reserva persistente **antes** de llamar a MailApp para bloquear reintentos, incluso si hay un error de red/proveedor.
7. Inspeccionar bandeja de entrada, remitente, HTML, legibilidad y spam; registrar recepción sin información de vecinos. Si el resultado es incierto, **no reintentar** automáticamente.
8. Eliminar el archivo de prueba de HEAD cuando finalice, conservando el registro de reserva hasta conciliar el resultado. No ejecutar `clasp push` desde una copia local antigua: puede borrar archivos presentes en el editor.

La propiedad de reserva independiente `PARKING_MAILAPP_SINGLE_TEST_20261208_V1_RESERVATION` se conserva para bloquear un segundo intento. **Nunca** borrar esa propiedad para reintentar sin inspeccionar primero el buzón y revisar el registro.

## Límites deliberados

Esta prueba valida únicamente que **MailApp acepta y puede entregar un mensaje HTML real**. **No prueba un envío real originado en Supabase:** esa ruta tiene comprobación HTTP HMAC sin envío, y sigue bloqueada por `OPERATIONAL_EMAILS_DISABLED=true`. Activar correos reales de incidencias/solicitudes/semanales necesitará una revisión por separado de audiencias ADMIN/OWNER, rutas de adjuntos, idempotencia, cron y cuarentena histórica.

## Prueba automatizada

`node --test tools/preprod-tests/mailapp-one-shot-review.test.mjs`

Usa exclusivamente el runtime falso de Apps Script. Comprueba que previsualizar no envía, que sin aprobación tampoco envía, que dos ejecuciones no pueden producir dos llamadas, que cambios de borrador caducan la autorización, que los interruptores globales permanecen desactivados y que las fallas del proveedor quedan reservadas para conciliación manual.
