# Auditoría de privacidad: informe oficial ADMIN frente a OWNER

## Hallazgo confirmado en código PRE

La plantilla `generateIncidentPdf()` de `assets/js/admin/incidents.js` contiene matrícula observada y habitual, matrícula vinculada al QR, descripción narrativa, fotografías, observaciones y matrículas de seguimientos, puntuación de cumplimiento y comentario de cierre. El flujo anterior subía **un único PDF ADMIN** a `{community_id}/incidents/{incident_id}/informe-oficial.pdf`, lo vinculaba a filas ADMIN y OWNER, y emitía URLs firmadas a propietarios autorizados.

La autorización del destinatario **no evita** que un PDF administrativo completo revele datos de terceros. Riesgo de divulgación entre audiencias confirmado en el código; no se ha inspeccionado ningún documento de usuarios reales.

## Corrección propuesta, sin tocar producción

Se incorpora `owner-safe-pdf.mjs`: genera en el servidor una página PDF independiente a partir de una allow-list estricta: identificador, estado, tipo, acción de cierre y fecha. No incluye matrículas, descripciones, comentarios de cierre, fotografías, actores, seguimientos, datos de otras viviendas, puntuaciones detalladas ni vínculos externos.

- Descarga autenticada: ADMIN/ROOT mantienen acceso al PDF oficial privado mediante URL firmada. OWNER autorizado por vivienda actual recibe únicamente `pdf_base64` generado en memoria, sin URL del PDF ADMIN. Frontend OWNER convierte el resultado en Blob para descargar un PDF final.
- Notificaciones futuras: para `incident.closed`/OWNER, **después** de validar identidad y rol, se contrasta el responsable congelado y la asignación **actual** de la vivienda y se genera el resumen seguro directamente en memoria, sin descargar el `attachment_path` ADMIN. Si falla alguna condición, no se intenta enviar el correo. Para ADMIN se mantiene el informe completo y el almacenamiento privado existentes.
- El modo `MANUAL_ONLY` y la cuarentena histórica siguen en vigor; no se migran ni alteran los registros de la cola.

## Pruebas y límites

`tools/preprod-tests/owner-safe-pdf-privacy.test.mjs` prueba **bytes PDF reales** (cabecera, xref y trailer), la exclusión de datos confidenciales, respuestas de descarga separadas, roles y la ruta de adjuntos para correos. Se incluye el test de autorización previo del PDF, actualizado a las audiencias y añadido a `npm test`.

**Consideraciones:** el documento OWNER es un resumen reducido; no reproduce las evidencias del informe ADMIN, por decisión de minimización de datos. El PDF se genera usando una fuente Helvetica ASCII con normalización para evitar problemas de codificación. El resultado debe inspeccionarse visualmente con un navegador real antes de su aprobación, junto con casos de contenido largo y accesibilidad. El acceso a datos de incidencias en otras pantallas queda fuera de esta auditoría del PDF y requiere revisión propia.

## Entorno y despliegue

PR Draft hacia `supabase-poc` y CI aislado. **No se ha hecho merge, ejecutado migración, desplegado Edge Function, ni procesado la cola de PRE/PRO.** La descarga OWNER depende de código de frontend nuevo y Edge Function nueva: ambos deben publicarse de manera coordinada únicamente tras la revisión y aprobación; de lo contrario, la descarga OWNER fallará de forma cerrada.

Mantener `OPERATIONAL_EMAILS_DISABLED=true`, no configurar `PARKING_OUTBOX_SEND_NOT_BEFORE`, no invocar `tick`, no activar Gmail/MailApp.
