'use strict';
const assert=require('node:assert/strict');
const {v2Score,v2Rules}=require('../../tools/compliance-v2/engine.cjs');
const DAY=86400000,now=Date.UTC(2026,10,30);
function incident(id,opts={}) {
  return {
    ID_Incidencia:id,ID_PropietarioAlHecho:'owner-1',ID_Vivienda:'home-1',
    FechaHora:new Date(now-1*DAY).toISOString(),
    Estado:'Abierta',PrioridadInicial:'Alta',Prioridad:'Alta',
    Intentos:5,Tipo:'Estacionamiento indebido',...opts
  };
}
const score=rows=>v2Score(rows,{now});
assert.equal(score([]).score,100);
assert.equal(score([incident('a')]).score,94,'open high provisional = -6');
assert.equal(score([incident('a',{Estado:'Cerrada',AccionCierre:'Aviso al propietario'})]).score,88,'confirmed high = -12, not cumulative');
assert.equal(score([incident('a',{Estado:'Cerrada',AccionCierre:'Infundada'})]).score,100,'excluded clears provisional deduction');
assert.equal(score([incident('a',{Estado:'Cerrada',AccionCierre:'Sin actuación'})]).score,100,'no action excluded');
assert.equal(score([incident('a',{Estado:'Cerrada',AccionCierre:'Aviso al propietario',CompliancePoints:16})]).score,84,'historic closure snapshot wins');
assert.equal(score([incident('a',{Estado:'Cerrada',AccionCierre:'Aviso al propietario',CompliancePoints:0})]).score,100,'zero historic snapshot wins');
assert.equal(score([incident('a',{ValidatedFollowups:[{id:'one',validated:true},{id:'one',validated:true},{id:'two',validated:false}]})]).score,94,'administrative and unvalidated followups do not penalize');
assert.equal(score([incident('a'),incident('a')]).score,94,'same incident ID deduplicated');
const c=(id,days,extra={})=>incident(id,{Estado:'Cerrada',AccionCierre:'Aviso al propietario',FechaHora:new Date(now-days*DAY).toISOString(),...extra});
assert.equal(score([c('a',20),c('b',1)]).score,72,'two high confirmed = 12+16, second receives +4 recurrent');
assert.equal(score([c('a',100),c('b',1)]).score,76,'outside recurrence 90d = no extra');
assert.equal(score([c('a',20),c('b',1,{ID_PropietarioAlHecho:'owner-2'})]).score,76,'no cross-owner recurrence');
assert.equal(score([c('a',20),c('b',1,{Tipo:'QR no presentado'})]).score,76,'no cross-type recurrence');
assert.equal(score([c('a',35)]).score,93,'five point recovery after 30d');
assert.equal(score([c('a',65)]).score,98,'ten point recovery after 60d');
assert.equal(score([c('a',95)]).score,100,'recovery capped at confirmed penalty');
assert.equal(score([c('a',35),incident('open')]).score,87,'open case only adds provisional; it does not reset confirmed recovery');
assert.equal(score([c('a',366)]).score,100,'outside annual window');
assert.equal(score([incident('a',{FechaHora:new Date(now+DAY).toISOString()})]).score,100,'future dates excluded');
assert.equal(score([incident('a',{FechaHora:'broken'})]).score,100,'invalid dates excluded');
assert.equal(v2Score([incident('a')],{now,closeId:'a',action:'Aviso al propietario'}).score,88,'closure preview');
assert.equal(v2Score([incident('a')],{now,closeId:'a',action:'Sin actuación'}).score,100,'exclusion preview');
assert.equal(v2Score([incident('a')],{now,excludeId:'a'}).score,100,'exclude current case');
assert.equal(v2Rules({recovery_days:-5}).recovery_days,30,'invalid configuration falls back to default');
assert.equal(score([c('a',100,{FechaCierre:new Date(now-DAY).toISOString()})]).score,88,'recovery waits from closure, not just occurrence');
assert.equal(score([c('a',20,{ID_Evento:'same'}),c('b',20,{ID_Evento:'same'})]).score,88,'same event and same violation deduplicated');
assert.equal(score([c('a',20,{ID_Evento:'same'}),c('b',20,{ID_Evento:'same',Tipo:'QR no presentado'})]).score,76,'same event with different violation types stays separate');
assert.equal(score([c('a',20,{ID_Evento:'shared',MatriculaInfraccion:'1111AAA'}),c('b',1,{ID_Evento:'shared',MatriculaInfraccion:'2222BBB'})]).score,76,'two violations in one event are not recurrence');
assert.equal(score([c('a',25,{ID_Evento:'old',MatriculaInfraccion:'1111AAA'}),c('b',20,{ID_Evento:'shared',MatriculaInfraccion:'2222BBB'}),c('c',1,{ID_Evento:'shared',MatriculaInfraccion:'3333CCC'})]).score,56,'prior separate event still enables recurrence');
console.log('OK compliance-v2-engine: 29 scenarios (isolated; no Supabase, no production activation)');
