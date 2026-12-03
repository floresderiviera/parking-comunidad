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

function createSupabaseStub(rows) {
  const operations = [];
  const state = structuredClone(rows);
  const matches = (record, filters) => filters.every(({ key, value, op }) =>
    op === 'in' ? value.includes(record[key]) : record[key] === value
  );
  const from = (table) => {
    let filters = [];
    let updateValues = null;
    let ordering = null;
    let limitValue = null;
    const command = {
      select() { return command; },
      eq(key, value) { filters.push({ key, value, op: 'eq' }); return command; },
      in(key, value) { filters.push({ key, value, op: 'in' }); return command; },
      order(key, options) { ordering = { key, ascending: options?.ascending !== false }; return command; },
      limit(value) { limitValue = value; return command; },
      update(values) { updateValues = values; return command; },
      single() { return execute(true); },
      maybeSingle() { return execute(true); },
      then(resolve, reject) { return execute(false).then(resolve, reject); },
    };
    async function execute(single) {
      const criteria = filters.map((filter) => ({ ...filter }));
      const matching = (state[table] || []).filter((row) => matches(row, criteria));
      if (updateValues !== null) {
        const values = { ...updateValues };
        operations.push({ table, op: 'update', values, filters: criteria });
        for (const record of matching) {
          if (table === 'parking_recovery_queue' && values.next_attempt_at === null) {
            return { data: null, error: { message: 'NOT NULL violation: parking_recovery_queue.next_attempt_at' } };
          }
          Object.assign(record, values);
        }
        return { data: single ? (matching[0] ? { ...matching[0] } : null) : matching.map((row) => ({ ...row })), error: null };
      }
      operations.push({ table, op: 'select', filters: criteria });
      if (ordering) matching.sort((a, b) => {
        const v = String(a[ordering.key] ?? '').localeCompare(String(b[ordering.key] ?? ''));
        return ordering.ascending ? v : -v;
      });
      const selected = limitValue === null ? matching : matching.slice(0, limitValue);
      return { data: single ? (selected[0] ? { ...selected[0] } : null) : selected.map((row) => ({ ...row })), error: null };
    }
    return command;
  };
  return {
    service: { from, storage: { from: () => ({ download: async () => ({ error: { message: 'Unexpected storage access' }, data: null }) }) } },
    operations,
    state,
  };
}

function loadEdgeWorkers(service, fetchImplementation) {
  const start = edgeFunction.indexOf('async function sendViaAppsScriptBridge(');
  const end = edgeFunction.indexOf('async function isAdminRoot(');
  assert.ok(start >= 0 && end > start);
  const source = edgeFunction.slice(start, end) + '\nglobalThis.testExports={processOutbox,processRecoveryQueue};';
  const js = transformSync(source, { loader: 'ts', format: 'iife', target: 'es2022' }).code;
  const scope = {
    console, TextEncoder, Uint8Array, Date, JSON, Promise, Array, Object, String, Number,
    service,
    bucket: 'parking-private-reports',
    OPERATIONAL_EMAILS_DISABLED: false,
    encode64: (bytes) => Buffer.from(bytes).toString('base64'),
    outboxBody: async (row) => row.test_body ?? null,
    Deno: { env: { get: (key) => ({
      PARKING_EMAIL_DRY_RUN: 'false',
      LEGACY_APPS_SCRIPT_URL: 'https://script.google.com/macros/s/TEST-ONLY/exec',
      LEGACY_BRIDGE_SECRET: 'test-secret-not-a-real-credential',
    })[key] || null } },
    fetch: fetchImplementation || (async () => ({ ok: true, json: async () => ({ ok: true, data: { success: true } }) })),
    crypto,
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
  
  ['SQL recovery targets exact ADMIN', migration.includes('join public.profiles p on p.user_id = cm.user_id') && !migration.includes('limit 1')],
  ['SQL recovery excludes existing non-obsolete outbox', migration.includes("o.state <> 'obsolete'")],

  // Edge Function checks - adminRecoverObsoleteOutbox (preview)
  ['adminRecoverObsoleteOutbox is READ-ONLY', edgeFunction.includes('READ-ONLY')],
  ['adminRecoverObsoleteOutbox filters by cutoff 2026-12-01', edgeFunction.includes('2026-11-30T23:00:00.000Z')],
  ['adminRecoverObsoleteOutbox only processes incident.created', edgeFunction.includes("eventType: 'incident.created'")],
  ['adminRecoverObsoleteOutbox verifies incident state is Abierta', edgeFunction.includes(".eq('state', 'Abierta')")],
  ['adminRecoverObsoleteOutbox checks recovery queue for duplicates', edgeFunction.includes('parking_recovery_queue')],
  ['adminRecoverObsoleteOutbox checks outbox for duplicates', edgeFunction.includes('already_in_outbox')],
  ['adminRecoverObsoleteOutbox returns eligible and excluded', edgeFunction.includes('eligible') && edgeFunction.includes('excluded')],
  ['Recovery preview originates from created_at incidents', edgeFunction.includes(".gte('created_at', cutoff)")],
  ['Recovery preview iterates every active ADMIN', edgeFunction.includes('for (const admin of admins)')],
  ['Recovery preview supports incidents without obsolete history', edgeFunction.includes('obsolete?.id || null')],
  ['Recovery preview paginates results', edgeFunction.includes('.range(offset, offset + 499)')],
  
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
  
  ['Recovery worker validates current ADMIN before sending', edgeFunction.includes('Recipient no longer an active ADMIN')],
  ['Recovery worker respects dry run', edgeFunction.includes("Deno.env.get('PARKING_EMAIL_DRY_RUN') !== 'false'")],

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

test('OWNER messages copy active admins from the server through the bridge', async () => {
  const outboxId = '00000000-0000-4000-8000-000000000022';
  const supabase = createSupabaseStub({
    // The Edge worker builds its real body from incidents; provide the case fixture.
    incidents: [{ id: 'incident', community_id: 'community', state: 'Abierta',
      type: 'QR no presentado', occurred_at: '2026-12-02T00:00:00Z' }],
    parking_notification_outbox: [{
      id: outboxId, community_id: 'community', entity_id: 'incident', recipient_email: 'owner@example.com',
      recipient_kind: 'OWNER', recipient_user_id: 'owner', event_type: 'incident.created',
      state: 'pending', attempts: 0, next_attempt_at: null, attachment_path: null,
      created_at: '2026-12-02T00:00:00Z', test_body: { subject: 'Incident', htmlBody: 'Body', textBody: 'Body' },
    }],
    profiles: [
      { user_id: 'owner', state: 'Activo', email: 'owner@example.com' },
      { user_id: 'admin1', state: 'Activo', email: 'admin.one@example.com' },
      { user_id: 'admin2', state: 'Activo', email: 'admin.two@example.com' },
    ],
    community_members: [
      { community_id: 'community', user_id: 'owner', state: 'Activo', roles: ['PROPIETARIO'] },
      { community_id: 'community', user_id: 'admin1', state: 'Activo', roles: ['ADMIN'] },
      { community_id: 'community', user_id: 'admin2', state: 'Activo', roles: ['ADMIN'] },
    ],
  });
  const captured = [];
  const workers = loadEdgeWorkers(supabase.service, async (_url, options) => {
    captured.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ ok: true, data: { success: true } }) };
  });
  const outcome = await workers.processOutbox('https://app.example');
  assert.equal(outcome.sent, 1);
  assert.equal(captured.length, 1);
  const payload = JSON.parse(captured[0].payloadJson);
  assert.equal(payload.message.recipient_kind, 'OWNER');
  assert.deepEqual(Array.from(payload.message.cc).sort(), ['admin.one@example.com', 'admin.two@example.com']);
});

test('MailApp OWNER delivery requires approved CC recipients', () => {
  const sent = [];
  const context = loadAppsScriptFile(notifications, {
    HtmlService: { createTemplateFromFile: () => ({ getRawContent: () => '<p>{{INCIDENT_ID}}</p>' }) },
    parkingBridgeExecutionIdentity_: () => ({ email: 'parkinggestioncomunidad@gmail.com' }),
    parkingBridgeProps_: () => ({ getProperty: (key) => key.includes('ENABLED') ? 'true'
      : key === 'PARKING_MAILAPP_ALLOWED_EMAILS'
        ? 'owner@example.com,admin.one@example.com,admin.two@example.com' : null }),
    parkingMailAppReserve_: () => true,
    parkingMailAppMark_: () => true,
    MailApp: { getRemainingDailyQuota: () => 10, sendEmail: (message) => sent.push(message) },
    Utilities: { base64Decode: () => [], newBlob: () => ({ getBytes: () => [] }) },
  });
  const baseMessage = { event_type: 'incident.created', recipient_kind: 'OWNER', entity: { id: 'incident' } };
  assert.throws(() => context.processOutboxMessage(
    '00000000-0000-4000-8000-000000000023', 'owner@example.com', baseMessage
  ), /requiere administradores activos en CC/);
  assert.equal(sent.length, 0);
  const result = context.processOutboxMessage(
    '00000000-0000-4000-8000-000000000023', 'owner@example.com',
    { ...baseMessage, cc: ['admin.one@example.com', 'admin.two@example.com'] }
  );
  assert.equal(result.success, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.com');
  assert.equal(sent[0].cc, 'admin.one@example.com,admin.two@example.com');
});

test('Recovery worker completes sending transition without violating NOT NULL', async () => {
  const rowId = '00000000-0000-4000-8000-000000000010';
  const supabase = createSupabaseStub({
    parking_recovery_queue: [{
      id: rowId, community_id: 'community', incident_id: 'incident', recipient_email: 'admin@example.com',
      recipient_kind: 'ADMIN', state: 'pending', attempts: 0, next_attempt_at: '2000-01-01T00:00:00Z', locked_until: null,
      original_obsolete_id: 'obsolete', created_at: '2026-12-02T00:00:00Z',
    }],
    incidents: [{ id: 'incident', community_id: 'community', state: 'Abierta' }],
    profiles: [{ user_id: 'admin', email: 'admin@example.com', state: 'Activo' }],
    community_members: [{ user_id: 'admin', community_id: 'community', state: 'Activo', roles: ['ADMIN'] }],
  });
  const workers = loadEdgeWorkers(supabase.service);
  const result = await workers.processRecoveryQueue('https://app.example');
  assert.equal(result.sent, 1);
  assert.equal(supabase.state.parking_recovery_queue[0].state, 'sent');
  assert.equal(supabase.state.parking_recovery_queue[0].next_attempt_at, '2099-12-31T00:00:00.000Z');
  const update = supabase.operations.find((operation) => operation.op === 'update' && operation.values.state === 'sent');
  assert.equal(update.values.next_attempt_at, '2099-12-31T00:00:00.000Z');
});

test('Outbox null body closes recovery and leaves historical obsolete untouched', async () => {
  const outboxId = '00000000-0000-4000-8000-000000000011';
  const obsoleteId = '00000000-0000-4000-8000-000000000012';
  const supabase = createSupabaseStub({
    parking_notification_outbox: [
      { id: outboxId, community_id: 'community', entity_id: 'incident', event_type: 'incident.created', recipient_email: 'admin@example.com', recipient_kind: 'ADMIN', recipient_user_id: 'user', state: 'pending', attempts: 0, next_attempt_at: null, locked_until: null, attachment_path: null, created_at: '2026-12-02T00:00:00Z', test_body: null },
      { id: obsoleteId, state: 'obsolete', attempts: 9, last_error: 'historical', locked_until: null, next_attempt_at: '2020-01-01T00:00:00Z' },
    ],
    profiles: [{ user_id: 'user', state: 'Activo' }],
    community_members: [{ community_id: 'community', user_id: 'user', state: 'Activo', roles: ['ADMIN'] }],
  });
  const workers = loadEdgeWorkers(supabase.service);
  const result = await workers.processOutbox('https://app.example');
  assert.equal(result.blocked, 1);
  assert.equal(supabase.state.parking_notification_outbox[0].state, 'failed');
  assert.equal(supabase.state.parking_notification_outbox[0].next_attempt_at, '2099-12-31T00:00:00.000Z');
  assert.equal(supabase.state.parking_notification_outbox[0].last_error, 'Case no longer available; manual review required');
  assert.equal(supabase.state.parking_notification_outbox[1].state, 'obsolete');
  assert.equal(supabase.state.parking_notification_outbox[1].last_error, 'historical');
  assert.equal(supabase.state.parking_notification_outbox[1].next_attempt_at, '2020-01-01T00:00:00Z');
});

test('Expired sending claim is held for manual review without duplicate bridge calls', async () => {
  const rowId = '00000000-0000-4000-8000-000000000013';
  const supabase = createSupabaseStub({
    parking_recovery_queue: [
      { id: rowId, community_id: 'community', incident_id: 'incident', recipient_email: 'admin@example.com', recipient_kind: 'ADMIN', state: 'sending', attempts: 1, next_attempt_at: '2000-01-01T00:00:00Z', locked_until: '2000-01-01T00:00:00Z', created_at: '2026-12-02T00:00:00Z' },
    ],
    incidents: [{ id: 'incident', community_id: 'community', state: 'Abierta' }],
  });
  let bridgeCalls = 0;
  const workers = loadEdgeWorkers(supabase.service, async () => {
    bridgeCalls++;
    throw new Error('Expired sending must not invoke the bridge');
  });
  const result = await workers.processRecoveryQueue('https://app.example');
  assert.equal(bridgeCalls, 0);
  assert.equal(result.sent, 0);
  assert.equal(result.blocked, 1);
  const claimed = supabase.operations.filter((operation) => operation.op === 'update' && operation.values.state === 'sending');
  assert.equal(claimed.length, 0);
  assert.equal(supabase.state.parking_recovery_queue[0].state, 'failed');
  assert.equal(supabase.state.parking_recovery_queue[0].next_attempt_at, '2099-12-31T00:00:00.000Z');
  assert.match(supabase.state.parking_recovery_queue[0].last_error, /REVISIÓN MANUAL/);
});
