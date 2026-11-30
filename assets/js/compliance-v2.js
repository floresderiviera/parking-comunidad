window.ParkingComplianceV2=(()=>{
'use strict';

// Experimental V2: isolated, opt-in and WITHOUT production wiring.
// No DB writes, no automatic sanctions. The caller must pass validated evidence.
const DEFAULTS_V2 = Object.freeze({
  open: Object.freeze({Normal:2,'Atención':4,Alta:6,'Crítica':10}),
  confirmed: Object.freeze({Normal:5,'Atención':8,Alta:12,'Crítica':20}),
  recurrence: Object.freeze({Normal:2,'Atención':3,Alta:4,'Crítica':6}),
  recurrence_days:90, window_days:365,
  recovery_days:30, recovery_step:5,
  max_confirmed_followups:4
});
const EXCLUDED = new Set(['', 'Sin actuación', 'Datos corregidos', 'Anulada', 'Anulado', 'Infundada', 'Infundado']);
const DAY = 86400000;

function dateMs(value) {
  const ms = Date.parse(value || '');
  return Number.isFinite(ms) ? ms : NaN;
}
function priority(value) {
  return ['Normal','Atención','Alta','Crítica'].includes(value) ? value : 'Normal';
}
function intParam(value,fallback,min,max) {
  const n=Number(value);
  return Number.isInteger(n) && n>=min && n<=max ? n : fallback;
}
function v2Rules(input={}) {
  const rules={};
  for(const name of ['open','confirmed','recurrence']){
    rules[name]={};
    for(const level of ['Normal','Atención','Alta','Crítica']){
      rules[name][level]=intParam(input?.[name]?.[level],DEFAULTS_V2[name][level],0,100);
    }
  }
  rules.recurrence_days=intParam(input.recurrence_days,90,1,3650);
  rules.window_days=intParam(input.window_days,365,30,3650);
  rules.recovery_days=intParam(input.recovery_days,30,1,3650);
  rules.recovery_step=intParam(input.recovery_step,5,0,100);
  rules.max_confirmed_followups=intParam(input.max_confirmed_followups,4,0,20);
  return rules;
}
function validatedFollowups(row,rules) {
  // Administrative comments and attempts NEVER count. Evidence must be explicitly validated.
  const entries=Array.isArray(row.ValidatedFollowups) ? row.ValidatedFollowups : [];
  const unique=new Set();
  for(const evidence of entries){
    if(evidence?.validated===true && typeof evidence.id==='string' && evidence.id.trim()){
      unique.add(evidence.id.trim());
    }
  }
  return Math.min(unique.size,rules.max_confirmed_followups);
}
function freezePoints(row) {
  const value=row.CompliancePoints;
  if(value===null||value===undefined||value==='')return null;
  const n=Number(value);
  return Number.isFinite(n) ? Math.max(0,Math.min(100,n)) : null;
}
function v2Score(rows,options={}) {
  const rules=v2Rules(options.rules||{});
  const now=Number.isFinite(options.now) ? options.now : Date.now();
  const cut=now-rules.window_days*DAY;
  const seen=new Set(), candidates=[];
  for(const record of rows||[]) {
    const id=String(record?.ID_Incidencia||'');
    if(!id||seen.has(id)||id===options.excludeId)continue;
    seen.add(id);
    const at=dateMs(record.FechaHora);
    if(!Number.isFinite(at)||at<cut||at>now)continue;
    const simulated=options.closeId===id && typeof options.action==='string';
    const row=simulated?{...record,Estado:'Cerrada',AccionCierre:options.action,CompliancePoints:null}:record;
    const open=row.Estado!=='Cerrada';
    const excluded=!open&&EXCLUDED.has(String(row.AccionCierre||''));
    const level=priority(row.PrioridadInicial||row.Prioridad);
    const frozen=simulated?null:freezePoints(row);
    candidates.push({id,row,at,level,open,excluded,frozen});
  }
  const grouped=new Map();
  for(const item of candidates){
    const row=item.row, event=String(row.ID_Evento||'').trim();
    const relation=[
      row.ID_Vivienda||'',row.ID_PropietarioAlHecho||'',row.Tipo||'',
      row.Situacion||'',row.MatriculaRelacionada||'',
      row.MatriculaInfraccion||row.MatriculaObservada||'',row.ID_VehiculoRelacionado||''
    ].join('|');
    const key=event?'event:'+event+'|'+relation:'incident:'+item.id;
    const previous=grouped.get(key);
    const rank=x=>(x.open?1:x.excluded?0:2)*1000+
      (x.level==='Crítica'?4:x.level==='Alta'?3:x.level==='Atención'?2:1);
    if(!previous||rank(item)>rank(previous))grouped.set(key,item);
  }
  const unique=[...grouped.values()];
  unique.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
  const recentByActorType=new Map();
  const items=[];
  for(const item of unique) {
    const {row,level,open,excluded,frozen,at}=item;
    const confirmed=!open&&!excluded;
    const actor=String(row.ID_PropietarioAlHecho||'').trim();
    const type=String(row.Tipo||'').trim();
    const key=actor&&type?JSON.stringify([actor,type]):null;
    const earlier=key?(recentByActorType.get(key)||[]):[];
    const event=String(row.ID_Evento||'').trim();
    const repeated=confirmed&&earlier.some(prior=>
      at-prior.at<=rules.recurrence_days*DAY &&
      (!event || prior.event!==event)
    );
    const evidenceCount=validatedFollowups(row,rules);
    // V2 has no automatic follow-up penalty: evidence is displayed for review only.
    let loss=0,source='provisional';
    if(confirmed) {
      if(frozen!==null) {
        loss=frozen;
        source='historic-frozen';
      } else {
        loss=rules.confirmed[level]+(repeated?rules.recurrence[level]:0);
        source='v2-confirmed';
      }
      if(key)recentByActorType.set(key,[...earlier,{at,event}]);
    } else if(open) {
      loss=rules.open[level];
    } else {
      source='excluded';
    }
    loss=Math.max(0,Math.min(100,loss));
    items.push({...item,loss,source,confirmed,repeated:!!repeated,evidenceCount});
  }
  const raw=items.reduce((sum,x)=>sum+x.loss,0);
  const confirmedLoss=items.filter(x=>x.confirmed).reduce((sum,x)=>sum+x.loss,0);
  const lastConfirmed=Math.max(0,...items.filter(x=>x.confirmed).map(x=>{
    const closed=dateMs(x.row.FechaCierre);
    return Number.isFinite(closed)&&closed<=now&&closed>=x.at?closed:x.at;
  }));
  const cleanDays=lastConfirmed?Math.max(0,Math.floor((now-lastConfirmed)/DAY)):0;
  // Recovery offsets confirmed penalties only. Open provisional cost is never forgiven.
  const recovery=lastConfirmed?Math.min(confirmedLoss,Math.floor(cleanDays/rules.recovery_days)*rules.recovery_step):0;
  return {
    score:Math.max(0,Math.min(100,100-raw+recovery)),raw,recovery,cleanDays,
    provisional:items.filter(x=>x.open).reduce((sum,x)=>sum+x.loss,0),
    confirmed:items.filter(x=>x.confirmed).length,
    open:items.filter(x=>x.open).length,
    excluded:items.filter(x=>x.excluded).length,
    recurrences:items.filter(x=>x.repeated).length,
    items,rules
  };
}
return {DEFAULTS_V2,v2Rules,v2Score};

})();
