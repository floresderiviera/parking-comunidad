import { createClient } from 'npm:@supabase/supabase-js@2';
import ExcelJS from 'npm:exceljs@4.4.0';
import { isAllowedOrigin, jsonResponse, optionsResponse, corsHeaders } from '../_shared/http.ts';

type RecordRow = Record<string, any>;
const url = Deno.env.get('SUPABASE_URL') || '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const zone = 'Europe/Madrid';
const bucket = 'parking-private-reports';
const OPERATIONAL_EMAILS_DISABLED = true;


// Bridge transport function for MailApp via Apps Script
interface AppsScriptMessage {
  outboxId: string;
  recipient: string;
  recipient_kind?: string;
  cc?: string[];
  event_type: string;
  entity: Record<string, any>;
  attachments?: Array<{filename: string; content: string}>;
}

async function sendViaAppsScriptBridge(message: AppsScriptMessage): Promise<{ success: boolean; messageId?: string }> {
  if (OPERATIONAL_EMAILS_DISABLED) throw new Error('Operational email disabled (MANUAL_ONLY)');
  const bridgeUrl = Deno.env.get('LEGACY_APPS_SCRIPT_URL') || '';
  if (bridgeUrl.includes('/exec/exec')) {
    throw new Error('LEGACY_APPS_SCRIPT_URL must be an HTTPS deployment URL ending in /exec without a duplicated /exec endpoint');
  }
  if (!/^https:\/\/[^\s]+\/exec$/.test(bridgeUrl)) {
    throw new Error('LEGACY_APPS_SCRIPT_URL must be an HTTPS deployment URL ending in /exec');
  }
  const secret = Deno.env.get('LEGACY_BRIDGE_SECRET') || '';
  if (!secret) {
    throw new Error('LEGACY_BRIDGE_SECRET not configured');
  }

  // LegacyBridge.gs expects message to contain event_type, entity data, and attachments
  // The Apps Script will render the appropriate HTML template based on event_type
  const messagePayload = {
    event_type: message.event_type,
    recipient_kind: message.recipient_kind || '',
    cc: message.cc || [],
    entity: message.entity,
    attachments: message.attachments || []
  };
  const messageData = {
    outboxId: message.outboxId,
    recipient: message.recipient,
    message: messagePayload
  };
  const payloadJson = JSON.stringify(messageData);
  const ts = Math.floor(Date.now() / 1000);
  const nonce = crypto.randomUUID();
  const action = 'mail.outbox.send';
  const signatureBase = [ts, nonce, action, payloadJson].join('\n');
  const enc = new TextEncoder();
  const key = await crypto.subtle.sign(
    'HMAC',
    await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: { name: 'SHA-256' } }, false, ['sign']),
    enc.encode(signatureBase)
  );
  const signature = Array.from(new Uint8Array(key)).map(b => b.toString(16).padStart(2, '0')).join('');

  const response = await fetch(bridgeUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ts, nonce, action, payloadJson, signature }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    return { success: false, messageId: 'bridge-error:' + (err.error || 'Unknown') };
  }

  const result = await response.json().catch(() => ({}));
  // Apps Script bridge returns {ok: true, data: {success: true}} from processOutboxMessage
  // Accept both legacy 'status' format and new 'ok' format
  if (result.ok === true && result.data?.success === true) return { success: true, messageId: 'bridge-' + message.outboxId };
  if (result.status === 'accepted') return { success: true, messageId: 'bridge-' + message.outboxId };
  if (result.status === 'rejected') return { success: false, messageId: 'bridge-rejected:' + message.outboxId };
  return { success: false, messageId: 'bridge-pending-manual-review:' + message.outboxId };
}

function safeText(value: unknown): string {
  const s = String(value ?? '');
  return /^[\s]*[=+\-@]/.test(s) ? "'" + s : s;
}
function html(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch] || ch));
}
function assertData<T>(result: { data: T | null; error: any }, label: string): T {
  if (result.error) throw new Error(label + ': ' + result.error.message);
  return result.data as T;
}
function localParts(at = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23', weekday:'short'
  });
  const p = Object.fromEntries(formatter.formatToParts(at).map(x=>[x.type,x.value]));
  return { date: p.year + '-' + p.month + '-' + p.day,
    weekday: p.weekday, hour:Number(p.hour),minute:Number(p.minute) };
}
function shiftDay(day: string, delta: number): string {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate()+delta);
  return d.toISOString().slice(0,10);
}
function currentWeek(at = new Date()) {
  const current = localParts(at).date;
  const dow = new Date(current+'T12:00:00Z').getUTCDay();
  const monday = shiftDay(current,-((dow+6)%7));
  return {start:monday,end:shiftDay(monday,7)};
}
function previousWeek(at = new Date()) {
  const current=currentWeek(at);
  return {start:shiftDay(current.start,-7),end:current.start};
}
function madridMidnightUtc(date: string): string {
  const parts = date.split('-').map(Number);
  const approx = new Date(Date.UTC(parts[0],parts[1]-1,parts[2]));
  const fmt = new Intl.DateTimeFormat('en-GB', {timeZone:zone,timeZoneName:'shortOffset'});
  const name = fmt.formatToParts(approx).find(p=>p.type==='timeZoneName')?.value || '';
  const match = name.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!match) throw new Error('Madrid offset not resolved: '+name);
  const sign = match[1]==='+'?1:-1;
  const mins = sign*(Number(match[2])*60+Number(match[3]||0));
  return new Date(approx.getTime()-mins*60000).toISOString();
}
function madridExcelDate(value: string | Date): Date {
  // Excel serial numbers contain no timezone: encode Madrid wall-clock explicitly.
  const instant=value instanceof Date?value:new Date(value);
  if(!Number.isFinite(instant.getTime()))throw new Error('Invalid XLSX timestamp');
  const components=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{
    timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  }).formatToParts(instant).filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));
  return new Date(Date.UTC(Number(components.year),Number(components.month)-1,
    Number(components.day),Number(components.hour),Number(components.minute),Number(components.second)));
}
function madridCalendarDays(start: string | Date,end: string | Date): number {
  const day=(value: string | Date)=>localParts(value instanceof Date?value:new Date(value)).date;
  const [a,b]=[day(start),day(end)].map(date=>Date.parse(date+'T00:00:00Z'));
  return Math.max(0,Math.round((b-a)/86400000));
}
async function allRows(table: string, columns: string, community: string, filter?: (q:any)=>any): Promise<RecordRow[]> {
  const result: RecordRow[] = [];
  for (let first=0; first<100000; first+=500) {
    let q = service.from(table).select(columns).eq('community_id',community).range(first,first+499);
    if (filter) q=filter(q);
    const page = assertData<RecordRow[]>(await q,table);
    result.push(...page);
    if (page.length<500) return result;
  }
  throw new Error('Pagination safety limit reached for '+table);
}
function makeSheet(book: ExcelJS.Workbook,name:string,headers:string[],widths:number[]) {
  const sheet=book.addWorksheet(name);
  sheet.columns=headers.map((header,i)=>({header,key:'c'+i,width:widths[i]||20}));
  sheet.views=[{state:'frozen',ySplit:1}];
  sheet.views=[{state:'frozen',ySplit:1,showGridLines:false}];
  const heading=sheet.getRow(1);
  heading.font={bold:true,color:{argb:'FFFFFFFF'},size:11};
  heading.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF145D4B'}};
  heading.alignment={vertical:'middle',wrapText:true};
  heading.height=31;
  sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:headers.length}};
  return sheet;
}
function addSafe(sheet:ExcelJS.Worksheet, values:unknown[]) {
  const row=sheet.addRow(values.map(v=>v instanceof Date||typeof v==='number'?v:safeText(v)));
  row.alignment={vertical:'top',wrapText:true};
  if(row.number%2===0){
    row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF3F8F6'}};
  }
  return row;
}
async function buildWorkbook(community:RecordRow, period:{start:string;end:string}, appUrl:string,
    provisionalCutoff?:Date) {
  const [incidents,dwellings,profiles,followups] = await Promise.all([
    allRows('incidents','id,community_id,dwelling_id,responsible_at_event_user_id,occurred_at,created_at,state,closed_at,type,priority,observed_plate,infraction_plate,last_followup_at',community.id),
    allRows('dwellings','id,community_id,display_name,block,floor,apartment,responsible_user_id',community.id),
    service.from('profiles').select('user_id,name,email').then(r=>assertData<RecordRow[]>(r,'profiles')),
    allRows('incident_followups','incident_id,occurred_at',community.id)
  ]);
  const ds=new Map(dwellings.map(r=>[r.id,r]));
  const ps=new Map(profiles.map(r=>[r.user_id,r]));
  const from=madridMidnightUtc(period.start);
  const weekEnd=madridMidnightUtc(period.end);
  // Current-week previews end at the request instant, not next Monday.
  const to=provisionalCutoff?provisionalCutoff.toISOString():weekEnd;
  if(to<from||to>weekEnd)throw new Error('Invalid provisional weekly cut-off');
  const toDate=new Date(to),periodStartDate=new Date(from);
  // Never use current last_followup_at for a historical snapshot.
  const lastFollowupBeforeCutoff=new Map<string,string>();
  for(const item of followups){
    if(!item.incident_id||!item.occurred_at||item.occurred_at>=to)continue;
    const previous=lastFollowupBeforeCutoff.get(item.incident_id);
    if(!previous||item.occurred_at>previous)lastFollowupBeforeCutoff.set(item.incident_id,item.occurred_at);
  }
  // La foto histórica incluye exclusivamente registros existentes y hechos anteriores al corte.
  // No se reconstruyen reaperturas si no hay un historial de transiciones de estado.
  const historical=incidents.filter(r=>r.id && r.created_at && r.occurred_at && r.created_at<to && r.occurred_at<to);
  const createdInPeriod=historical.filter(r=>r.created_at>=from);
  const closedThisWeek=historical.filter(r=>r.closed_at && new Date(r.closed_at)>=periodStartDate && new Date(r.closed_at)<toDate);
  const openAtEnd=(r:RecordRow)=>!r.closed_at || new Date(r.closed_at)>=toDate;
  const openNew=createdInPeriod.filter(openAtEnd);
  const previous=historical.filter(r=>r.created_at<from && openAtEnd(r));
  const byId=new Map<string,RecordRow>();
  for(const r of [...createdInPeriod,...closedThisWeek,...previous])byId.set(r.id,r);
  const relevant=[...byId.values()];
  const names=(r:RecordRow)=>ds.get(r.dwelling_id)?.display_name || 'Sin vivienda identificada';
  const owner=(r:RecordRow)=>{const u=ps.get(r.responsible_at_event_user_id);return u?.name||u?.email||'Atribución pendiente';};
  const propertyOwner=(r:RecordRow)=>{
    const u=ps.get(ds.get(r.dwelling_id)?.responsible_user_id);
    return u?.name||u?.email||'Sin responsable actual identificado';
  };
  const link=(r:RecordRow)=>appUrl+'?openIncident='+encodeURIComponent(r.id);
  const weekType=(r:RecordRow)=>{
    const created=r.created_at>=from,closed=!!r.closed_at && new Date(r.closed_at)>=periodStartDate && new Date(r.closed_at)<toDate;
    return created&&closed?'Creada y cerrada':closed?'Cerrada en semana':created?'Nueva / abierta':'Pendiente anterior';
  };
  const breakdown=(rows:RecordRow[])=>{
    const counts=new Map<string,number>();
    for(const r of rows){const t=String(r.type||'Sin tipo');counts.set(t,(counts.get(t)||0)+1);}
    return [...counts].sort((a,b)=>b[1]-a[1]).map(([t,n])=>`${t}: ${n}`).join('; ');
  };
  const lastDate=(rows:RecordRow[])=>rows.reduce((max,r)=>{
    const followup=lastFollowupBeforeCutoff.get(r.id)||'';
    const last=followup>r.occurred_at?followup:r.occurred_at;
    return last>max?last:max;
  },'');
  const workbook=new ExcelJS.Workbook();
  workbook.creator='Parking Comunidad';
  workbook.created=new Date();

  // 1. Una sola fila por vivienda afectada, con identificador estable (no por nombre).
  const vivienda=makeSheet(workbook,'Por vivienda',
    ['Vivienda','Responsable actual vivienda (referencial)','Casos relevantes','Nuevas','Cerradas en semana','Abiertas al cierre','Pendientes anteriores','Tipos','Último hecho','IDs de incidencias'],
    [29,35,19,13,20,20,23,65,23,75]);
  const byDwelling=new Map<string,RecordRow[]>();
  for(const r of relevant){
    const id=r.dwelling_id||'SIN_VIVIENDA';
    byDwelling.set(id,[...(byDwelling.get(id)||[]),r]);
  }
  for(const [,rows] of [...byDwelling].sort((a,b)=>b[1].length-a[1].length||names(a[1][0]).localeCompare(names(b[1][0])))){
    const created=rows.filter(r=>r.created_at>=from);
    const closed=rows.filter(r=>r.closed_at && new Date(r.closed_at)>=periodStartDate && new Date(r.closed_at)<toDate);
    const prior=rows.filter(r=>r.created_at<from && openAtEnd(r));
    const row=addSafe(vivienda,[names(rows[0]),propertyOwner(rows[0]),rows.length,created.length,closed.length,
      rows.filter(openAtEnd).length,prior.length,breakdown(rows),lastDate(rows)?madridExcelDate(lastDate(rows)):'',rows.map(r=>r.id).join('; ')]);
    if(lastDate(rows))row.getCell(9).numFmt='dd/mm/yyyy hh:mm';
  }

  // 2. Una sola fila por responsable atribuido al hecho; jamás imputar por defecto al propietario actual.
  const owners=makeSheet(workbook,'Por propietario',
    ['Propietario atribuido','Viviendas afectadas','Casos relevantes','Nuevas','Cerradas en semana','Abiertas al cierre','Pendientes anteriores','Tipos','Último hecho','IDs de incidencias'],
    [35,54,19,13,20,20,23,65,23,75]);
  const byOwner=new Map<string,RecordRow[]>();
  for(const r of relevant){
    const id=r.responsible_at_event_user_id||'SIN_ATRIBUCION';
    byOwner.set(id,[...(byOwner.get(id)||[]),r]);
  }
  for(const [,rows] of [...byOwner].sort((a,b)=>b[1].length-a[1].length||owner(a[1][0]).localeCompare(owner(b[1][0])))){
    const row=addSafe(owners,[owner(rows[0]),[...new Set(rows.map(names))].sort().join('; '),rows.length,
      rows.filter(r=>r.created_at>=from).length,
      rows.filter(r=>r.closed_at && new Date(r.closed_at)>=periodStartDate && new Date(r.closed_at)<toDate).length,
      rows.filter(openAtEnd).length,rows.filter(r=>r.created_at<from && openAtEnd(r)).length,
      breakdown(rows),lastDate(rows)?madridExcelDate(lastDate(rows)):'',rows.map(r=>r.id).join('; ')]);
    if(lastDate(rows))row.getCell(9).numFmt='dd/mm/yyyy hh:mm';
  }

  // 3. Casos individuales: una fila por ID, con atribución y propietario actual diferenciados.
  const detailSheet=makeSheet(workbook,'Detalle incidencias',
    ['ID','Fecha del hecho','Vivienda','Propietario atribuido al hecho','Responsable actual de vivienda','Matrícula','Tipo','Prioridad','Estado al corte','Clasificación semanal','Días abierta','Último seguimiento anterior al corte','Enlace'],
    [39,24,30,38,38,20,40,16,20,24,18,27,55]);
  for(const r of [...relevant].sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at))){
    const occurred=new Date(r.occurred_at);
    const endRef=r.closed_at && new Date(r.closed_at)<toDate?new Date(r.closed_at):toDate;
    const days=madridCalendarDays(occurred,endRef);
    const followupAt=lastFollowupBeforeCutoff.get(r.id);
    const row=addSafe(detailSheet,[r.id,madridExcelDate(occurred),names(r),owner(r),propertyOwner(r),r.infraction_plate||r.observed_plate||'',
      r.type||'',r.priority||'',openAtEnd(r)?'Abierta':'Cerrada',weekType(r),days,
      followupAt?madridExcelDate(followupAt):'',link(r)]);
    row.getCell(2).numFmt='dd/mm/yyyy hh:mm';
    if(followupAt)row.getCell(12).numFmt='dd/mm/yyyy hh:mm';
    row.getCell(13).value={text:link(r),hyperlink:link(r)};
  }

  // 4. Pendientes de semanas anteriores agrupados por vivienda y con propietario atribuido.
  const pending=makeSheet(workbook,'Pendientes anteriores',
    ['Vivienda','Propietario atribuido','ID','Fecha del hecho','Tipo','Prioridad','Matrícula','Días al cierre','Enlace'],
    [29,38,39,24,42,16,20,17,54]);
  for(const r of [...previous].sort((a,b)=>names(a).localeCompare(names(b))||a.occurred_at.localeCompare(b.occurred_at))){
    const row=addSafe(pending,[names(r),owner(r),r.id,madridExcelDate(r.occurred_at),r.type||'',r.priority||'',
      r.infraction_plate||r.observed_plate||'',madridCalendarDays(r.occurred_at,toDate),link(r)]);
    row.getCell(4).numFmt='dd/mm/yyyy hh:mm';
    row.getCell(9).value={text:link(r),hyperlink:link(r)};
  }

  // 5. Reincidencias: solo grupos con >=2 casos en 365 días hasta cierre, sin filas vacías.
  const repeat=makeSheet(workbook,'Reincidencias',
    ['Ámbito','Vivienda / propietario','Incidencias 365 días','Abiertas al cierre','Tipos','Último hecho','IDs de incidencias'],
    [19,43,24,20,69,24,80]);
  const since=madridMidnightUtc(shiftDay(period.end,-365));
  const effectiveSince=provisionalCutoff?madridMidnightUtc(shiftDay(localParts(toDate).date,-365)):since;
  const trailing=historical.filter(r=>r.occurred_at>=effectiveSince);
  const repeatGroup=(kind:'Vivienda'|'Propietario', key:(r:RecordRow)=>string, label:(r:RecordRow)=>string)=>{
    const groups=new Map<string,RecordRow[]>();
    for(const r of trailing){const id=key(r);groups.set(id,[...(groups.get(id)||[]),r]);}
    for(const [,rows] of [...groups].filter(([,rows])=>rows.length>=2).sort((a,b)=>b[1].length-a[1].length)){
      const row=addSafe(repeat,[kind,label(rows[0]),rows.length,rows.filter(openAtEnd).length,
        breakdown(rows),madridExcelDate(lastDate(rows)),rows.map(r=>r.id).join('; ')]);
      row.getCell(6).numFmt='dd/mm/yyyy hh:mm';
    }
  };
  repeatGroup('Vivienda',r=>r.dwelling_id||r.id,names);
  repeatGroup('Propietario',r=>r.responsible_at_event_user_id||r.id,owner);

  // 6. Resumen general, detrás de los reportes operativos.
  const summary=makeSheet(workbook,'Resumen semanal',['Indicador','Valor'],[46,42]);
  const summaryRows=[
    ['Comunidad',community.name],['Semana desde (Europe/Madrid)',period.start],
    ['Semana hasta (inclusive, Europe/Madrid)',shiftDay(period.end,-1)],
    ['Límite técnico exclusivo',provisionalCutoff?'Corte provisional: '+to:period.end],
    ['Estado del informe',provisionalCutoff?'PROVISIONAL · semana vigente · no constituye cierre semanal':'Semana cerrada'],
    ['Casos relevantes (IDs únicos)',relevant.length],
    ['Incidencias creadas',createdInPeriod.length],
    ['Creadas que siguen abiertas',openNew.length],
    ['Cerradas en la semana',closedThisWeek.length],
    ['Pendientes anteriores',previous.length],
    ['Viviendas afectadas',byDwelling.size],
    ['Propietarios atribuidos (incluye pendiente)',byOwner.size],
    ['Zona horaria de las fechas','Europe/Madrid (CET/CEST)'],
    ['Generado el (Madrid)',localParts(new Date()).date+' '+new Intl.DateTimeFormat('es-ES',{
      timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    }).format(new Date())],
    ['Criterio','Nuevas + cerradas + pendientes previas; cada ID cuenta una sola vez'],
    ['Nota histórica','Sin historial de reaperturas no es posible reconstruir transiciones intermedias']
  ];
  summaryRows.forEach(v=>addSafe(summary,v));
  const buffer=await workbook.xlsx.writeBuffer();
  return {bytes:new Uint8Array(buffer as ArrayBuffer),created:createdInPeriod.length,openNew:openNew.length,closedThisWeek:closedThisWeek.length,previous:previous.length};
}
async function saveReport(community:RecordRow, period:{start:string;end:string}, appUrl:string) {
  const current=await service.from('parking_weekly_reports').select('*').eq('community_id',community.id).eq('period_start',period.start).maybeSingle();
  if(current.error)throw current.error;
  if(current.data && current.data.period_end!==period.end) throw new Error('Stored report period mismatch');
  if(current.data?.state==='ready') return {status:'already_ready',community:community.slug,period};
  if(current.data && current.data.state!=='failed') return {status:'concurrent',community:community.slug,period};
  let record=current.data;
  if(!record) {
    const inserted=await service.from('parking_weekly_reports').insert({
      community_id:community.id,period_start:period.start,period_end:period.end
    }).select().single();
    if(inserted.error) {
      if(inserted.error.code==='23505')return {status:'concurrent',community:community.slug,period};
      throw inserted.error;
    }
    record=inserted.data;
  }
  try {
    const generated=await buildWorkbook(community,period,appUrl);
    const path=community.id+'/'+period.start+'/Informe_Incidencias_'+period.start+'.xlsx';
    // The original artifact is immutable. A retry reuses the existing XLSX,
    // even if new generation timestamps would change its bytes.
    const stored=await service.storage.from(bucket).download(path);
    if(!stored.error && stored.data){
      const oldBytes=new Uint8Array(await stored.data.arrayBuffer());
      if(oldBytes.length<4||oldBytes[0]!==0x50||oldBytes[1]!==0x4b)
        throw new Error('Existing weekly XLSX is not a valid ZIP container; manual review required');
    }else if(stored.error && /not found|404|object not found/i.test(String(stored.error.message||''))){
      const upload=await service.storage.from(bucket).upload(path,generated.bytes,{
        contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',upsert:false
      });
      if(upload.error)throw upload.error;
    }else if(stored.error){
      throw stored.error;
    }else{
      throw new Error('Cannot read original report artifact');
    }
    const update=await service.from('parking_weekly_reports').update({
      attachment_path:path,state:'ready',last_error:null,generated_at:new Date().toISOString()
    }).eq('id',record.id);
    if(update.error)throw update.error;
    const queued=await service.rpc('parking_queue_weekly_report',{report_id:record.id});
    // RPC is private; use a restricted public wrapper if supported by schema exposure.
    if(queued.error) {
      const admins=await adminRecipients(community.id);
      for(const admin of admins){
        const result=await service.from('parking_notification_outbox').upsert({
          community_id:community.id,event_type:'weekly.report',entity_id:record.id,
          recipient_user_id:admin.user_id,recipient_email:admin.email,recipient_kind:'ADMIN',attachment_path:path
        },{onConflict:'community_id,event_type,entity_id,recipient_email',ignoreDuplicates:true});
        if(result.error)throw result.error;
      }
    }
    return {status:'ready',community:community.slug,...generated};
  }catch(e){
    await service.from('parking_weekly_reports').update({state:'failed',last_error:String(e).slice(0,1000)}).eq('id',record.id);
    throw e;
  }
}
// Immutable private versions: never overwrite the previously published workbook.
function weeklyBase(communityId:string,periodStart:string) {
  return communityId+'/'+periodStart;
}
function weeklyOriginal(communityId:string,periodStart:string) {
  return weeklyBase(communityId,periodStart)+'/Informe_Incidencias_'+periodStart+'.xlsx';
}
function weeklyVersionPath(communityId:string,periodStart:string,versionId:string) {
  return weeklyBase(communityId,periodStart)+'/versions/'+versionId+'/informe.xlsx';
}
function allowedWeeklyPath(path:string,communityId:string,periodStart:string) {
  return path===weeklyOriginal(communityId,periodStart)||
    (path.startsWith(weeklyBase(communityId,periodStart)+'/versions/') &&
      /^\/versions\/[0-9a-f-]{36}\/informe\.xlsx$/i.test(path.slice(weeklyBase(communityId,periodStart).length)));
}
function validateCompletedWeek(start:string,end:string) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end))throw new Error('Invalid period format');
  const a=new Date(start+'T00:00:00Z'),b=new Date(end+'T00:00:00Z');
  if(!Number.isFinite(a.getTime())||!Number.isFinite(b.getTime())||a.toISOString().slice(0,10)!==start||b.toISOString().slice(0,10)!==end||a.getUTCDay()!==1||b.getTime()-a.getTime()!==7*86400000)
    throw new Error('Weekly period must be Monday to next Monday');
  if(madridMidnightUtc(end)>new Date().toISOString())throw new Error('Cannot regenerate an unfinished week');
}
async function readyWeeklyRow(communityId:string,start:string,end:string) {
  const query=await service.from('parking_weekly_reports').select('*')
    .eq('community_id',communityId).eq('period_start',start).maybeSingle();
  if(query.error)throw query.error;
  const record=query.data;
  if(!record||record.state!=='ready'||!record.attachment_path||record.period_end!==end)
    throw new Error('Ready weekly report not found for exact period');
  if(!allowedWeeklyPath(String(record.attachment_path),communityId,start))throw new Error('Unexpected stored report path');
  return record;
}
async function compareAndSwitchWeekly(record:RecordRow, nextPath:string) {
  let query=service.from('parking_weekly_reports').update({
    attachment_path:nextPath,generated_at:new Date().toISOString(),last_error:null
  }).eq('id',record.id).eq('community_id',record.community_id)
    .eq('period_start',record.period_start).eq('state','ready')
    .eq('attachment_path',record.attachment_path);
  query=record.generated_at==null?query.is('generated_at',null):query.eq('generated_at',record.generated_at);
  const result=await query.select('id');
  if(result.error)throw result.error;
  if((result.data||[]).length!==1)throw new Error('Report changed concurrently; no active version was switched');
}
async function readVersionManifest(path:string) {
  const response=await service.storage.from(bucket).download(path);
  if(response.error||!response.data)throw response.error||new Error('Version metadata not found');
  const manifest=JSON.parse(await response.data.text());
  if(!manifest||typeof manifest!=='object')throw new Error('Invalid version metadata');
  return manifest;
}
async function adminRecipients(communityId:string) {
  const memberships=assertData<RecordRow[]>(await service.from('community_members').select('user_id,roles,state').eq('community_id',communityId).eq('state','Activo'),'members');
  const ids=memberships.filter(m=>(m.roles||[]).includes('ADMIN')).map(m=>m.user_id);
  if(!ids.length)return [];
  const profiles=assertData<RecordRow[]>(await service.from('profiles').select('user_id,email,state').in('user_id',ids),'profiles');
  return profiles.filter(p=>p.state==='Activo'&&/^[^ @]+@[^ @]+\.[^ @]+$/.test(p.email||''));
}
function encode64(buffer:Uint8Array) {
  let text='';
  for(let i=0;i<buffer.length;i+=8192)text+=String.fromCharCode(...buffer.slice(i,i+8192));
  return btoa(text);
}
async function privateObjectExists(objectPath:string) {
  const parts=objectPath.split('/');
  const objectName=parts.pop()||'';
  const folder=parts.join('/');
  const listed=await service.storage.from(bucket).list(folder,{
    limit:100,
    search:objectName
  });
  if(listed.error)throw listed.error;
  return (listed.data||[]).some((entry:any)=>entry.name===objectName);
}
async function outboxBody(row:RecordRow,appUrl:string) {
  if(row.event_type==='weekly.report'){
    const textBody='Informe semanal de incidencias\n\nSe adjunta el informe semanal en Excel. Su contenido es confidencial.';
    return {
      subject: 'Informe semanal de incidencias - Parking Comunidad',
      htmlBody: '<p>Informe semanal de incidencias<br>Se adjunta el informe semanal en Excel. Su contenido es confidencial.</p>',
      textBody
    };
  }
  const table=row.event_type.startsWith('incident.')?'incidents':'requests';
  // case_missing_obsolete_v1: only obsolete creation notifications may be retired.
  // NEW: Only process incident.created if the incident is still 'Open'
  const res=await service.from(table).select('*',{count:'exact'}).eq('id',row.entity_id).eq('community_id',row.community_id).maybeSingle();
  if(res.error)throw res.error;
  if(!res.data){
    // If incident.created but incident is not open, return null
    // Transition to obsolete handled in processOutbox()
    if(row.event_type==='incident.created'||row.event_type==='request.created')return null;
    throw new Error('Missing case for non-creation event: '+row.event_type);
  }
  const e = res.data as RecordRow;
  const isIncident=table==='incidents';
  const target=isIncident?'openIncident':'openRequest';
  const link=appUrl+'?'+target+'='+encodeURIComponent(e.id);
  const label=isIncident?'Incidencia':'Solicitud';
  const text=row.event_type.endsWith('.created')?'Nueva '+label.toLowerCase() :
    (isIncident?'Incidencia cerrada':'Solicitud resuelta');
  // Do not expose internal close comments or third-party vehicle information.
  const body=[text,'Identificador: '+e.id,'Tipo: '+e.type,
    'Estado: '+e.state,'Abrir expediente (requiere iniciar sesión): '+link].join('\n');
  return {subject: label + ' - ' + (row.event_type.endsWith('.created') ? 'nuevo registro' : 'resolución'), htmlBody: body || '', textBody: text || ''};
}
async function processOutbox(appUrl:string,limit=20) {
  if(OPERATIONAL_EMAILS_DISABLED) return {sent:0,failed:0,blocked:0,mode:'MANUAL_ONLY'};
  const now=new Date();
  const data=assertData<RecordRow[]>(await service.from('parking_notification_outbox').select('*')
    .in('state',['pending','failed','sending']).order('created_at',{ascending:true}).limit(100),'outbox');
  let sent=0,failed=0,blocked=0;
  for(const row of data) {
    if(sent+failed>=limit)break;
    if(row.next_attempt_at && new Date(row.next_attempt_at)>now)continue;
    // A previous attempt in 'sending' may already have reached MailApp.
    // Never replay it automatically, even after its lease expires.
    if(row.state==='sending'){
      if(row.locked_until&&new Date(row.locked_until)>now)continue;
      const hold=await service.from('parking_notification_outbox').update({
        state:'failed',locked_until:null,
        last_error:'REVISIÓN MANUAL: envío previo en estado sending; entrega incierta.',
        next_attempt_at:'2099-12-31T00:00:00.000Z'
      }).eq('id',row.id).eq('state','sending');
      if(hold.error)throw hold.error;
      blocked++;
      continue;
    }
    const claim=await service.from('parking_notification_outbox').update({
      state:'sending',locked_until:new Date(Date.now()+120000).toISOString(),attempts:row.attempts+1
    }).eq('id',row.id).eq('state',row.state).eq('attempts',row.attempts).select('id').maybeSingle();
    if(claim.error||!claim.data)continue;
    let sendAttempted=false;
    try {
      if(row.recipient_user_id){
        const p=assertData<RecordRow>(await service.from('profiles').select('state').eq('user_id',row.recipient_user_id).single(),'recipient');
        const m=await service.from('community_members').select('state,roles').eq('community_id',row.community_id).eq('user_id',row.recipient_user_id).single();
        if(p.state!=='Activo'||m.error||m.data?.state!=='Activo'||(row.recipient_kind==='ADMIN'&&!(m.data.roles||[]).includes('ADMIN')))throw new Error('Recipient no longer authorized');
      }
      const message=await outboxBody(row,appUrl);
      if(message===null){
        const manualHold='2099-12-31T00:00:00.000Z';
        await service.from('parking_notification_outbox').update({
          state:'failed',locked_until:null,
          last_error:'Case no longer available; manual review required',
          next_attempt_at:manualHold
        }).eq('id',row.id).eq('state','sending');
        blocked++;
        continue;
      }
      const {subject, htmlBody, textBody}=message;
      const attachments:any[]=[];
      if(row.attachment_path){
        const download=await service.storage.from(bucket).download(row.attachment_path);
        if(download.error||!download.data)throw download.error||new Error('Missing attachment');
        const bytes=new Uint8Array(await download.data.arrayBuffer());
        if(bytes.length>12*1024*1024)throw new Error('Attachment exceeds size limit');
        attachments.push({filename:row.event_type==='weekly.report'?'Informe_semanal.xlsx':'Informe_incidencia.pdf',content:encode64(bytes)});
      }
      if(Deno.env.get('PARKING_EMAIL_DRY_RUN')!=='false'){
        // Preview is explicit: never mark an unsent notification as sent.
        await service.from('parking_notification_outbox').update({
          state:'pending',locked_until:null,attempts:row.attempts
        }).eq('id',row.id);
        blocked++;
        continue;
      }
      // Resolve active admins server-side. Owner notifications require admin copies.
      const ownerCopies = row.recipient_kind === 'OWNER'
        ? (await adminRecipients(row.community_id)).map((admin: RecordRow) => String(admin.email || '').trim().toLowerCase())
            .filter((email: string) => email !== String(row.recipient_email || '').trim().toLowerCase())
        : [];
      if (row.recipient_kind === 'OWNER' && !ownerCopies.length) {
        throw new Error('OWNER notification requires at least one active ADMIN in CC');
      }
      // Use Apps Script bridge for sending (no Gmail API fallback)
      sendAttempted=true;
      const bridgeResult = await sendViaAppsScriptBridge({
        outboxId: row.id,
        recipient: row.recipient_email||'',
        recipient_kind: row.recipient_kind,
        cc: ownerCopies,
        event_type: row.event_type,
        entity: {
          id: row.entity_id,
          community_id: row.community_id
        },
        attachments: attachments.length > 0 ? attachments : undefined
      });
      if (!bridgeResult.success) {
        // Marcar como ambiguo para revisión manual, no reintentar automáticamente
        const manualHold='2099-12-31T00:00:00.000Z';
        await service.from('parking_notification_outbox').update({
          state:'failed',locked_until:null,
          last_error:'Bridge delivery failed: manual review required',
          next_attempt_at:manualHold
        }).eq('id',row.id).eq('state','sending');
        blocked++;
        continue;
      }
      // Marcar como enviado solo cuando hay confirmación explícita del bridge
      const saved=await service.from('parking_notification_outbox').update({
        state:'sent',provider_message_id:bridgeResult.messageId,locked_until:null,next_attempt_at:'2099-12-31T00:00:00.000Z',
        sent_at:new Date().toISOString(),last_error:null
      }).eq('id',row.id).eq('state','sending');
      if(saved.error)throw saved.error;
      sent++;
    }catch(err) {
      // Do not blindly retry a message potentially accepted by Gmail.
      // A human must reconcile the mailbox and outbox record before requeueing.
      const manualHold='2099-12-31T00:00:00.000Z';
      const delay=sendAttempted?manualHold:
        new Date(Date.now()+Math.min(24,2**Math.min(row.attempts+1,5))*3600000).toISOString();
      const failure=await service.from('parking_notification_outbox').update({
        state:'failed',locked_until:null,
        last_error:(sendAttempted?'REVISIÓN MANUAL: entrega Apps Script/MailApp incierta. ':'')+String(err).slice(0,390),
        next_attempt_at:delay
      }).eq('id',row.id).eq('state','sending');
      if(failure.error)console.error('Could not preserve outbox failure state for '+row.id);
      failed++;
    }
  }
  return {sent,failed,blocked};
}
async function authenticatedAdmin(req:Request, communityId:string) {
  const token=(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'');
  if(!token)throw new Error('Missing authorization');
  const auth=await service.auth.getUser(token);
  if(auth.error||!auth.data.user)throw new Error('Invalid session');
  const id=auth.data.user.id;
  const p=assertData<RecordRow>(await service.from('profiles').select('is_root,state').eq('user_id',id).single(),'profile');
  if(p.state!=='Activo')throw new Error('Inactive profile');
  if(p.is_root)return id;
  const membership=assertData<RecordRow>(await service.from('community_members').select('roles,state').eq('community_id',communityId).eq('user_id',id).single(),'membership');
  if(membership.state!=='Activo'||!(membership.roles||[]).includes('ADMIN'))throw new Error('ADMIN required');
  return id;
}
// Official document authorization always evaluates the current session and property.
async function authenticatedOfficialPdfReader(req:Request, incident:RecordRow) {
  const token=(req.headers.get('authorization')||'').replace(/^Bearer\s+/i,'');
  if(!token)throw new Error('Missing authorization');
  const auth=await service.auth.getUser(token);
  if(auth.error||!auth.data.user)throw new Error('Invalid session');
  const id=auth.data.user.id;
  const profile=assertData<RecordRow>(await service.from('profiles').select('is_root,state').eq('user_id',id).single(),'profile');
  if(profile.state!=='Activo')throw new Error('Inactive profile');
  if(profile.is_root)return id;
  const membership=assertData<RecordRow>(await service.from('community_members').select('roles,state').eq('community_id',incident.community_id).eq('user_id',id).single(),'membership');
  if(membership.state!=='Activo')throw new Error('Inactive membership');
  const roles=Array.isArray(membership.roles)?membership.roles:[];
  if(roles.includes('ADMIN'))return id;
  if(!roles.includes('PROPIETARIO'))throw new Error('Not authorized to read official incident PDF');
  if(!incident.dwelling_id)throw new Error('Incident has no attributable dwelling');
  const dwelling=assertData<RecordRow[]>(await service.from('dwellings').select('id').eq('id',incident.dwelling_id).eq('community_id',incident.community_id).eq('responsible_user_id',id).limit(1),'authorized dwelling');
  if(!dwelling.length)throw new Error('Incident dwelling is not assigned to owner');
  return id;
}


/**
 * Admin recovery function for obsolete notifications.
 * READ-ONLY: Returns eligibility preview without modifying any records.
 * Per requirements: no update, no delete, no reactivate of historical obsolete records.
 * Can be called via RPC or admin endpoint.
 */
/**
 * Admin recovery function for obsolete notifications.
 * READ-ONLY: Returns eligibility preview without modifying any records.
 * Per requirements: no update, no delete, no reactivate of historical obsolete records.
 * Only incidents created from 2026-12-01 Europe/Madrid that remain 'Abierta' are eligible.
 */
async function adminRecoverObsoleteOutbox(communityId: string) {
  // Preview only; source is incidents, NOT the historical obsolete queue.
  // Candidates are (incident, active ADMIN) pairs, regardless of old outbox history.
  const admins = await adminRecipients(communityId);
  if (!admins.length) throw new Error('No active admins found for community');
  const cutoff = '2026-11-30T23:00:00.000Z'; // 2026-12-01 00:00 Europe/Madrid

  async function allPages(makeQuery: () => any, label: string) {
    const rows: any[] = [];
    for (let page = 0; page < 100; page++) {
      const offset = page * 500;
      const response = await makeQuery().order('id', { ascending: true })
        .range(offset, offset + 499);
      if (response.error) throw new Error(label + ': ' + response.error.message);
      const batch = response.data || [];
      rows.push(...batch);
      if (batch.length < 500) return rows;
    }
    throw new Error(label + ': pagination limit reached; refusing partial preview');
  }

  const [incidents, outbox, recoveries] = await Promise.all([
    allPages(() => service.from('incidents')
      .select('id,state,community_id,created_at')
      .eq('community_id', communityId).eq('state', 'Abierta')
      .gte('created_at', cutoff), 'incidents'),
    allPages(() => service.from('parking_notification_outbox')
      .select('id,entity_id,recipient_email,state')
      .eq('community_id', communityId).eq('event_type', 'incident.created'), 'outbox'),
    allPages(() => service.from('parking_recovery_queue')
      .select('id,incident_id,recipient_email,state')
      .eq('community_id', communityId), 'recovery queue')
  ]);

  const keyOf = (id: string, email: string) => id + ':' + String(email || '').trim().toLowerCase();
  const outboxByKey = new Map<string, any[]>();
  for (const row of outbox) {
    const key = keyOf(row.entity_id, row.recipient_email);
    outboxByKey.set(key, [...(outboxByKey.get(key) || []), row]);
  }
  const recoveryByKey = new Map<string, any>();
  for (const row of recoveries)
    recoveryByKey.set(keyOf(row.incident_id, row.recipient_email), row);

  const eligible: any[] = [];
  const excluded: any[] = [];
  const seen = new Set<string>();
  for (const incident of incidents) {
    for (const admin of admins) {
      const email = String(admin.email || '').trim().toLowerCase();
      const key = keyOf(incident.id, email);
      if (seen.has(key)) continue;
      seen.add(key);
      const recovery = recoveryByKey.get(key);
      if (recovery) {
        excluded.push({entityId: incident.id, recipient: email,
          reason: 'already_in_recovery_queue', recovery_id: recovery.id, recovery_state: recovery.state});
        continue;
      }
      const history = outboxByKey.get(key) || [];
      const active = history.find((r: any) => r.state !== 'obsolete');
      if (active) {
        excluded.push({entityId: incident.id, recipient: email,
          reason: 'already_in_outbox', outbox_id: active.id, outbox_state: active.state});
        continue;
      }
      const obsolete = history.find((r: any) => r.state === 'obsolete');
      eligible.push({
        obsoleteId: obsolete?.id || null, entityId: incident.id,
        eventType: 'incident.created', recipient: email,
        incidentState: 'Abierta', createdAt: incident.created_at
      });
    }
  }

  return {
    status: 'preview-only', communityId,
    incidentCount: incidents.length, activeAdminCount: admins.length,
    eligible: eligible.length, excluded: excluded.length,
    candidates: eligible, excludedDetails: excluded
  };
}

/**
 * Admin recovery execution: creates recovery queue entries for eligible incident.created notifications
 * executed only when explicitly called by ROOT user with explicit confirmation.
 * Does NOT modify the 139 historical obsolete records.
 * Idempotent: running twice produces no duplicates (UNIQUE constraint on recovery queue).
 * Re-verifies incident state before creating recovery entry.
 * Returns preview + execution summary.
 */
async function adminExecuteRecovery(req:Request, communityId: string, body:Record<string, unknown>) {
  const isRoot = await isAdminRoot(req, communityId);
  if (!isRoot) throw new Error('ROOT access required');

  // Check for explicit confirmation parameter
  const confirm = body.confirm === true;

  if (!confirm) {
    // Return preview only if no confirmation
    const preview = await adminRecoverObsoleteOutbox(communityId);
    return {
      status: 'preview-only-confirmation-required',
      preview,
      message: 'Preview only. Set confirm=true to execute recovery.'
    };
  }

  // Get preview first
  const preview = await adminRecoverObsoleteOutbox(communityId);

  const recoverable = preview.candidates || [];
  const alreadyInQueue: any[] = [];
  const newlyCreated: any[] = [];
  const failed: any[] = [];

  for (const cand of recoverable) {
    // Re-verify incident is still open (double-check)
    const incident = await service.from('incidents')
      .select('id, state, community_id, created_at')
      .eq('id', cand.entityId)
      .eq('community_id', communityId)
      .maybeSingle();

    if (!incident.data || incident.data.state !== 'Abierta') {
      failed.push({ ...cand, reason: 'incident_closed_or_missing' });
      continue;
    }

    // Check cutoff date again
    const cutoff = new Date('2026-12-01T00:00:00+01:00');
    const createdAt = new Date(incident.data.created_at);
    if (createdAt < cutoff) {
      failed.push({ ...cand, reason: 'before_cutoff_date' });
      continue;
    }

    // Recipients may lose ADMIN membership between preview and confirmation.
    const activeAdmins = await adminRecipients(communityId);
    if (!activeAdmins.some(a => String(a.email || '').trim().toLowerCase() === cand.recipient)) {
      failed.push({ ...cand, reason: 'recipient_no_longer_admin' });
      continue;
    }

    // Check if already in recovery queue (should be caught in preview but double-check)
    const existingRecovery = await service.from('parking_recovery_queue')
      .select('id, state')
      .eq('community_id', communityId)
      .eq('incident_id', cand.entityId)
      .eq('recipient_email', cand.recipient)
      .maybeSingle();

    if (existingRecovery.data) {
      alreadyInQueue.push({ ...cand, reason: 'already_in_recovery_queue', recovery_id: existingRecovery.data.id });
      continue;
    }

    // Create new recovery queue record
    const newRecord = await service.from('parking_recovery_queue').insert({
      community_id: communityId,
      incident_id: cand.entityId,
      recipient_email: cand.recipient,
      recipient_kind: 'ADMIN',
      state: 'pending',
      original_obsolete_id: cand.obsoleteId,
      created_at: new Date().toISOString()
    }).select().single();

    if (newRecord.error) {
      failed.push({ ...cand, reason: newRecord.error.message });
      continue;
    }

    newlyCreated.push({
      ...cand,
      newRecoveryId: newRecord.data.id,
      status: 'pending'
    });
  }

  return {
    status: 'execution-complete',
    preview: {
      eligible: preview.eligible,
      excluded: preview.excluded
    },
    alreadyInQueue: alreadyInQueue.length,
    newlyCreated: newlyCreated.length,
    failed: failed.length,
    details: {
      newlyCreated,
      alreadyInQueue,
      failed
    }
  };
}

/**
 * Process the recovery queue - called by the tick worker
 * Similar to processOutbox but for recovery queue
 */
async function processRecoveryQueue(appUrl: string, limit = 20) {
  if (OPERATIONAL_EMAILS_DISABLED) return { sent: 0, failed: 0, blocked: 0, mode: 'MANUAL_ONLY' };

  const now = new Date();
  const data = await service.from('parking_recovery_queue')
    .select('*')
    .in('state', ['pending', 'failed', 'sending'])
    .order('created_at', { ascending: true })
    .limit(limit);

  if (data.error) throw data.error;

  let sent = 0, failed = 0, blocked = 0;

  for (const row of data.data || []) {
    if (sent + failed >= limit) break;
    if (row.next_attempt_at && new Date(row.next_attempt_at) > now) continue;
    // A lease expiry is not evidence that the earlier bridge call failed.
    // Hold for manual reconciliation; never automatically resend a sending row.
    if (row.state === 'sending') {
      if (row.locked_until && new Date(row.locked_until) > now) continue;
      const hold = await service.from('parking_recovery_queue').update({
        state: 'failed',
        locked_until: null,
        last_error: 'REVISIÓN MANUAL: envío previo en estado sending; entrega incierta.',
        next_attempt_at: '2099-12-31T00:00:00.000Z'
      }).eq('id', row.id).eq('state', 'sending');
      if (hold.error) throw hold.error;
      blocked++;
      continue;
    }

    const claim = await service.from('parking_recovery_queue').update({
      state: 'sending',
      locked_until: new Date(Date.now() + 120000).toISOString(),
      attempts: row.attempts + 1
    }).eq('id', row.id).eq('state', row.state).eq('attempts', row.attempts).select('id').maybeSingle();

    if (claim.error || !claim.data) continue;

    try {
      // Re-verify incident is still open before sending
      const incident = await service.from('incidents')
        .select('id, state, community_id, observed_plate, type, priority, description, dwelling_id, occurred_at')
        .eq('id', row.incident_id)
        .eq('community_id', row.community_id)
        .maybeSingle();

      if (!incident.data || incident.data.state !== 'Abierta') {
        await service.from('parking_recovery_queue').update({
          state: 'failed',
          locked_until: null,
          last_error: 'Incident no longer open',
          next_attempt_at: '2099-12-31T00:00:00.000Z'
        }).eq('id', row.id).eq('state', 'sending');
        blocked++;
        continue;
      }

      // Recheck active ADMIN membership immediately before delivery.
      const currentAdmins = await adminRecipients(row.community_id);
      if (!currentAdmins.some((admin: RecordRow) =>
        String(admin.email || '').trim().toLowerCase() ===
        String(row.recipient_email || '').trim().toLowerCase())) {
        await service.from('parking_recovery_queue').update({
          state: 'failed', locked_until: null,
          last_error: 'Recipient no longer an active ADMIN; manual review required',
          next_attempt_at: '2099-12-31T00:00:00.000Z'
        }).eq('id', row.id).eq('state', 'sending');
        blocked++;
        continue;
      }

      // Build message using existing outboxBody logic but adapted for recovery
      
      const e = incident.data;
      const link = appUrl + '?openIncident=' + encodeURIComponent(e.id);
      const bodyText = [
        'Nueva incidencia',
        'Identificador: ' + e.id,
        'Tipo: ' + e.type,
        'Estado: ' + e.state,
        'Matrícula: ' + (e.observed_plate || '--'),
        'Prioridad: ' + (e.priority || 'Normal'),
        'Descripción: ' + (e.description || 'Sin descripción'),
        'Abrir expediente (requiere iniciar sesión): ' + link
      ].join('\n');

      const subject = 'Incidencia - nuevo registro';

      const attachments: any[] = [];
      if (row.attachment_path) {
        const download = await service.storage.from(bucket).download(row.attachment_path);
        if (download.error || !download.data) throw download.error || new Error('Missing attachment');
        const bytes = new Uint8Array(await download.data.arrayBuffer());
        if (bytes.length > 12 * 1024 * 1024) throw new Error('Attachment exceeds size limit');
        attachments.push({ filename: 'Informe_incidencia.pdf', content: encode64(bytes) });
      }

      // Honour the same dry-run setting as the primary outbox.
      if (Deno.env.get('PARKING_EMAIL_DRY_RUN') !== 'false') {
        await service.from('parking_recovery_queue').update({
          state: 'pending', locked_until: null, attempts: row.attempts
        }).eq('id', row.id).eq('state', 'sending');
        blocked++;
        continue;
      }

      const bridgeResult = await sendViaAppsScriptBridge({
        outboxId: row.id,
        recipient: row.recipient_email,
        event_type: 'incident.created',
        entity: {
          id: row.incident_id,
          community_id: row.community_id,
          plate: e.observed_plate,
          type: e.type,
          priority: e.priority,
          description: e.description,
          dwelling_id: e.dwelling_id,
          occurred_at: e.occurred_at
        },
        attachments: attachments.length > 0 ? attachments : undefined
      });

      if (!bridgeResult.success) {
        const manualHold = '2099-12-31T00:00:00.000Z';
        await service.from('parking_recovery_queue').update({
          state: 'failed',
          locked_until: null,
          last_error: 'Bridge delivery failed: manual review required',
          next_attempt_at: manualHold
        }).eq('id', row.id).eq('state', 'sending');
        blocked++;
        continue;
      }

      // Mark as sent
      const saved = await service.from('parking_recovery_queue').update({
        state: 'sent',
        provider_message_id: bridgeResult.messageId,
        locked_until: null,
        next_attempt_at: '2099-12-31T00:00:00.000Z',
        sent_at: new Date().toISOString(),
        last_error: null
      }).eq('id', row.id).eq('state', 'sending');

      if (saved.error) throw saved.error;
      sent++;

    } catch (err) {
      const manualHold = '2099-12-31T00:00:00.000Z';
      await service.from('parking_recovery_queue').update({
        state: 'failed',
        locked_until: null,
        last_error: 'REVISIÓN MANUAL: entrega Apps Script/MailApp incierta. ' + String(err).slice(0, 390),
        next_attempt_at: manualHold
      }).eq('id', row.id).eq('state', 'sending');
      failed++;
    }
  }

  return { sent, failed, blocked };
}

async function isAdminRoot(req:Request, communityId: string): Promise<boolean> {
  // Extract auth token from headers
  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '');

  if (!token) throw new Error('Missing authorization token');

  // Verify token with Supabase
  const auth = await service.auth.getUser(token);
  if (auth.error || !auth.data.user) throw new Error('Invalid session');

  const userId = auth.data.user.id;

  // Check profile for root status and active state
  const profile = await service.from('profiles').select('is_root, state').eq('user_id', userId).single();

  if (profile.error || !profile.data) throw new Error('Profile not found');

  if (profile.data.state !== 'Activo') throw new Error('Inactive profile');

  return profile.data.is_root === true;
}
Deno.serve(async (req:Request)=>{
  const origin=req.headers.get('origin');
  if(req.method==='OPTIONS')return optionsResponse(origin);
  if(req.method!=='POST'||!isAllowedOrigin(origin))return jsonResponse(403,{error:'Forbidden'},origin);
  if(!url||!serviceKey)return jsonResponse(503,{error:'Server not configured'},origin);
  try {
    const body=await req.json();
    const action=String(body.action||'');
    const appUrl=String(Deno.env.get('PARKING_APP_URL')||'').replace(/\/$/,'');
    if(!/^https:\/\//.test(appUrl)&&!/^http:\/\/127\.0\.0\.1(?::\d+)?/.test(appUrl))throw new Error('PARKING_APP_URL missing or invalid');
    if(action==='tick') {
      const secret=Deno.env.get('PARKING_CRON_SECRET');
      if(!secret||req.headers.get('x-parking-cron-secret')!==secret)throw new Error('Unauthorized scheduler');
      const local=localParts();
      const reports=[];
      if(local.weekday==='Mon'&&local.hour>=8) {
        const period=previousWeek();
        const communities=assertData<RecordRow[]>(await service.from('communities').select('id,name,slug').eq('state','Activo'),'communities');
        for(const c of communities)try{reports.push(await saveReport(c,period,appUrl))}catch(e){reports.push({community:c.slug,error:String(e)})}
      }
      const outbox=await processOutbox(appUrl);
      const recovery=await processRecoveryQueue(appUrl);
      return jsonResponse(200,{ok:true,local,reports,outbox,recovery,dryRun:OPERATIONAL_EMAILS_DISABLED||Deno.env.get('PARKING_EMAIL_DRY_RUN')!=='false'},origin);
    }
    // The official PDF is authorized by the incident and stored privately.
    // Historic incidents may legitimately have no notification recipients.
    if(action==='download-official-pdf') {
      const incidentId=String(body.incident_id||'');
      if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(incidentId))throw new Error('Invalid incident id');
      const incident=assertData<RecordRow>(await service.from('incidents')
        .select('id,community_id,dwelling_id,state').eq('id',incidentId).single(),'incident');
      await authenticatedOfficialPdfReader(req,incident);
      if(incident.state!=='Cerrada')throw new Error('Official PDF requires a closed case');
      const expected=incident.community_id+'/incidents/'+incident.id+'/informe-oficial.pdf';
      if(!await privateObjectExists(expected)){
        return jsonResponse(200,{
          ok:false,
          missing:true,
          code:'PDF_NOT_FOUND',
          message:'El PDF oficial todavía no está preparado.'
        },origin);
      }
      const signed=await service.storage.from(bucket).createSignedUrl(expected,60);
      if(signed.error||!signed.data?.signedUrl)throw signed.error||new Error('Official PDF missing from private storage');
      return jsonResponse(200,{ok:true,url:signed.data.signedUrl},origin);
    }
    if(action==='upload-pdf') {
      const incidentId=String(body.incident_id||'');
      const audience=String(body.audience||'');
      if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(incidentId))throw new Error('Invalid incident id');
      if(audience!=='ADMIN')throw new Error('Only the official incident PDF can be uploaded');
      const incident=assertData<RecordRow>(
        await service.from('incidents').select('id,community_id,state').eq('id',incidentId).single(),
        'incident'
      );
      await authenticatedAdmin(req,incident.community_id);
      if(incident.state!=='Cerrada')throw new Error('Only closed incidents accept final reports');
      const encoded=String(body.pdf_base64||'');
      if(encoded.length<100||encoded.length>14000000||!/^[A-Za-z0-9+/=]+$/.test(encoded)){
        throw new Error('Invalid PDF encoding or size');
      }
      const raw=atob(encoded);
      if(raw.length>10*1024*1024||!raw.startsWith('%PDF-')||!raw.slice(-4096).includes('%%EOF')){
        throw new Error('Invalid PDF or too large');
      }
      const bytes=Uint8Array.from(raw, c=>c.charCodeAt(0));
      const path=incident.community_id+'/incidents/'+incident.id+'/informe-oficial.pdf';
      // No reemplazar un documento ya enviado o en proceso de envio.
      const existing=await service.from('parking_notification_outbox').select('id,state,recipient_kind')
        .eq('community_id',incident.community_id).eq('event_type','incident.closed')
        .eq('entity_id',incident.id).in('recipient_kind',['ADMIN','OWNER']);
      if(existing.error)throw existing.error;
      const targets=existing.data||[];
      if(targets.some(r=>!['pending','failed'].includes(r.state)))
        throw new Error('El PDF oficial ya fue enviado o está en proceso de envío y no puede reemplazarse.');

      const alreadyStored=await privateObjectExists(path);
      if(!alreadyStored){
        const upload=await service.storage.from(bucket).upload(path,bytes,{
          upsert:false,
          contentType:'application/pdf'
        });
        if(upload.error)throw upload.error;
      }

      if(targets.length){
        const queued=await service.from('parking_notification_outbox').update({attachment_path:path})
          .eq('community_id',incident.community_id).eq('event_type','incident.closed')
          .eq('entity_id',incident.id).in('recipient_kind',['ADMIN','OWNER'])
          .in('state',['pending','failed']).select('id');
        if(queued.error)throw queued.error;
        if((queued.data||[]).length!==targets.length)
          throw new Error('El PDF no pudo vincularse a todos los destinatarios pendientes.');
      }

      return jsonResponse(200,{
        ok:true,
        audience:'ALL',
        attached:true,
        alreadyStored,
        historical:targets.length===0,
        recipientCount:targets.length
      },origin);
    }
    if(action==='download-current-weekly-report') {
      const communityId=String(body.community_id||'');
      if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(communityId))throw new Error('Invalid community id');
      await authenticatedAdmin(req,communityId);
      const community=assertData<RecordRow>(await service.from('communities')
        .select('id,name,slug').eq('id',communityId).single(),'community');
      const now=new Date();
      const period=currentWeek(now);
      // Direct binary response: no Storage write, no official version, no outbox.
      const result=await buildWorkbook(community,period,appUrl,now);
      const filename='Informe_Incidencias_PROVISIONAL_'+period.start+'_al_'+shiftDay(period.end,-1)+'.xlsx';
      return new Response(result.bytes,{
        status:200,
        headers:{
          ...corsHeaders(origin),
          'content-type':'application/octet-stream',
          'content-disposition':'attachment; filename="'+filename+'"',
          'cache-control':'no-store',
          'x-content-type-options':'nosniff'
        }
      });
    }
    if(action==='weekly-manual') {
      const communityId=String(body.community_id||'');
      await authenticatedAdmin(req,communityId);
      const c=assertData<RecordRow>(await service.from('communities').select('id,name,slug').eq('id',communityId).single(),'community');
      const period=previousWeek();
      const report=await saveReport(c,period,appUrl);
      return jsonResponse(200,{ok:true,report,period},origin);
    }
    if(action==='regenerate-weekly-report' || action==='list-weekly-report-versions' || action==='restore-weekly-report') {
      const communityId=String(body.community_id||'');
      const start=String(body.period_start||'');
      const end=String(body.period_end||'');
      if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(communityId))throw new Error('Invalid community id');
      validateCompletedWeek(start,end);
      const actor=await authenticatedAdmin(req,communityId);
      const row=await readyWeeklyRow(communityId,start,end);
      const base=weeklyBase(communityId,start);
      if(action==='list-weekly-report-versions') {
        const entries=await service.storage.from(bucket).list(base+'/versions',{limit:100});
        if(entries.error)throw entries.error;
        const versions=[];
        for(const e of entries.data||[]) {
          if(!/^[0-9a-f-]{36}$/i.test(e.name))continue;
          try {
            const metadata=await readVersionManifest(base+'/versions/'+e.name+'/manifest.json');
            if(metadata.community_id!==communityId||metadata.period_start!==start||metadata.period_end!==end||
              metadata.path!==weeklyVersionPath(communityId,start,e.name))continue;
            versions.push({id:e.name,generated_at:metadata.created_at,
              actor_id:metadata.actor_id,active:row.attachment_path===metadata.path});
          } catch (_) { /* exclude incomplete/invalid versions */ }
        }
        versions.sort((a,b)=>String(b.generated_at).localeCompare(String(a.generated_at)));
        return jsonResponse(200,{ok:true,versions,
          original:{id:'original',active:row.attachment_path===weeklyOriginal(communityId,start)},
          period:{start,end}},origin);
      }
      if(action==='regenerate-weekly-report') {
        const community=assertData<RecordRow>(await service.from('communities')
          .select('id,name,slug').eq('id',communityId).single(),'community');
        // Build first. Preserve the current report and its notification records throughout.
        const generated=await buildWorkbook(community,{start,end},appUrl);
        const versionId=crypto.randomUUID();
        const path=weeklyVersionPath(communityId,start,versionId);
        const manifestPath=base+'/versions/'+versionId+'/manifest.json';
        const manifest={schema:1,community_id:communityId,period_start:start,period_end:end,
          actor_id:actor,created_at:new Date().toISOString(),path,previous_path:row.attachment_path};
        const uploaded=await service.storage.from(bucket).upload(path,generated.bytes,{
          contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',upsert:false
        });
        if(uploaded.error)throw uploaded.error;
        const metadata=await service.storage.from(bucket).upload(manifestPath,
          new Blob([JSON.stringify(manifest)],{type:'application/json'}),
          {contentType:'application/json',upsert:false});
        if(metadata.error)throw metadata.error;
        await compareAndSwitchWeekly(row,path);
        // No outbox, no notifications, no deletion of earlier XLSX versions.
        return jsonResponse(200,{ok:true,status:'regenerated',version_id:versionId,period:{start,end},
          counts:{created:generated.created,closed:generated.closedThisWeek,previous:generated.previous}},origin);
      }
      const requested=String(body.version_id||'');
      if(requested!=='original'&&!/^[0-9a-f-]{36}$/i.test(requested))throw new Error('Invalid version id');
      const target=requested==='original'?weeklyOriginal(communityId,start):weeklyVersionPath(communityId,start,requested);
      if(requested!=='original') {
        const manifest=await readVersionManifest(base+'/versions/'+requested+'/manifest.json');
        if(manifest.community_id!==communityId||manifest.period_start!==start||manifest.period_end!==end||manifest.path!==target)
          throw new Error('Version does not belong to requested report');
      }
      // Validate private target exists before attempting a compare-and-switch.
      if(!await privateObjectExists(target))throw new Error('Selected historical XLSX missing');
      if(row.attachment_path===target)return jsonResponse(200,{ok:true,status:'already_active',period:{start,end}},origin);
      const auditId=crypto.randomUUID();
      const intentPath=base+'/restore-audit/'+auditId+'.json';
      const intent={schema:1,event:'restore-request',community_id:communityId,period_start:start,
        period_end:end,actor_id:actor,created_at:new Date().toISOString(),from_path:row.attachment_path,to_path:target};
      const archived=await service.storage.from(bucket).upload(intentPath,
        new Blob([JSON.stringify(intent)],{type:'application/json'}),
        {contentType:'application/json',upsert:false});
      if(archived.error)throw archived.error;
      await compareAndSwitchWeekly(row,target);
      // Separate immutable receipt: the original intent remains even if switch fails.
      const receiptPath=base+'/restore-audit/'+auditId+'-completed.json';
      const receipt=await service.storage.from(bucket).upload(receiptPath,
        new Blob([JSON.stringify({...intent,event:'restore-completed',completed_at:new Date().toISOString()})],
          {type:'application/json'}),
        {contentType:'application/json',upsert:false});
      if(receipt.error)throw new Error('Restoration changed active XLSX, but completion receipt failed: '+receipt.error.message);
      return jsonResponse(200,{ok:true,status:'restored',audit_id:auditId,period:{start,end}},origin);
    }
    if(action==='download-weekly-report') {
      const communityId=String(body.community_id||'');
      const periodStart=String(body.period_start||'');
      const periodEnd=String(body.period_end||'');
      if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(communityId))throw new Error('Invalid community id');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(periodStart)||!/^\d{4}-\d{2}-\d{2}$/.test(periodEnd))throw new Error('Invalid report period format (YYYY-MM-DD)');
      await authenticatedAdmin(req,communityId);
      const report=await service.from('parking_weekly_reports').select('*').eq('community_id',communityId).eq('period_start',periodStart).maybeSingle();
      if(report.error)throw report.error;
      if(!report.data)return jsonResponse(404,{ok:false,error:'Report not found'},origin);
      if(report.data.state!=='ready' || !report.data.attachment_path)return jsonResponse(400,{ok:false,error:'Report not ready'},origin);
      if(report.data.period_end!==periodEnd)return jsonResponse(400,{ok:false,error:'Report period mismatch'},origin);
      // Verify the attachment path belongs to this community and period
      const expectedPath=communityId+'/'+periodStart+'/Informe_Incidencias_'+periodStart+'.xlsx';
      if(!allowedWeeklyPath(String(report.data.attachment_path),communityId,periodStart))return jsonResponse(400,{ok:false,error:'Report path mismatch'},origin);
      const signed=await service.storage.from(bucket).createSignedUrl(report.data.attachment_path,60);
      if(signed.error||!signed.data?.signedUrl)throw signed.error||new Error('Report file missing from private storage');
      return jsonResponse(200,{ok:true,url:signed.data.signedUrl,period_start:periodStart,period_end:periodEnd},origin);
    }
    if(action==='list-weekly-reports') {
      const communityId=String(body.community_id||'');
      if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(communityId))throw new Error('Invalid community id');
      await authenticatedAdmin(req,communityId);
      const {data,error}=await service.from('parking_weekly_reports').select('id,period_start,period_end,state,generated_at').eq('community_id',communityId).eq('state','ready').order('period_start',{ascending:false});
      if(error)throw error;
      return jsonResponse(200,{ok:true,reports:data||[]},origin);
    }

    // Admin recovery preview - READ ONLY
    if(action==='admin-recovery-preview') {
      const communityId=String(body.community_id||'');
      if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(communityId))throw new Error('Invalid community id');
      await authenticatedAdmin(req,communityId);
      const preview=await adminRecoverObsoleteOutbox(communityId);
      return jsonResponse(200,{ok:true,preview},origin);
    }
    // Admin recovery execution - ROOT only, explicit confirmation required
    if(action==='admin-recovery-execute') {
      const communityId=String(body.community_id||'');
      if(!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(communityId))throw new Error('Invalid community id');
      const result=await adminExecuteRecovery(req,communityId,body);
      return jsonResponse(200,{ok:true,result},origin);
    }

return jsonResponse(400,{error:'Unknown action'},origin);
  }catch(e){return jsonResponse(400,{error:String(e)},origin)}
});
