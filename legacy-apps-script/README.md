# Bridge Apps Script para Parking Comunidad

Este bridge permite ejecutar desde Configuración > Sistema las funciones heredadas de Correo y Google Drive/Docs sin exponer secretos ni service roles al navegador.

## Identidades

- installParkingBridgeMailWorkerUi: ejecutar una vez desde la cuenta Google remitente prevista (parkinggestioncomunidad@gmail.com, salvo que la configuración estable indique otra).
- installParkingBridgeDocumentWorkerUi: ejecutar una vez desde la cuenta Google que tenga acceso a la carpeta principal de Drive.

Los bridge workers son independientes de los workers funcionales. Por eso pueden activar/desactivar y volver a instalar los workers funcionales desde la web.

## Secreto

Ejecutar configureParkingLegacyBridgeSecretUi una vez desde la Sheet y pegar el mismo secreto que se configura como LEGACY_BRIDGE_SECRET en Supabase.

## Despliegue seguro en preproducción

Añadir LegacyBridge.gs al mismo proyecto Apps Script productivo y guardar el proyecto.

**No actualizar todavía el deployment histórico** que atiende la URL actual y los QR. Crear un segundo deployment Web App llamado, por ejemplo, Bridge preproducción y usar su nueva URL /exec como LEGACY_APPS_SCRIPT_URL en Supabase.

doGet() no se modifica. El bridge añade únicamente doPost(). Más adelante, durante el cutover, el deployment histórico se actualizará por separado para hacer el redirect compatible con ?q=.

## Archivos del proyecto Apps Script

### Archivos principales

1. **`LegacyBridge.gs`** - Bridge principal para comunicación Supabase <-> Apps Script
   - Maneja `doPost()` con acciones firmadas por HMAC
   - Añadido soporte para `mail.outbox.send` (acción 3)
   - Validación de identidad de cuenta ejecutora

2. **`Notifications.js`** - Servicio de notificaciones por correo
   - Plantillas HTML con diseño Urbanización Flores de Riviera
   - Funciones: sendIncidentCreatedNotification, sendIncidentClosedNotification, sendRequestNotification, sendWeeklyReportNotification
   - Validación explícita de cuenta ejecutora (parkinggestioncomunidad@gmail.com)
   - Validación de destinatarios en allowlist

3. **`templates/`** - Plantillas HTML para notificaciones
   - `incident-created.html` - Notificación de incidencia creada
   - `incident-closed.html` - Notificación de incidencia cerrada
   - `request.html` - Notificación de solicitud creada
   - `request-resolved.html` - Notificación de solicitud resuelta
   - `weekly-report.html` - Informe semanal

### Archivos a importar con clasp

Para sincronizar el proyecto con Apps Script:

```bash
# 1. Clonar el proyecto (si no está clonado)
clasp login
clasp clone <PROJECT_ID>  # ID del proyecto existente

# 2. Copiar los archivos
cp legacy-apps-script/*.gs <proyecto_apps_script>/
cp legacy-apps-script/templates/*.html <proyecto_apps_script>/templates/

# 3. Verificar estructura
# El directorio templates/ debe existir en el proyecto
# Todos los archivos HTML deben estar dentro de templates/

# 4. Push al proyecto
clasp push

# 5. Crear deployment (solo si es necesario)
clasp versions create -m "Sincronización notificaciones"
clasp deploy
```

### Verificación de plantillas

Después de importar, verificar que `HtmlService.createTemplateFromFile()` funciona:

```javascript
// En la consola de Apps Script
function testTemplateImport() {
  try {
    const html = HtmlService.createTemplateFromFile('templates/incident-created').getRawContent();
    Logger.log('Plantilla importada correctamente');
    return true;
  } catch (e) {
    Logger.log('Error importando plantilla: ' + e.message);
    return false;
  }
}
```

## Notificaciones automáticas (MailApp)

### Estado actual: DESHABILITADO por defecto

Las notificaciones de email están configuradas para no enviar correos reales. Para habilitar el envío real:

1. En Configuración del proyecto Apps Script → Propiedades del script:
   - `PARKING_MAILAPP_ENABLED = true`
   - `PARKING_MAILAPP_LIVE_ENABLED = true`

2. Configurar la lista de remitentes permitidos:
   - `PARKING_MAILAPP_ALLOWED_EMAILS = parkinggestioncomunidad@gmail.com`

3. El remitente real debe ser: `parkinggestioncomunidad@gmail.com`

4. Configurar el secreto del bridge:
   - `PARKING_BRIDGE_SECRET` = valor de `LEGACY_BRIDGE_SECRET` en Supabase

### Plantillas HTML

Las plantillas de email se encuentran en `templates/`:
- incident-created.html - Notificación de incidencia creada
- incident-closed.html - Notificación de incidencia cerrada
- request.html - Notificación de solicitud creada
- request-resolved.html - Notificación de solicitud resuelta
- weekly-report.html - Informe semanal

### Diseño

- Encabezado verde: `#075b46`
- Fondo: `#f3f6f5`
- Botones verdes
- Tarjetas blancas
- Pie de mensaje automático

### Asuntos

Formato: `Motivo · Urbanización Flores de Riviera`

Ejemplos:
- `Incidencia creada · Urbanización Flores de Riviera`
- `Incidencia cerrada · Urbanización Flores de Riviera`
- `Solicitud creada · Urbanización Flores de Riviera`
- `Solicitud resuelta · Urbanización Flores de Riviera`
- `Informe semanal · Urbanización Flores de Riviera`

### Seguridad

- Los envíos usan el sistema de outbox con idempotencia de MailAppOutbox.js
- HMAC signature para verificación de peticiones (300s window)
- Replay protection con nonce y timestamp
- Allowlist de destinatarios
- Adjuntos solo PDF y XLSX, máximo 12MB
- Validación explícita de cuenta ejecutora antes de enviar

### Activación de notificaciones

Para activar el envío real de notificaciones:

1. Verificar que el proyecto Apps Script tiene permisos para MailApp.sendEmail()
2. Configurar las propiedades del script como se indica arriba
3. Ejecutar `processPendingNotifications()` manualmente para pruebas
4. El worker automático se ejecuta cada minuto (si está instalado)

### Precauciones

- **Nunca modificar las 139 notificaciones históricas marcadas como obsolete en la base de datos**
- El sistema aísla las pruebas de notificaciones reales
- Los envíos reales están deshabilitados por defecto (`PARKING_MAILAPP_LIVE_ENABLED = false`)

## Integración con Edge Function

### Endpoint de webhook

La Edge Function debe llamar a `doPost()` con la acción `mail.outbox.send`:

```javascript
// En la Edge Function (Supabase)
const response = await fetch(LEGACY_APPS_SCRIPT_URL, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    ts: Math.floor(Date.now() / 1000),
    nonce: crypto.randomUUID(),
    action: 'mail.outbox.send',
    payloadJson: JSON.stringify({
      outboxId: '<uuid>',
      recipient: 'ejemplo@dominio.com',
      message: {
        subject: 'Asunto · Urbanización Flores de Riviera',
        htmlBody: '<html>...</html>',
        textBody: 'Texto plano'
      }
    }),
    signature: '<hmac-sha256-signature>'
  })
});
```

### Verificación de obsolete

La Edge Function filtra por estados válidos (`pending`, `failed`, `sending`) y **nunca** procesa notificaciones con estado `obsolete`:

```typescript
// En parking-notifications/index.ts, línea 528
const data = assertData<RecordRow[]>(await service.from('parking_notification_outbox')
  .select('*')
  .in('state', ['pending', 'failed', 'sending'])  // NOT including 'obsolete'
  .order('created_at', { ascending: true })
  .limit(100), 'outbox');
```

## Recuperación de contraseñas

La recuperación de contraseñas se gestiona exclusivamente mediante Supabase Auth:

- `sendPasswordReset` - Envía enlace de recuperación
- `generateTemporaryPassword` - Genera contraseña temporal

**Esto NO está relacionado con el bridge de correo de Apps Script.**
