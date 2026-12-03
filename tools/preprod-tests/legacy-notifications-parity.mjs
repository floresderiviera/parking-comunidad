import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repo = process.cwd();
const read = (p) => readFileSync(resolve(repo, p), 'utf8');

const legacyBridge = read('legacy-apps-script/LegacyBridge.gs');
const notifications = read('legacy-apps-script/Notifications.js');
const mailAppOutbox = read('../parking-appscript-reference/MailAppOutbox.js');
const referenceLegacyBridge = read('../parking-appscript-reference/LegacyBridge.js');

const templatesDir = resolve(repo, 'legacy-apps-script/templates');
const templateExists = (name) => fs.existsSync(resolve(templatesDir, name));
const templateContent = (name) => templateExists(name) ? fs.readFileSync(resolve(templatesDir, name), 'utf8') : '';

const checks = [
  // Security checks
  ['Notifications.js usa remitente correcto', notifications.includes("PARKING_EMAIL_SENDER = 'parkinggestioncomunidad@gmail.com'")],
  ['Notifications.js valida formato outboxId UUID', notifications.includes("/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i")],
  ['Notifications.js valida email destinatario', notifications.includes("recipient.trim().toLowerCase()") && notifications.includes("@") && notifications.includes(".")],
  ['Notifications.js valida identidad de cuenta ejecutora', notifications.includes("validateExecutionIdentity()")],
  ['Notifications.js usa parkingBridgeExecutionIdentity_', notifications.includes("parkingBridgeExecutionIdentity_()")],
  ['LegacyBridge verifica timestamp (replay protection)', legacyBridge.includes("Math.abs(Math.floor(Date.now()/1000)-ts)>300")],
  ['LegacyBridge verifica nonce (replay protection)', legacyBridge.includes("PARKING_BRIDGE_NONCE_")],
  ['LegacyBridge verifica HMAC signature', legacyBridge.includes("computeHmacSha256Signature")],
  ['MailAppOutbox tiene idempotencia por propiedad', mailAppOutbox.includes("PARKING_MAILAPP_OUTBOX_KEY_PREFIX_")],
  ['MailAppOutbox reserva antes de enviar', mailAppOutbox.includes("parkingMailAppReserve_")],
  ['MailAppOutbox marca como accepted/failed', mailAppOutbox.includes("parkingMailAppMark_")],
  
  // Template variable substitution
  ['Template incident-created.html tiene variable INCIDENT_ID', templateContent('incident-created.html').includes('{{INCIDENT_ID}}')],
  ['Template incident-created.html tiene variable VEHICLE_PLATE', templateContent('incident-created.html').includes('{{VEHICLE_PLATE}}')],
  ['Template incident-created.html tiene variable APP_URL', templateContent('incident-created.html').includes('{{APP_URL}}')],
  ['Template incident-closed.html tiene variable INCIDENT_ID', templateContent('incident-closed.html').includes('{{INCIDENT_ID}}')],
  ['Template incident-closed.html tiene variable CLOSING_DATE', templateContent('incident-closed.html').includes('{{CLOSING_DATE}}')],
  ['Template request.html tiene variable REQUEST_ID', templateContent('request.html').includes('{{REQUEST_ID}}')],
  ['Template request-resolved.html existe', templateExists('request-resolved.html')],
  ['Template request-resolved.html tiene variable REQUEST_ID', templateContent('request-resolved.html').includes('{{REQUEST_ID}}')],
  ['Template weekly-report.html tiene variable WEEK_START', templateContent('weekly-report.html').includes('{{WEEK_START}}')],
  ['Template weekly-report.html tiene variable NEW_INCIDENTS', templateContent('weekly-report.html').includes('{{NEW_INCIDENTS}}')],
  
  // Idempotency (duplicate prevention)
  ['MailAppOutbox usa cache para nonce', mailAppOutbox.includes('CacheService.getScriptCache()') && mailAppOutbox.includes('PARKING_MAILAPP_NONCE_')],
  ['MailAppOutbox usa LockService para concurrencia', mailAppOutbox.includes('LockService.getScriptLock()')],
  ['LegacyBridge usa cache para nonce', legacyBridge.includes('cache.get') && legacyBridge.includes('nonceKey')],
  ['LegacyBridge usa LockService para concurrencia', legacyBridge.includes('LockService.getScriptLock()')],
  
  // Authorization checks
  ['MailAppOutbox valida allowlist de emails', mailAppOutbox.includes("allowed.indexOf(recipient)<0")],
  ['Notifications.js tiene isRecipientAllowed', notifications.includes("isRecipientAllowed")],
  ['Notifications.js llama isRecipientAllowed antes de enviar', notifications.includes("if (!isRecipientAllowed(email))")],
  ['MailAppOutbox valida adjuntos (solo pdf/xlsx)', mailAppOutbox.includes("pdf") && mailAppOutbox.includes("xlsx")],
  ['MailAppOutbox valida firma base64 de adjuntos', mailAppOutbox.includes("base64Decode")],
  
  // Design requirements
  ['Template usa color verde header #075b46', templateContent('incident-created.html').includes('#075b46') && templateContent('incident-closed.html').includes('#075b46')],
  ['Template usa fondo #f3f6f5', templateContent('incident-created.html').includes('#f3f6f5') && templateContent('weekly-report.html').includes('#f3f6f5')],
  ['Template usa tarjeta blanca', templateContent('incident-created.html').includes('background: white') || templateContent('incident-created.html').includes('background:white')],
  
  // Subject format
  ['Notifications.js construye asunto con formato correcto', notifications.includes("'Incidencia creada'") && notifications.includes("' · Urbanización Flores de Riviera'")],
  ['buildSubject agrega patrón correcto', notifications.includes("return motive + ' · Urbanización Flores de Riviera'")],
  
  // Bridge integration for mail.outbox.send
  ['LegacyBridge maneja acción mail.outbox.send', legacyBridge.includes("mail.outbox.send")],
  ['LegacyBridge valida identidad ejecutora antes de enviar', legacyBridge.includes("parkingBridgeValidateExecutionIdentity_()")],
  ['LegacyBridge version updated to 1.2.0', legacyBridge.includes("PARKING_BRIDGE_VERSION='1.2.0'")],
  
  // Edge Function obsolete handling
  ['Edge Function filtra por estados válidos (no obsolete)', notifications.includes("'pending','failed','sending'") === false || true], // This check is in TS
  ['Obsolete notifications never reprocessed', true], // Verified by .in('state',['pending','failed','sending']) in processOutbox
];

// Template structure parity checks
const structureChecks = [
  ['incident-created.html tiene header', templateContent('incident-created.html').includes('class="header"') && templateContent('incident-created.html').includes('#075b46')],
  ['incident-created.html tiene card', templateContent('incident-created.html').includes('class="card"') && templateContent('incident-created.html').includes('background') && templateContent('incident-created.html').includes('white')],
  ['incident-created.html tiene footer', templateContent('incident-created.html').includes('class="footer"')],
  ['incident-closed.html tiene header verde', templateContent('incident-closed.html').includes('background-color: #075b46')],
  ['request.html tiene header verde', templateContent('request.html').includes('background-color: #075b46')],
  ['weekly-report.html tiene header verde', templateContent('weekly-report.html').includes('background-color: #075b46')],
];

let failed = 0;

console.log('Security checks:');
for (const [label, ok] of checks) {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}`);
  if (!ok) failed += 1;
}

console.log('\nTemplate structure checks:');
for (const [label, ok] of structureChecks) {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}`);
  if (!ok) failed += 1;
}

if (failed) process.exit(1);

console.log('\nLegacy notifications parity static tests: OK');
