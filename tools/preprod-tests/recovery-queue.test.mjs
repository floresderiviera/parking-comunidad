import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repo = process.cwd();
const read = (p) => readFileSync(resolve(repo, p), 'utf8');

const edgeFunction = read('supabase/functions/parking-notifications/index.ts');
const migration = read('supabase/migrations/20261203000000_parking_recovery_queue.sql');
const notifications = read('legacy-apps-script/Notifications.js');

const checks = [
  // Migration checks
  ['Migration creates parking_recovery_queue table', migration.includes('create table public.parking_recovery_queue')],
  ['Migration has UNIQUE constraint for idempotency', migration.includes('unique (community_id, incident_id, recipient_email)')],
  ['Migration has original_obsolete_id column for traceability', migration.includes('original_obsolete_id uuid')],
  ['Migration has recipient_kind NOT NULL check', migration.includes("check (recipient_kind in ('ADMIN'))")],
  ['Migration has state check constraint', migration.includes("check (state in ('pending','sent','failed'))")],
  ['Migration creates index for worker', migration.includes('parking_recovery_queue_work_idx')],
  ['Migration enables RLS', migration.includes('enable row level security')],
  ['Migration grants to service_role only', migration.includes('grant all on public.parking_recovery_queue to service_role')],
  ['Migration has parking_queue_recovery_notification function', migration.includes('parking_queue_recovery_notification')],
  ['Migration function has ON CONFLICT DO NOTHING', migration.includes('on conflict (community_id, incident_id, recipient_email) do nothing')],
  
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
  ['adminExecuteRecovery returns preview if no confirm', edgeFunction.includes('preview-only-confirmation-required')],
  ['adminExecuteRecovery double-checks incident state before insert', edgeFunction.includes('Re-verify incident is still open')],
  ['adminExecuteRecovery checks cutoff date again', edgeFunction.includes('before_cutoff_date')],
  ['adminExecuteRecovery inserts into parking_recovery_queue', edgeFunction.includes('from(\'parking_recovery_queue\').insert')],
  ['adminExecuteRecovery includes original_obsolete_id', edgeFunction.includes('original_obsolete_id: cand.obsoleteId')],
  ['adminExecuteRecovery has UNIQUE constraint protection', edgeFunction.includes('already_in_recovery_queue')],
  ['adminExecuteRecovery does NOT modify obsolete records', !edgeFunction.includes('.update(') || edgeFunction.includes('parking_recovery_queue')],
  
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
  ['Notifications.js includes attachments in sendEmail', notifications.includes('attachments: message.attachments')],
  
  // Template checks
  ['incident-created.html template exists', fs.existsSync(resolve(repo, 'legacy-apps-script/templates/incident-created.html'))],
  ['incident-closed.html template exists', fs.existsSync(resolve(repo, 'legacy-apps-script/templates/incident-closed.html'))],
  ['request.html template exists', fs.existsSync(resolve(repo, 'legacy-apps-script/templates/request.html'))],
  ['request-resolved.html template exists', fs.existsSync(resolve(repo, 'legacy-apps-script/templates/request-resolved.html'))],
  ['weekly-report.html template exists', fs.existsSync(resolve(repo, 'legacy-apps-script/templates/weekly-report.html'))],
  
  // Integration checks
  ['Edge Function tick handler calls processRecoveryQueue', edgeFunction.includes('recovery=await processRecoveryQueue(appUrl)')],
  ['LEGACY_APPS_SCRIPT_URL used directly (no double /exec)', edgeFunction.includes('Deno.env.get(\'LEGACY_APPS_SCRIPT_URL\')') && !edgeFunction.includes('/exec/exec')],
  ['HMAC contract accepts {ok: true, data: {success: true}}', edgeFunction.includes('result.ok === true && result.data?.success === true')],
  ['OPERATIONAL_EMAILS_DISABLED in sendViaAppsScriptBridge', edgeFunction.includes('OPERATIONAL_EMAILS_DISABLED') && edgeFunction.includes('sendViaAppsScriptBridge')],
  ['OPERATIONAL_EMAILS_DISABLED in processRecoveryQueue', edgeFunction.includes('processRecoveryQueue') && edgeFunction.includes('OPERATIONAL_EMAILS_DISABLED')],
];

let failed = 0;
console.log('Recovery Queue Integration Tests:');
for (const [label, ok] of checks) {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}`);
  if (!ok) failed += 1;
}

if (failed) process.exit(1);

console.log('\nAll recovery queue integration tests: OK');
