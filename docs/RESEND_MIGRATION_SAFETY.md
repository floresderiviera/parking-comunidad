# Migración de notificaciones operativas a Resend (sin envío activado)

**Decisión:** Resend es el único transporte futuro de incidencias, solicitudes y reportes semanales. Supabase Auth mantiene su correo de recuperación independiente; Apps Script @199/@200/@201 y Gmail API no deben operar como envíos paralelos.

## Estado de esta entrega

- Ruta de `processOutbox` preparada para `sendViaResend`. El antiguo envío MailApp no se ejecuta en el outbox.
- `OPERATIONAL_EMAILS_DISABLED=true` sigue vigente. **Nada puede enviarse por el outbox** incluso si se configuran las claves.
- Requiere además `PARKING_EMAIL_TRANSPORT=resend`; una configuración distinta impide el envío.
- Clave del servidor `RESEND_API_KEY`; remitente fijo `RESEND_FROM_EMAIL=notificaciones@parking-comunidad.cloudns.ph`. Ninguno se publica en GitHub ni frontend.
- Usa `POST https://api.resend.com/emails` con `Idempotency-Key: parking-outbox-{UUID}`, estable por fila. Según Resend la ventana de deduplicación del proveedor es **24 horas**, por lo que también se preservan las reservas duraderas del outbox y conciliación manual ante respuestas inciertas.
- Se preservan las comprobaciones existentes sobre ADMIN/OWNER, perfil activo, correo actualizado, comunidad, PDF oficial inmutable y XLSX del informe semanal. El PDF ADMIN y OWNER sigue asociado al mismo archivo privado.
- Renderer HTML con tema verde menta, texto alternativo, campos escapados, enlaces permitidos a la aplicación (sin URL arbitrarias), sin detalles internos de cierre.
- La recepción Resend, MX y webhooks de entrega NO están incluidos en este PR; no cambiar el MX ni configurar Supabase Auth SMTP en esta fase.

## Preparación manual sin entregar claves al chat

1. Revisar y aprobar PR y CI. **No hacer merge todavía** si falla alguna comprobación.
2. En Resend crear clave nueva con **Sending access** restringida al dominio `parking-comunidad.cloudns.ph`. Copiarla localmente; nunca compartirla ni incluirla en commits o capturas.
3. Guardar la clave en Supabase Secrets como `RESEND_API_KEY` y el remitente como `RESEND_FROM_EMAIL`. **No activar `PARKING_EMAIL_TRANSPORT=resend` ni cambiar `OPERATIONAL_EMAILS_DISABLED` en la prueba inicial.**
4. Una vez revisada la publicación, desplegar únicamente `parking-notifications` con el bloqueo comprobado. PRE y PRO comparten la misma instancia; este despliegue afectará a ambas.
5. Preparar por separado **un correo de prueba real aislado** al destinatario aprobado `alanmulloa@gmail.com`, con mensaje ficticio, asunto y HTML exactos revisados, sin outbox, con autorización explícita y reserva durable. El PR anterior #72 utiliza MailApp y **no debe usarse** para el piloto Resend.
6. Verificar resultado de proveedor e inbox. No deducir entrega únicamente a partir del ID API; reconciliar los errores ambiguos.
7. Solo tras aprobación independiente de la puesta en marcha: fijar un corte UTC futuro `PARKING_OUTBOX_SEND_NOT_BEFORE`, auditar los destinatarios y adjuntos, mantener Apps Script desactivado, y planificar el cambio de `OPERATIONAL_EMAILS_DISABLED`. Este PR **no lo hace**.

## Comprobar offline

`node --test tools/preprod-tests/resend-operational-transport.test.mjs`

No hay envíos reales desde pruebas, CI, ni al importar el módulo. La ruta de outbox falla cerrada ante claves, dominio o transportador ausentes.

## Sobre Resend

Resend documenta los adjuntos `attachments: [{filename,content}]` con contenido base64 y los encabezados `Idempotency-Key`. La respuesta exitosa con ID indica aceptación de la API, **no entrega al buzón**. Consultar logs de Resend para incidentes de entrega.
