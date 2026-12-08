import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ui=readFileSync(new URL('../../assets/js/admin/incidents.js',import.meta.url),'utf8');
const adapter=readFileSync(new URL('../../assets/js/supabase/incidents.js',import.meta.url),'utf8');
const sql=readFileSync(new URL('../../supabase/migrations/20261208140000_incident_last_scan_readonly.sql',import.meta.url),'utf8');

test('QR scans and plate searches have separate columns, dates, and exports',()=>{
  assert.match(ui, /data-sort="UltimoQR"/);
  assert.match(ui, /data-sort="UltimaBusquedaMatricula"/);
  assert.match(ui, /<td data-label="Último QR">/);
  assert.match(ui, /<td data-label="Última búsqueda">/);
  assert.doesNotMatch(ui, /<td data-label="Último escaneo">/);
  assert.match(ui, /r\.UltimoControlError\?/);
  assert.match(ui, /UltimoSeguimiento\|UltimoQR\|UltimaBusquedaMatricula/);
  assert.match(adapter, /UltimoQR:\s*lastQrAt\s*\|\|\s*''/);
  assert.match(adapter, /UltimaBusquedaMatricula:\s*lastPlateLookupAt\s*\|\|\s*''/);
  assert.match(adapter, /sb\.rpc\('incident_last_control_times_for_ids'/);
  assert.match(adapter, /p_incident_ids:\s*ids/);
  assert.match(adapter, /start \+= 100/);
  assert.match(adapter, /lastControlLookupFailed/);
  assert.match(adapter, /globalThis\.PARKING_LAST_SCAN_RPC_ENABLED === true/);
  assert.doesNotMatch(adapter, /sb\.rpc\('incident_last_scan_times'\)/);
  assert.doesNotMatch(adapter, /UltimoQR:\s*row\.last_followup_at/);
});
test('pgTAP fixtures use valid dollar quoting for expected independent dates',()=>{
  const tap=readFileSync(new URL('../../supabase/tests/035_incident_last_control_sources.sql',import.meta.url),'utf8');
  assert.equal(tap.split('$$values ').length-1,10);
  assert.equal(tap.split('\n').filter(line=>line.trimStart().startsWith('$values ')).length,0);
});
test('new incidental labels and tooltips are translated in EN',()=>{
  const translations=readFileSync(new URL('../../assets/js/i18n.js',import.meta.url),'utf8');
  for(const label of [
    'Último QR',
    'Última búsqueda',
    'Último control QR asociado durante la incidencia',
    'Última búsqueda de matrícula asociada durante la incidencia',
    'Consulta de controles fallida',
  ])assert.ok(translations.includes("'"+label+"':"),label);
});
test('read-only SQL derives from real QR or plate control timestamps and respects RLS',()=>{
  assert.match(sql,/language sql\s+stable\s+security invoker/i);
  assert.match(sql,/from public\.qr_controls qc/);
  assert.match(sql,/from public\.plate_controls pc/);
  assert.match(sql,/qc\.vehicle_id = i\.vehicle_id/);
  assert.match(sql,/pc\.normalized_searched_plate = public\.normalize_plate\(i\.observed_plate\)/);
  assert.match(sql,/qc\.community_id = i\.community_id/);
  assert.match(sql,/pc\.community_id = i\.community_id/);
  assert.match(sql,/coalesce\(i\.closed_at,now\(\)\)/);
  assert.match(sql,/private\.has_community_role\(i\.community_id,array\['ADMIN','CONTROL'\]/);
  assert.match(sql,/revoke all on function public\.incident_last_scan_times\(\) from public, anon/);
  assert.doesNotMatch(sql,/security definer|insert into|update public\.|delete from/i);
});
