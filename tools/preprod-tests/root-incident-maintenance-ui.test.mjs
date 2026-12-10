import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const admin=fs.readFileSync(new URL('../../assets/js/admin/incidents.js',import.meta.url),'utf8');
const api=fs.readFileSync(new URL('../../assets/js/supabase/incidents.js',import.meta.url),'utf8');
const router=fs.readFileSync(new URL('../../assets/js/supabase/router.js',import.meta.url),'utf8');
const edge=fs.readFileSync(new URL('../../supabase/functions/parking-notifications/index.ts',import.meta.url),'utf8');
const mail=fs.readFileSync(new URL('../../supabase/functions/parking-notifications/admin-mail-test.ts',import.meta.url),'utf8');
const migration=fs.readFileSync(new URL('../../supabase/migrations/20261210204000_root_incident_maintenance.sql',import.meta.url),'utf8');

test('ROOT incident maintenance is gated at UI, router and PostgreSQL',()=>{
  assert.match(admin,/state\.user\?\.IsRoot===true/);
  assert.match(admin,/id="inc-root-maintenance"/);
  assert.match(router,/case 'rootIncidentMaintenancePreview'/);
  assert.match(router,/case 'rootIncidentMaintenanceApply'/);
  assert.match(router,/boot\?\.user\?\.IsRoot !== true/);
  assert.match(api,/boot\?\.user\?\.IsRoot !== true/);
  assert.match(migration,/if not private\.is_root\(\) then/);
  assert.match(migration,/raise exception 'ROOT required'/);
});

test('ROOT maintenance is preview-first and concurrency protected',()=>{
  assert.match(admin,/rootIncidentMaintenancePreview/);
  assert.match(admin,/reviewed\.plan\.fingerprint/);
  assert.match(api,/p_expected_fingerprint/);
  assert.match(migration,/p_expected_fingerprint<>v_fingerprint/);
  assert.match(migration,/cambió después de la previsualización/);
  assert.match(migration,/pg_advisory_xact_lock/);
});

test('merge is non-destructive and preserves sent/sealed history',()=>{
  assert.doesNotMatch(migration,/delete\s+from\s+public\.incidents/i);
  assert.match(migration,/merged_into_incident_id=v_primary\.id/);
  assert.match(migration,/state in \('pending','failed'\)/);
  assert.match(migration,/state='obsolete'/);
  assert.match(migration,/sealedArtifactsPreserved/);
  assert.match(migration,/historicalPdfRegenerated/);
  assert.match(migration,/ya tiene trazas ROOT en el expediente principal/);
  assert.match(migration,/root_merge_evidence_kind/);
  assert.match(migration,/ROOT_INCIDENT_MERGE/);
  assert.match(migration,/ROOT_INCIDENT_ABSORBED/);
  assert.match(migration,/merged_into_incident_id is null/);
  assert.match(migration,/reject_followup_on_absorbed_incident/);
});

test('absorbed cases leave user reports and mail test lanes',()=>{
  assert.match(api,/activeRows = rows\.filter\(\(row\) => !row\.merged_into_incident_id\)/);
  assert.match(edge,/!r\.merged_into_incident_id/);
  assert.match(mail,/x\.state!=='obsolete'/);
  assert.match(mail,/\.neq\('state','obsolete'\)/);
});
