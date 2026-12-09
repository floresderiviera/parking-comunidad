// Single-dwelling owner index: equal when scope is truly one dwelling,
// and never rewrite historical ownership. Does not connect to Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const admin=fs.readFileSync(new URL('../../assets/js/admin/incidents.js',import.meta.url),'utf8');
const engine=fs.readFileSync(new URL('../../assets/js/compliance.js',import.meta.url),'utf8');
const start=admin.indexOf('function parkingOwnerScoreScope(');
const end=admin.indexOf('function parkingScorePanel(',start);
assert.ok(start>0&&end>start,'single-owner scope helper must be available');
const context={state:{cache:{}},Date,Math,Number,String,Object,Map,Set};
vm.createContext(context);
vm.runInContext(engine+'\n'+admin.slice(start,end)+'\nthis.scope=parkingOwnerScoreScope;this.score=parkingScore;',context);
const h={ID_Vivienda:'home-1',ResponsableUserId:'owner-1'};
const row=(id,owner,home='home-1',attempts=1)=>({
  ID_Incidencia:id,ID_Vivienda:home,ID_PropietarioAlHecho:owner,
  FechaHora:'2026-12-09T10:00:00Z',Estado:'Abierta',
  Tipo:'Estacionamiento o ubicación indebida',Prioridad:'Normal',PrioridadInicial:'Normal',
  Intentos:attempts
});
test('sole current dwelling aligns property and owner score including unverified historical cases',()=>{
  const records=[row('a','owner-1'),row('b','', 'home-1',5)];
  const scope=context.scope(records[0],records,[h],'owner-1');
  assert.equal(scope.aligned,true);
  assert.equal(scope.hasUnknownHistory,true);
  assert.equal(scope.home.length,2);
  assert.equal(scope.owned.length,2);
  const now=Date.parse('2026-12-09T18:00:00Z');
  assert.equal(context.score(scope.home,{now}).score,context.score(scope.owned,{now}).score);
  assert.equal(records[1].ID_PropietarioAlHecho,'','no retroactive owner assignment');
});
test('owner with two current dwellings has independent score',()=>{
  const records=[row('a','owner-1'),row('b','owner-1','home-2')];
  const scope=context.scope(records[0],records,[h,{ID_Vivienda:'home-2',ResponsableUserId:'owner-1'}],'owner-1');
  assert.equal(scope.aligned,false);
  assert.equal(scope.home.length,1);
  assert.equal(scope.owned.length,2);
});
test('conflicting verified historical owner blocks equality',()=>{
  const records=[row('a','owner-1'),row('b','owner-2')];
  const scope=context.scope(records[0],records,[h],'owner-1');
  assert.equal(scope.aligned,false);
  assert.equal(scope.owned.length,1);
});
test('owner history on another dwelling blocks forced equality even when current home is sole',()=>{
  const records=[row('a','owner-1'),row('b','owner-1','old-home')];
  const scope=context.scope(records[0],records,[h],'owner-1');
  assert.equal(scope.aligned,false);
});
test('unlinked or unknown dwellings cannot acquire verified owner score',()=>{
  const missing=context.scope(row('a','', ''),[row('a','', '')],[h],'');
  assert.equal(missing.aligned,false);
  assert.equal(missing.ownerId,'');
});
test('UI labels the scope caveat and loads actual housing assignments',()=>{
  assert.match(admin,/Propietario con una sola vivienda/);
  assert.match(admin,/no atribuye responsabilidad por esos hechos/);
  assert.match(admin,/call\('listHousing'\)/);
});
