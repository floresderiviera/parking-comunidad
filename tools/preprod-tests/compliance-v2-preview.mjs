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
console.log('OK compliance v2 parity: browser/CJS, historic snapshots, bundle and v2 preview');
