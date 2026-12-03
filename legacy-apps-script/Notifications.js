/**
 * Parking Comunidad - Email Notification Service
 *
 * Reutiliza la infraestructura existente:
 * - MailAppOutbox.js: sistema de outbox con idempotencia
 * - LegacyBridge.js: verificación HMAC y comunicacion Supabase
 *
 * Diseño: Urbanización Flores de Riviera
 * - Encabezado verde: #075b46
 * - Fondo: #f3f6f5
 * - Botones verdes
 * - Tarjetas blancas
 * - Pie de mensaje automático
 */
const PARKING_EMAIL_SENDER = 'parkinggestioncomunidad@gmail.com';
const PARKING_APP_URL = 'https://floresderiviera.github.io/parking-comunidad/';

/**
 * Renderiza una plantilla HTML con los valores proporcionados
 * Nota: Los archivos HTML deben estar en la raíz del proyecto Apps Script
 */
function renderTemplate(templateName, values) {
  try {
    // Quitar extensión .html si existe (Apps Script lo necesita sin extensión)
    const baseName = templateName.replace(/\.html$/, '');
    let html = '';
    try {
      html = HtmlService.createTemplateFromFile("templates/" + baseName).getRawContent();
    } catch (e) {
      console.error('Template no encontrado: ' + templateName);
      return '';
    }

    return html.replace(/\{\{([A-Z0-9_]+)\}\}/g, function(match, key) {
      return values.hasOwnProperty(key) ? String(values[key]) : '';
    });
  } catch (e) {
    console.error('Template render error: ' + e.message);
    return '';
  }
}

/**
 * Construye el asunto con formato: Motivo · Urbanización Flores de Riviera
 */
function buildSubject(motive) {
  if (!motive) return 'Notificación Parking Comunidad · Urbanización Flores de Riviera';
  return motive + ' · Urbanización Flores de Riviera';
}

/**
 * Mensaje con firma estándar para todos los correos
 */
function buildFooter() {
  return '\n\n---\nParking Comunidad · Urbanización Flores de Riviera\nNo responder: parkinggestioncomunidad@gmail.com';
}

/**
 * Validates that the executing account is the authorized sender.
 * This is a security requirement to prevent unauthorized email sending.
 * Returns true if the executing account matches PARKING_EMAIL_SENDER.
 * Throws if the account cannot be determined or does not match.
 */
function validateExecutionIdentity() {
  const identity = parkingBridgeExecutionIdentity_();
  const email = identity.email || '';
  if (email.toLowerCase() !== PARKING_EMAIL_SENDER.toLowerCase()) {
    throw new Error('Cuenta ejecutora no autorizada. Se esperaba ' + PARKING_EMAIL_SENDER + ' pero se ejecutó como ' + email);
  }
  return true;
}

/**
 * Returns the current execution identity for logging purposes.
 */
function getExecutionIdentity() {
  return parkingBridgeExecutionIdentity_();
}

/**
 * Envía notificación de incidencia creada
 */
function sendIncidentCreatedNotification(outboxId, incident) {
  const values = {
    INCIDENT_ID: incident.id || '--',
    VEHICLE_PLATE: incident.plate || '--',
    INCIDENT_TYPE: incident.type || '--',
    INCIDENT_PRIORITY: incident.priority || 'Normal',
    INCIDENT_DESCRIPTION: incident.description || 'Sin descripción',
    HOUSING: incident.housing || '--',
    INCIDENT_DATE: incident.date || new Date().toISOString().split('T')[0],
    APP_URL: PARKING_APP_URL
  };

  const htmlBody = renderTemplate('incident-created.html', values);
  const textBody = 'Incidencia creada #' + (incident.id || '--') + '\n\n' +
    'Tipo: ' + (incident.type || '--') + '\n' +
    'Matrícula: ' + (incident.plate || '--') + '\n' +
    'Prioridad: ' + (incident.priority || 'Normal') + '\n' +
    'Descripción: ' + (incident.description || 'Sin descripción') + '\n' +
    'Fecha: ' + (incident.date || new Date().toISOString().split('T')[0]) + buildFooter();

  return { htmlBody, textBody, subject: buildSubject('Incidencia creada') };
}

/**
 * Envía notificación de incidencia cerrada
 */
function sendIncidentClosedNotification(outboxId, incident) {
  const values = {
    INCIDENT_ID: incident.id || '--',
    VEHICLE_PLATE: incident.plate || '--',
    INCIDENT_TYPE: incident.type || '--',
    CLOSING_ACTION: incident.closingAction || '--',
    INCIDENT_DESCRIPTION: incident.description || 'Sin descripción',
    HOUSING: incident.housing || '--',
    INCIDENT_DATE: incident.date || new Date().toISOString().split('T')[0],
    CLOSING_DATE: incident.closingDate || new Date().toISOString().split('T')[0],
    APP_URL: PARKING_APP_URL
  };

  const htmlBody = renderTemplate('incident-closed.html', values);
  const textBody = 'Incidencia cerrada #' + (incident.id || '--') + '\n\n' +
    'Tipo: ' + (incident.type || '--') + '\n' +
    'Matrícula: ' + (incident.plate || '--') + '\n' +
    'Acción: ' + (incident.closingAction || '--') + '\n' +
    'Descripción: ' + (incident.description || 'Sin descripción') + buildFooter();

  return { htmlBody, textBody, subject: buildSubject('Incidencia cerrada') };
}

/**
 * Envía notificación de solicitud creada/resuelta
 */
function sendRequestNotification(outboxId, request) {
  const isResolved = request.resolved;
  const values = {
    REQUEST_ID: request.id || '--',
    REQUEST_TYPE: request.type || '--',
    REQUEST_MOTIVE: request.motive || '--',
    REQUEST_DATE: request.date || new Date().toISOString().split('T')[0],
    VEHICLE_PLATE: request.plate || '--',
    HOUSING: request.housing || '--',
    APP_URL: PARKING_APP_URL
  };

  const templateName = isResolved ? 'request-resolved.html' : 'request.html';
  const htmlBody = renderTemplate(templateName, values);

  const textBody = (isResolved ? 'Solicitud resuelta' : 'Solicitud creada') +
    ' #' + (request.id || '--') + '\n\n' +
    'Tipo: ' + (request.type || '--') + '\n' +
    'Matrícula: ' + (request.plate || '--') + '\n' +
    'Motivo: ' + (request.motive || '--') + '\n' +
    'Fecha: ' + (request.date || new Date().toISOString().split('T')[0]) + buildFooter();

  return {
    htmlBody,
    textBody,
    subject: buildSubject(isResolved ? 'Solicitud resuelta' : 'Solicitud creada')
  };
}

/**
 * Envía notificación de informe semanal
 */
function sendWeeklyReportNotification(outboxId, report) {
  const weekStart = report.weekStart || new Date().toISOString().split('T')[0];
  const weekEnd = report.weekEnd || weekStart;

  const values = {
    WEEK_START: weekStart,
    WEEK_END: weekEnd,
    NEW_INCIDENTS: report.newIncidents || 0,
    CLOSED_INCIDENTS: report.closedIncidents || 0,
    OPEN_INCIDENTS: report.openIncidents || 0,
    NEW_REQUESTS: report.newRequests || 0,
    RESOLVED_REQUESTS: report.resolvedRequests || 0,
    APP_URL: PARKING_APP_URL
  };

  const htmlBody = renderTemplate('weekly-report.html', values);
  const textBody = 'Informe semanal\n\n' +
    'Semana: ' + weekStart + ' al ' + weekEnd + '\n' +
    'Incidencias nuevas: ' + (report.newIncidents || 0) + '\n' +
    'Incidencias cerradas: ' + (report.closedIncidents || 0) + '\n' +
    'Incidencias abiertas: ' + (report.openIncidents || 0) + '\n' +
    'Solicitudes creadas: ' + (report.newRequests || 0) + '\n' +
    'Solicitudes resueltas: ' + (report.resolvedRequests || 0) + buildFooter();

  return {
    htmlBody,
    textBody,
    subject: buildSubject('Informe semanal')
  };
}

/**
 * Convierte adjuntos Base64 en blobs PDF/XLSX validados.
 * Límite: 12 MB por archivo. Tipos permitidos: PDF, XLSX.
 */
function validateAndBuildAttachments_(rawAttachments) {
  const attachments = [];
  const allowed = {
    pdf: { mime: 'application/pdf', signature: '%PDF-' },
    xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', signature: 'PK' }
  };

  for (const item of rawAttachments || []) {
    const filename = String(item.filename || '');
    const ext = filename.toLowerCase().split('.').pop();
    const rule = allowed[ext];
    if (!rule) throw new Error('Tipo de adjunto no permitido: ' + filename);

    const bytes = Utilities.newBlob(Utilities.base64Decode(item.content)).getBytes();
    if (bytes.length > 12 * 1024 * 1024) {
      throw new Error('Adjunto excede el límite de 12 MB: ' + filename);
    }

    const header = String.fromCharCode.apply(null, bytes.slice(0, rule.signature.length));
    if (!header.startsWith(rule.signature)) {
      throw new Error('Firma de archivo inválida para: ' + filename);
    }

    attachments.push(Utilities.newBlob(bytes, rule.mime, filename));
  }

  return attachments;
}

/**
 * Procesa un mensaje del outbox y envía el email
 * Usa el sistema existente de idempotencia de MailAppOutbox.js
 * Valida explícitamente la cuenta ejecutora antes de enviar.
 */
function processOutboxMessage(outboxId, recipient, message) {
  // Validar identidad de la cuenta ejecutora ANTES de cualquier operación
  validateExecutionIdentity();

  // Verificar flags de activación antes de reservar o enviar
  const props = parkingBridgeProps_();
  const enabled = props.getProperty('PARKING_MAILAPP_ENABLED') === 'true';
  const liveEnabled = props.getProperty('PARKING_MAILAPP_LIVE_ENABLED') === 'true';
  if (!enabled || !liveEnabled) {
    throw new Error('Envíos MailApp deshabilitados: PARKING_MAILAPP_ENABLED/PARKING_MAILAPP_LIVE_ENABLED');
  }

  // Verificar que los campos requeridos existen
  if (!outboxId || !recipient || !message) {
    throw new Error('Parámetros insuficientes para procesar outbox');
  }

  // Validar formato de outboxId
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(outboxId)) {
    throw new Error('ID de outbox no válido');
  }

  // Validar destinatario
  const email = recipient.trim().toLowerCase();
  if (!/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(email)) {
    throw new Error('Destinatario no válido');
  }

  // Verificar el destinatario está en la lista blanca
  if (!isRecipientAllowed(email)) {
    throw new Error('Destinatario no autorizado: ' + email);
  }

  // Only OWNER notifications may CC active admins; each copied address must
  // be allowlisted. Supabase derives active membership, MailApp verifies addresses.
  const ownerEvent = ['incident.created', 'incident.closed', 'request.resolved'].indexOf(message.event_type) !== -1;
  const adminEvent = ['request.created', 'weekly.report'].indexOf(message.event_type) !== -1;
  if ((ownerEvent && message.recipient_kind !== 'OWNER') ||
      (adminEvent && message.recipient_kind !== 'ADMIN')) {
    throw new Error('Destinatario incompatible con el evento');
  }
  const rawCc = message.cc == null ? [] : message.cc;
  if (!Array.isArray(rawCc) || rawCc.length > 50) throw new Error('Lista CC no válida');
  const cc = rawCc.map(function (item) { return String(item || '').trim().toLowerCase(); });
  const distinctCc = Array.from(new Set(cc));
  const allowlist = String(props.getProperty('PARKING_MAILAPP_ALLOWED_EMAILS') || '')
    .split(',').map(function (item) { return item.trim().toLowerCase(); }).filter(Boolean);
  if (ownerEvent && distinctCc.length === 0)
    throw new Error('El correo al propietario requiere administradores activos en CC');
  if (adminEvent && distinctCc.length)
    throw new Error('El correo a administradores no requiere copias adicionales');
  if (cc.length !== distinctCc.length || distinctCc.some(function (address) {
    return !/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(address)
      || address === email || allowlist.indexOf(address) < 0;
  })) throw new Error('CC duplicado, no autorizado o inválido');

  // Verificar cuota MailApp
  if (MailApp.getRemainingDailyQuota() < 1) {
    throw new Error('Cuota MailApp agotada');
  }

  // No files for creation or request resolution. Exactly one PDF for
  // incident closure and one XLSX for the weekly report.
  const attachedFiles = validateAndBuildAttachments_(message.attachments);
  const eventType = message.event_type;
  if (eventType === 'incident.closed' &&
      (attachedFiles.length !== 1 || !/\.pdf$/i.test(attachedFiles[0].getName()))) {
    throw new Error('incident.closed requiere exactamente un PDF');
  }
  if (eventType === 'weekly.report' &&
      (attachedFiles.length !== 1 || !/\.xlsx$/i.test(attachedFiles[0].getName()))) {
    throw new Error('weekly.report requiere exactamente un XLSX');
  }
  if (['incident.created','request.created','request.resolved'].indexOf(eventType) !== -1 &&
      attachedFiles.length) {
    throw new Error('El evento no admite adjuntos');
  }

  // Renderizar la plantilla según event_type
  const entity = message.entity || {};
  let rendered;

  if (eventType === 'incident.created') {
    rendered = sendIncidentCreatedNotification(outboxId, entity);
  } else if (eventType === 'incident.closed') {
    rendered = sendIncidentClosedNotification(outboxId, entity);
  } else if (eventType === 'request.created' || eventType === 'request.resolved') {
    rendered = sendRequestNotification(outboxId, { ...entity, resolved: eventType === 'request.resolved' });
  } else if (eventType === 'weekly.report') {
    rendered = sendWeeklyReportNotification(outboxId, entity);
  } else {
    throw new Error('Tipo de evento no soportado: ' + eventType);
  }

  // Reservar el outbox para idempotencia
  parkingMailAppReserve_(outboxId);

  // Enviar el correo
  try {
    MailApp.sendEmail({
      to: email,
      cc: distinctCc.join(','),
      subject: rendered.subject,
      htmlBody: rendered.htmlBody,
      body: rendered.textBody,
      attachments: attachedFiles,
      name: 'Parking Comunidad · No responder',
      from: PARKING_EMAIL_SENDER
    });

    // Marcar como aceptado
    parkingMailAppMark_(outboxId, 'accepted');
    return { success: true };
  } catch (error) {
    // Marcar como ambiguo para reconciliación manual
    parkingMailAppMark_(outboxId, 'ambiguous');
    throw new Error('Error al enviar correo: ' + error.message);
  }
}

/**
 * Procesa todos los outboxes pendientes
 * Solo se ejecuta si PARKING_MAILAPP_ENABLED y PARKING_MAILAPP_LIVE_ENABLED son 'true'
 */
function processPendingNotifications() {
  const props = parkingBridgeProps_();
  const enabled = props.getProperty('PARKING_MAILAPP_ENABLED') === 'true';
  const liveEnabled = props.getProperty('PARKING_MAILAPP_LIVE_ENABLED') === 'true';

  if (!enabled || !liveEnabled) {
    console.log('Notificaciones deshabilitadas por configuración');
    return { sent: 0, failed: 0, skipped: 0, mode: 'DISABLED' };
  }

  // Verificar cuota MailApp
  if (MailApp.getRemainingDailyQuota() < 1) {
    console.log('Cuota MailApp agotada');
    return { sent: 0, failed: 0, skipped: 0, mode: 'QUOTA_EXHAUSTED' };
  }

  // Validar identidad de la cuenta ejecutora
  validateExecutionIdentity();

  // Aquí iría la lógica para leer de Supabase y procesar
  // Por ahora, devuelve que está deshabilitado
  return { sent: 0, failed: 0, skipped: 0, mode: 'MANUAL_ONLY' };
}

/**
 * Verifica que un destinatario está en la lista blanca
 */
function isRecipientAllowed(email) {
  const allowedStr = parkingBridgeProps_().getProperty('PARKING_MAILAPP_ALLOWED_EMAILS') || '';
  const allowed = allowedStr.split(',').map(e => e.trim().toLowerCase()).filter(e => e);
  return allowed.length === 0 || allowed.includes(email.toLowerCase());
}
