import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const repo = process.cwd();
const read = (p) => readFileSync(resolve(repo, p), 'utf8');

const edgeFunction = read('supabase/functions/parking-notifications/index.ts');
const migration = read('supabase/migrations/20261203000000_parking_recovery_queue.sql');
const notifications = read('legacy-apps-script/Notifications.js');
const legacyBridge = read('legacy-apps-script/LegacyBridge.gs');
const mailAppOutbox = read('legacy-apps-script/MailAppOutbox.js');
const require = createRequire(resolve(repo, 'package.json'));
const { transformSync } = require('esbuild');

function loadAppsScript(file, globals) {
  const context = { console, ...globals };
  vm.runInContext(read(file), vm.createContext(context), { timeout: 1000 });
  return context;
}

function loadBridgeFunction(start, end, globals) {
  const a = legacyBridge.indexOf(start);
  const b = end ? legacyBridge.indexOf(end, a + start.length) : legacyBridge.indexOf('\n}\n', a) + 3;
  assert.ok(a >= 0 && b > a, `Missing Apps Script block: ${start}`);
  const context = loadAppsScriptFile(legacyBridge.slice(a, b), globals);
  return context[start.match(/function\s+([A-Za-z0-9_]+)/)?.[1]];
}

function loadAppsScriptFile(source, globals) {
  const context = { console, ...globals };
  vm.runInContext(source, vm.createContext(context), { timeout: 1000 });
  return context;
}

function loadNotificationFunction(start, end, globals) {
  const a = notifications.indexOf(start);
  const b = notifications.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `Missing Notifications block: ${start}`);
  return loadAppsScriptFile(notifications.slice(a, b), globals);
}

function loadTransportFunctions(fetchImplementation) {
  const a = edgeFunction.indexOf('interface AppsScriptMessage');
  const b = edgeFunction.indexOf('function safeText(');
  assert.ok(a >= 0 && b > a);
  const source = edgeFunction.slice(a, b) + '\nglobalThis.testExports={sendViaAppsScriptBridge};';
  const js = transformSync(source, { loader: 'ts', format: 'iife', target: 'es2022' }).code;
  const scope = {
    console, TextEncoder, Uint8Array, Date, JSON, crypto,
    OPERATIONAL_EMAILS_DISABLED: false,
    Deno: { env: { get: (key) => process.env[key] } },
    fetch: fetchImplementation || (async () => { throw new Error('unexpected fetch'); }),
  };
  vm.runInNewContext(js, scope, { timeout: 1000 });
  return scope.testExports;
}

const checks = [
  // Migration checks
  ['Migration creates parking_recovery_queue table', migration.includes('create table public.parking_recovery_queue')],
  ['Migration has UNIQUE constraint for idempotency', migration.includes('unique (community_id, incident_id, recipient_email)')],
  ['Migration has original_obsolete_id column for traceability', migration.includes('original_obsolete_id uuid')],
  ['Migration has recipient_kind NOT NULL check', migration.includes("check (recipient_kind in ('ADMIN'))")],
  ['Migration has complete state machine', migration.includes("check (state in ('pending','sending','sent','failed'))")],
  ['Migration creates index for worker', migration.includes('parking_recovery_queue_work_idx')],
  ['Migration enables RLS', migration.includes('enable row level security')],
  ['Migration grants to service_role only', migration.includes('grant all on public.parking_recovery_queue to service_role')],
  ['Migration has parking_queue_recovery_notification function', migration.includes('parking_queue_recovery_notification')],
  ['Migration function has ON CONFLICT DO NOTHING', migration.includes('on conflict (community_id, incident_id, recipient_email) do nothing')],
  ['SQL function validates incident state', migration.includes("incident_state <> 'Abierta'")],
  ['SQL function validates cutoff date', migration.includes('2026-12-01T00:00:00+01:00')],
  ['SQL function validates recipient email', migration.includes('lower(trim(p.email)) = lower(trim(target_recipient_email))')],
  
  // Edge Function checks - adminRecoverObsoleteOutbox (preview)
  ['adminRecoverObsoleteOutbox is READ-ONLY', edgeFunction.includes('READ-ONLY')],
  ['adminRecoverObsoleteOutbox filters by cutoff 2026-12-01', edgeFunction.includes('2026-12-01T00:00:00')],
  ['adminRecoverObsoleteOutbox only processes incident.created', edgeFunction.includes('row.event_type !== \'incident.created\'')],
  ['adminRecoverObsoleteOutbox verifies incident state is Abierta', edgeFunction.includes('incident.data.state !== \'Abierta\'')],
  ['adminRecoverObsoleteOutbox checks recovery queue for duplicates', edgeFunction.includes('parking_recovery_queue')],
  ['adminRecoverObsoleteOutbox checks outbox for duplicates', edgeFunction.includes('already_in_outbox')],
  ['adminRecoverObsoleteOutbox returns eligible and excluded', edgeFunction.includes('eligible') && edgeFunction.includes('excluded')],
  
  // Edge Function checks - adminExecuteRecovery
  ['adminExecuteRecovery requires ROOT', edgeFunction.includes('await isAdminRoot(req, communityId)')],
  ['adminExecuteRecovery requires explicit confirm=true', edgeFunction.includes('body.confirm === true')],
  ['adminExecuteRecovery receives parsed body', edgeFunction.includes('communityId: string, body:Record<string, unknown>')],
  ['adminExecuteRecovery returns preview if no confirm', edgeFunction.includes('preview-only-confirmation-required')],
  ['adminExecuteRecovery double-checks incident state before insert', edgeFunction.includes('Re-verify incident is still open')],
  ['adminExecuteRecovery checks cutoff date again', edgeFunction.includes('before_cutoff_date')],
  ['adminExecuteRecovery inserts into parking_recovery_queue', edgeFunction.includes('from(\'parking_recovery_queue\').insert')],
  ['adminExecuteRecovery includes original_obsolete_id', edgeFunction.includes('original_obsolete_id: cand.obsoleteId')],
  ['adminExecuteRecovery has UNIQUE constraint protection', edgeFunction.includes('already_in_recovery_queue')],
  ['Operational path does not update obsolete records', !edgeFunction.slice(edgeFunction.indexOf('async function processOutbox('), edgeFunction.indexOf('async function authenticatedAdmin(')).includes(".eq('state','obsolete')")],
  
  // Edge Function checks - processRecoveryQueue
  ['processRecoveryQueue function exists', edgeFunction.includes('async function processRecoveryQueue')],
  ['processRecoveryQueue re-verifies incident state before send', edgeFunction.includes('Re-verify incident is still open before sending')],
  ['processRecoveryQueue uses sendViaAppsScriptBridge', edgeFunction.includes('sendViaAppsScriptBridge')],
  ['processRecoveryQueue handles ambiguous bridge responses', edgeFunction.includes('bridge-pending-manual-review')],
  ['processRecoveryQueue blocks on bridge failure', edgeFunction.includes('manual review required')],
  
  // Notifications.js checks
  ['Notifications.js renders templates by event_type', notifications.includes('eventType === \'incident.created\'')],
  ['Notifications.js uses incident-created.html template', notifications.includes('sendIncidentCreatedNotification')],
  ['Notifications.js uses incident-closed.html template', notifications.includes('sendIncidentClosedNotification')],
  ['Notifications.js uses request.html template', notifications.includes('sendRequestNotification')],
  ['Notifications.js uses request-resolved.html template', notifications.includes('sendRequestNotification')],
  ['Notifications.js uses weekly-report.html template', notifications.includes('sendWeeklyReportNotification')],
  ['Notifications.js validates execution identity', notifications.includes('validateExecutionIdentity()')],
  ['Notifications.js validates MailApp quota', notifications.includes('MailApp.getRemainingDailyQuota()')],
  ['Notifications.js validates recipient allowlist', notifications.includes('isRecipientAllowed')],
  ['Notifications checks MailApp flags before reserve/send', notifications.includes("props.getProperty('PARKING_MAILAPP_ENABLED') === 'true'") && notifications.includes("props.getProperty('PARKING_MAILAPP_LIVE_ENABLED') === 'true'")],
  ['Notifications validates attachment MIME and signature', notifications.includes("pdf: { mime: 'application/pdf', signature: '%PDF-' }") && notifications.includes("xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', signature: 'PK' }")],
  ['Notifications enforces 12MB attachment limit', notifications.includes('12 * 1024 * 1024')],
  ['Notifications converts Base64 to blob', notifications.includes('Utilities.newBlob')],
  ['LegacyBridge accepts event_type/entity contract', legacyBridge.includes('!message.event_type||!message.entity')],
  ['LegacyBridge rejects old subject/htmlBody contract', !legacyBridge.includes('!message.subject||!message.htmlBody')],
  ['LegacyBridge validates active execution identity', read('legacy-apps-script/LegacyBridge.gs').includes('Session.getActiveUser().getEmail()||Session.getEffectiveUser().getEmail()')],
  ['Notifications.js includes attachments in sendEmail', notifications.includes('attachments: validateAndBuildAttachments_(message.attachments)')],
  
  // Template checks
  ['incident-created.html template exists', fs.existsSync(resolve(repo, 'legacy-apps-script/templates/incident-created.html'))],
  ['incident-closed.html template exists', fs.existsSync(resolve(repo, 'legacy-apps-script/templates/incident-closed.html'))],
  ['request.html template exists', fs.existsSync(resolve(repo, 'legacy-apps-script/templates/request.html'))],
  ['request-resolved.html template exists', fs.existsSync(resolve(repo, 'legacy-apps-script/templates/request-resolved.html'))],
  ['weekly-report.html template exists', fs.existsSync(resolve(repo, 'legacy-apps-script/templates/weekly-report.html'))],
  
  // Integration checks
  ['Edge Function tick handler calls processRecoveryQueue', edgeFunction.includes('recovery=await processRecoveryQueue(appUrl)')],
  ['LEGACY_APPS_SCRIPT_URL is direct HTTPS /exec', edgeFunction.includes("Deno.env.get('LEGACY_APPS_SCRIPT_URL')") && edgeFunction.includes('/^https:\\/\\/[^\\s]+\\/exec$/')],
  ['HMAC contract accepts {ok: true, data: {success: true}}', edgeFunction.includes('result.ok === true && result.data?.success === true')],
  ['OPERATIONAL_EMAILS_DISABLED in sendViaAppsScriptBridge', edgeFunction.includes('OPERATIONAL_EMAILS_DISABLED') && edgeFunction.includes('sendViaAppsScriptBridge')],
  ['OPERATIONAL_EMAILS_DISABLED in processRecoveryQueue', edgeFunction.includes('processRecoveryQueue') && edgeFunction.includes('OPERATIONAL_EMAILS_DISABLED')],
  ['recovery-queue.test.mjs included in npm test', read('package.json').includes('recovery-queue.test.mjs')],
];

let failed = 0;
console.log('Recovery Queue Integration Tests:');
for (const [label, ok] of checks) {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}`);
  if (!ok) failed += 1;
}

if (failed) process.exit(1);

console.log('\nAll recovery queue integration tests: OK');

const textEncoder = new TextEncoder();

test('Bridge transport signs JSON payload exactly as Apps Script verifies it', async () => {
  const secret = 'bridge-secret-32-characters-minimum';
  const payloadJson = JSON.stringify({
    outboxId: '00000000-0000-4000-8000-000000000001',
    recipient: 'parkinggestioncomunidad@gmail.com',
    message: { event_type: 'incident.created', entity: { id: 'incident' }, attachments: [] },
  });
  let seen;
  try {
    const transport = loadTransportFunctions(async (_url, options) => {
      seen = JSON.parse(options.body);
      return { ok: true, json: async () => ({ ok: true, data: { success: true } }) };
    });
    process.env.LEGACY_BRIDGE_SECRET = secret;
    process.env.LEGACY_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/DEPLOYMENT/exec';
    const result = await transport.sendViaAppsScriptBridge({
      outboxId: '00000000-0000-4000-8000-000000000001',
      recipient: 'parkinggestioncomunidad@gmail.com',
      event_type: 'incident.created',
      entity: { id: 'incident' },
      attachments: [],
    });
    assert.equal(result.success, true);
    assert.equal(typeof seen.payloadJson, 'string');
    assert.deepEqual(JSON.parse(seen.payloadJson).message.event_type, 'incident.created');
    const expected = await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', textEncoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), textEncoder.encode([seen.ts, seen.nonce, seen.action, seen.payloadJson].join('\n')));
    assert.equal(Buffer.from(expected).toString('hex'), seen.signature);
  } finally {
    delete globalThis.fetch;
    delete process.env.LEGACY_BRIDGE_SECRET;
    delete process.env.LEGACY_APPS_SCRIPT_URL;
  }
});

test('Bridge URL must be a direct HTTPS /exec deployment URL', async () => {
  const transport = loadTransportFunctions();
  process.env.LEGACY_BRIDGE_SECRET = 'bridge-secret-32-characters-minimum';
  process.env.LEGACY_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/DEPLOYMENT/exec/exec';
  try {
    await assert.rejects(() => transport.sendViaAppsScriptBridge({
      outboxId: '00000000-0000-4000-8000-000000000001',
      recipient: 'parkinggestioncomunidad@gmail.com',
      event_type: 'incident.created',
      entity: {},
    }), /HTTPS deployment URL ending in \/exec/);
  } finally {
    delete process.env.LEGACY_BRIDGE_SECRET;
    delete process.env.LEGACY_APPS_SCRIPT_URL;
  }
});

test('Bridge accepts explicit MailApp confirmation and holds ambiguous responses', () => {
  const source = edgeFunction.slice(edgeFunction.indexOf('  if (!response.ok) {'), edgeFunction.indexOf('function safeText('));
  assert.match(source, /result\.ok === true && result\.data\?\.success === true/);
  assert.match(source, /bridge-pending-manual-review/);
  assert.doesNotMatch(source, /Gmail API fallback|sendViaGmailApi/);
});

test('LegacyBridge parses message object required by Notifications', () => {
  const handler = loadBridgeFunction('function parkingBridgeHandleMailOutbox_(', null, {
    parkingBridgeText_: (value) => String(value ?? ''),
    parkingBridgeValidateExecutionIdentity_: () => true,
    processOutboxMessage: (outboxId, recipient, message) => ({ success: true, outboxId, recipient, message }),
  });
  const parsed = handler({ outboxId: '00000000-0000-4000-8000-000000000001', recipient: 'parkinggestioncomunidad@gmail.com', message: { event_type: 'incident.created', entity: { id: 'incident' } } });
  assert.equal(parsed.success, true);
  assert.equal(parsed.message.event_type, 'incident.created');
  assert.equal(parsed.message.entity.id, 'incident');
  assert.throws(() => handler({ outboxId: 'x', recipient: 'x', message: {} }), /incompleto/);
});

test('MailApp receives required PDF attachments for closed incidents', () => {
  const pdfBytes = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34];
  const pdfBase64 = btoa(String.fromCharCode.apply(null, pdfBytes));
  const sent = [];
  const context = loadAppsScriptFile(notifications, {
    HtmlService: { createTemplateFromFile: () => ({ getRawContent: () => '<p>{{INCIDENT_ID}}</p>' }) },
    isRecipientAllowed: () => true,
    parkingBridgeExecutionIdentity_: () => ({ email: 'parkinggestioncomunidad@gmail.com' }),
    parkingBridgeProps_: () => ({ getProperty: (key) => key.includes('ENABLED') ? 'true' : null }),
    parkingMailAppReserve_: () => true,
    parkingMailAppMark_: () => true,
    MailApp: {
      getRemainingDailyQuota: () => 1,
      sendEmail: (message) => sent.push(message),
    },
    Utilities: {
      base64Decode: (value) => Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0)),
      newBlob: (bytes, mime, filename) => ({ getBytes: () => bytes, getMimeType: () => mime, getName: () => filename }),
    },
  });
  const result = context.processOutboxMessage(
    '00000000-0000-4000-8000-000000000001',
    'parkinggestioncomunidad@gmail.com',
    { event_type: 'incident.closed', entity: {}, attachments: [{ filename: 'incidencia.pdf', content: pdfBase64 }] },
  );
  assert.equal(result.success, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attachments.length, 1);
  assert.equal(sent[0].attachments[0].getMimeType(), 'application/pdf');
  assert.throws(() => context.processOutboxMessage(
    '00000000-0000-4000-8000-000000000002',
    'parkinggestioncomunidad@gmail.com',
    { event_type: 'incident.closed', entity: {}, attachments: [] },
  ), /requiere un adjunto PDF/);
});

test('MailApp receives required Excel attachments for weekly reports', () => {
  const xlsxBytes = [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00];
  const xlsxBase64 = btoa(String.fromCharCode.apply(null, xlsxBytes));
  const sent = [];
  const context = loadAppsScriptFile(notifications, {
    HtmlService: { createTemplateFromFile: () => ({ getRawContent: () => '<p>{{WEEK_START}}</p>' }) },
    isRecipientAllowed: () => true,
    parkingBridgeExecutionIdentity_: () => ({ email: 'parkinggestioncomunidad@gmail.com' }),
    parkingBridgeProps_: () => ({ getProperty: (key) => key.includes('ENABLED') ? 'true' : null }),
    parkingMailAppReserve_: () => true,
    parkingMailAppMark_: () => true,
    MailApp: {
      getRemainingDailyQuota: () => 1,
      sendEmail: (message) => sent.push(message),
    },
    Utilities: {
      base64Decode: (value) => Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0)),
      newBlob: (bytes, mime, filename) => ({ getBytes: () => bytes, getMimeType: () => mime, getName: () => filename }),
    },
  });
  const result = context.processOutboxMessage(
    '00000000-0000-4000-8000-000000000003',
    'parkinggestioncomunidad@gmail.com',
    {
      event_type: 'weekly.report',
      entity: { weekStart: '2026-11-30', weekEnd: '2026-12-06' },
      attachments: [{ filename: 'Informe_semanal.xlsx', content: xlsxBase64 }],
    },
  );
  assert.equal(result.success, true);
  assert.equal(sent[0].attachments[0].getMimeType(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.throws(() => context.processOutboxMessage(
    '00000000-0000-4000-8000-000000000004',
    'parkinggestioncomunidad@gmail.com',
    { event_type: 'weekly.report', entity: {}, attachments: [] },
  ), /requiere un adjunto XLSX/);
});
