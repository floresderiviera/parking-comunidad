import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const browserSource=fs.readFileSync('assets/js/compliance-v2.js','utf8');
const sandbox={window:{}};
vm.runInNewContext(browserSource,sandbox,{filename:'assets/js/compliance-v2.js'});
const browser=sandbox.window.ParkingComplianceV2;
const node=require('../compliance-v2/engine.cjs');
const now=Date.UTC(2026,10,30);
const incident={ID_Incidencia:'example',FechaHora:new Date(now-86400000).toISOString(),
  ID_Vivienda:'home',ID_PropietarioAlHecho:'owner',Tipo:'QR no presentado',
  PrioridadInicial:'Alta',Prioridad:'Alta',Estado:'Abierta',Intentos:5};
const examples=[
  {name:'provisional',rows:[incident],options:{now},expected:94},
  {name:'confirmed',rows:[incident],options:{now,closeId:'example',action:'Aviso al propietario'},expected:88},
  {name:'excluded',rows:[incident],options:{now,closeId:'example',action:'Sin actuación'},expected:100},
  {name:'historic snapshot',rows:[{...incident,Estado:'Cerrada',AccionCierre:'Aviso al propietario',CompliancePoints:16}],options:{now},expected:84}
];
for(const x of examples){
  assert.equal(browser.v2Score(x.rows,x.options).score,x.expected,x.name+' browser');
  assert.equal(node.v2Score(x.rows,x.options).score,x.expected,x.name+' node');
}
const builder=fs.readFileSync('tools/frontend/build-bundle.mjs','utf8');
const sourceList=[...builder.matchAll(/^  '(assets\/js\/[^']+)',?$/gm)].map(x=>x[1]);
assert.ok(sourceList.includes('assets/js/compliance-v2.js'));
assert.ok(sourceList.indexOf('assets/js/compliance-v2.js')<sourceList.indexOf('assets/js/admin/advanced.js'));
const rebuilt=sourceList.map(p=>fs.readFileSync(p,'utf8').replace(/\s+$/,'')).join('\n')+'\n';
assert.equal(fs.readFileSync('assets/js/app.bundle.js','utf8'),rebuilt,'Bundle must be reproducible');
const admin=fs.readFileSync('assets/js/admin/advanced.js','utf8');
assert.match(admin,/Propuesta v2 · simulación aislada \(NO ACTIVA\)/);
assert.match(admin,/Vivienda · propuesta v2/);
assert.match(admin,/Propietario · propuesta v2/);
const router=fs.readFileSync('assets/js/supabase/router.js','utf8');
const settings=fs.readFileSync('assets/js/supabase/settings.js','utf8');
const migration=fs.readFileSync('supabase/migrations/20261130110000_compliance_v2_draft_only.sql','utf8');
assert.match(router,/case 'getComplianceV2Draft'/);
assert.match(router,/case 'saveComplianceV2Draft'/);
assert.match(settings,/parking_save_compliance_v2_draft/);
assert.match(migration,/enable row level security/i);
assert.match(migration,/grant execute on function public.parking_save_compliance_v2_draft/i);
assert.doesNotMatch(migration,/update\s+public\.incidents/i,'Draft migration must not update incidents');
assert.doesNotMatch(migration,/create\s+trigger/i,'Draft migration must not activate scoring');
const legacySource=fs.readFileSync('assets/js/compliance.js','utf8');
const runtime={window:{ParkingComplianceV2:browser},state:{cache:{}}};
const live=vm.runInNewContext(legacySource+'\n({parkingScore,parkingComplianceSetRules})',runtime);
const policy={enabled:true,version:2,rules:node.v2Rules({})};
const liveRow={...incident};
live.parkingComplianceSetRules({version:1,rules:{},v2:policy});
assert.equal(live.parkingScore([liveRow],{now}).score,94,'active runtime routes to v2');
assert.equal(live.parkingScore([liveRow],{now,forceV1:true}).score,80,'v1 comparison is still available');
assert.equal(live.parkingScore([liveRow],{now,closeId:'example',action:'Aviso al propietario'}).score,88,'active v2 closure preview');
assert.equal(live.parkingScore([{...liveRow,Estado:'Cerrada',AccionCierre:'Aviso al propietario',CompliancePoints:16}],{now}).score,84,'v1 historical snapshot never rewritten');
live.parkingComplianceSetRules({version:1,rules:{},v2:{enabled:false}});
assert.equal(live.parkingScore([liveRow],{now}).score,80,'disabled mode falls back to original v1');
const activatedSql=fs.readFileSync('supabase/migrations/20261130130000_compliance_v2_runtime_disabled.sql','utf8');
assert.match(activatedSql,/enabled=true/,'runtime trigger requires explicit activation');
assert.match(activatedSql,/old\.state='Cerrada'/,'closed historical snapshot guard');
assert.match(activatedSql,/compliance_v2_rule_version_id/);
assert.match(activatedSql,/parking_get_compliance_v2_mode/);
assert.doesNotMatch(activatedSql,/insert\s+into\s+public\.compliance_v2_activation\s*\(/i,'no automatic activation');
const owner=fs.readFileSync('assets/js/owner/owner.js','utf8');
assert.match(owner,/parkingComplianceSetRules\(bundle\.complianceRules\)/);
assert.match(owner,/Índice de cumplimiento · simulación v2/);
console.log('OK compliance v2 parity: browser/CJS, historic snapshots, bundle and v2 preview');
