// GROUPED dispatch only: one provider request per event, no legacy outbox sends.
// Every send requires three independent gates: kill switch OFF, explicit grouped
// opt-in ON, and a valid UTC quarantine cutoff. No provider retry on ambiguity.
import {makeGroupedEmail} from './grouped-mail.ts';
import {sendViaResend} from './resend-mail.ts';
import type {ResendMail,ResendConfig} from './resend-mail.ts';

type Row=Record<string,any>;
export type GroupedWorkerSettings={
  disabled:boolean; enabled:boolean; dryRun:boolean;
  cutoff:string|null;resend:ResendConfig;
};
export type GroupedWorkerDependencies={
  send:(mail:ResendMail,env:ResendConfig)=>Promise<string>;
};
const depsDefault:GroupedWorkerDependencies={send:sendViaResend};
const bucket='parking-private-reports';
const RE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function read<T>(result:{data:T|null;error:any},label:string):T{
  if(result.error)throw new Error(label+': '+String(result.error.message||result.error));
  return result.data as T;
}
export function validGroupedCutoff(cutoff:string|null):cutoff is string{
  if(!cutoff||!RE.test(cutoff))return false;
  const n=Date.parse(cutoff);
  return Number.isFinite(n)&&new Date(n).toISOString()===cutoff;
}
function expectedPath(row:Row):string{
  if(row.event_type==='incident.created'||row.event_type==='incident.closed')
    return row.community_id+'/incidents/'+row.entity_id+'/'+
      (row.event_type==='incident.created'?'opening-':'closing-')+row.id+'.pdf';
  if(row.event_type==='weekly.report'){
    const period=String(row.period_start||'');
    const base=row.community_id+'/'+period+'/';
    const original=base+'Informe_Incidencias_'+period+'.xlsx';
    const path=String(row.attachment_path||'');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(period)||
      (path!==original&&!new RegExp('^'+row.community_id+'/'+period+
         '/versions/[0-9a-f-]{36}/informe\\.xlsx$','i').test(path)))
      throw new Error('Invalid immutable weekly workbook path');
    return path;
  }
  if(row.attachment_path)throw new Error('Unexpected request attachment');
  return '';
}
function checked(bytes:Uint8Array,kind:'pdf'|'xlsx'):void{
  if(bytes.length<10||bytes.length>12*1024*1024)throw new Error('Attachment size invalid');
  if(kind==='pdf'){
    if(new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-'||
       !new TextDecoder().decode(bytes.slice(-1024)).includes('%%EOF'))
      throw new Error('Invalid immutable PDF');
    // Prior worker versions wrote a short ASCII one-page document at the
    // same event path. Never treat that obsolete fallback as an official PDF.
    if(new TextDecoder().decode(bytes.slice(0,80)).includes('%Parking Comunidad'))
      throw new Error('LEGACY_REDUCED_PDF_FORBIDDEN: official document required');
  }else if(bytes[0]!==0x50||bytes[1]!==0x4b||bytes[2]!==0x03||bytes[3]!==0x04)
    throw new Error('Invalid XLSX container');
}
function b64(bytes:Uint8Array):string{
  let result='';
  for(let i=0;i<bytes.length;i+=8192)
    result+=String.fromCharCode(...bytes.slice(i,i+8192));
  return btoa(result);
}
async function eventMembers(service:any,communityId:string){
  const members=read<Row[]>(await service.from('community_members')
    .select('user_id,community_id,state,roles').eq('community_id',communityId),'members')||[];
  const ids=[...new Set(members.map(x=>x.user_id))];
  if(!ids.length)throw new Error('No community memberships');
  const profiles=read<Row[]>(await service.from('profiles')
    .select('user_id,email,state').in('user_id',ids),'profiles')||[];
  const p=new Map(profiles.map(x=>[x.user_id,x]));
  return members.map(m=>({
    user_id:m.user_id,community_id:m.community_id,
    email:String(p.get(m.user_id)?.email||''),
    membership_state:String(m.state),profile_state:String(p.get(m.user_id)?.state||''),
    roles:Array.isArray(m.roles)?m.roles:[]
  }));
}
async function verifyCase(service:any,row:Row):Promise<Row|null>{
  if(row.event_type==='weekly.report')return {id:row.entity_id,community_id:row.community_id};
  const table=row.event_type.startsWith('incident.')?'incidents':'requests';
  return read<Row|null>(await service.from(table).select('id,community_id,state,created_at')
    .eq('community_id',row.community_id).eq('id',row.entity_id).maybeSingle(),'case existence');
}
// Historical recovery is strictly bounded and open-only, regardless of the
// later date when a held dispatch is manually approved.
const RECOVERY_START='2026-12-06T23:00:00.000Z'; // 7 Dec 00:00 Madrid
const RECOVERY_END='2026-12-08T19:27:09.000Z';
function recoveryStillEligible(row:Row,incident:Row|null):boolean{
  if(row.origin!=='recovery')return true;
  if(row.event_type!=='incident.created'||!incident||incident.state!=='Abierta')return false;
  const when=Date.parse(String(incident.created_at||''));
  return Number.isFinite(when)&&when>=Date.parse(RECOVERY_START)&&when<Date.parse(RECOVERY_END);
}
async function legacyAlreadySent(service:any,row:Row):Promise<boolean>{
  if(row.origin!=='recovery')return false;
  const result=await service.from('parking_notification_outbox').select('id')
    .eq('community_id',row.community_id).eq('event_type','incident.created')
    .eq('entity_id',row.entity_id).eq('state','sent').limit(1);
  return (read<Row[]>(result,'legacy audit')||[]).length>0;
}
async function artifact(service:any,row:Row){
  const path=expectedPath(row);
  if(!path)return [];
  if(row.attachment_path && row.attachment_path!==path)
    throw new Error('Attachment path does not match immutable grouped event');
  if(row.event_type.startsWith('incident.') &&
     (!row.event_snapshot||typeof row.event_snapshot!=='object'||
       Array.isArray(row.event_snapshot)))
    throw new Error('Missing immutable incident event snapshot');
  const storage=service.storage.from(bucket);
  let uploaded=await storage.download(path);
  if(uploaded.error||!uploaded.data){
    const reason=String(uploaded.error?.message||'');
    if(!/not found|404|object not found/i.test(reason))
      throw new Error('Unable to verify private attachment before upload');
    if(row.event_type==='weekly.report')
      throw new Error('Weekly report attachment missing');
    if(row.event_type==='incident.created')
      throw new Error('OFFICIAL_OPENING_PDF_REQUIRED: official event PDF absent; no email may be sent');
    if(row.event_type!=='incident.closed')
      throw new Error('Unexpected attachment type');
    const canonical=row.community_id+'/incidents/'+row.entity_id+'/informe-oficial.pdf';
    const source=await storage.download(canonical);
    if(source.error||!source.data)
      throw new Error('OFFICIAL_CLOSING_PDF_REQUIRED: canonical final PDF absent');
    const original=new Uint8Array(await source.data.arrayBuffer());
    checked(original,'pdf');
    const stored=await storage.upload(path,original,{
      upsert:false,contentType:'application/pdf'
    });
    if(stored.error&&!/already exists|duplicate|409/i.test(String(stored.error.message||'')))
      throw new Error('Unable to store immutable official closing PDF');
    uploaded=await storage.download(path);
    if(uploaded.error||!uploaded.data)
      throw new Error('Immutable official closing PDF readback failed');
  }
  const bytes=new Uint8Array(await uploaded.data.arrayBuffer());
  const kind=row.event_type==='weekly.report'?'xlsx':'pdf';
  checked(bytes,kind);
  if(!row.attachment_path){
    const changed=await service.from('parking_notification_dispatch').update({
      attachment_path:path
    }).eq('id',row.id).eq('state','sending').select('id').maybeSingle();
    if(changed.error||!changed.data)throw new Error('Could not bind immutable event PDF');
  }
  return [{filename:kind==='xlsx'?'Informe_semanal.xlsx':'Informe_incidencia.pdf',content:b64(bytes)}];
}
export async function processGroupedDispatch(
  service:any,appUrl:string,settings:GroupedWorkerSettings,
  injected:GroupedWorkerDependencies=depsDefault,limit=20
){
  if(settings.disabled)return {mode:'MANUAL_ONLY',sent:0,failed:0,blocked:0};
  if(!settings.enabled)return {mode:'GROUPED_NOT_ENABLED',sent:0,failed:0,blocked:0};
  if(!validGroupedCutoff(settings.cutoff))
    return {mode:'HISTORICAL_ISOLATION_NOT_CONFIGURED',sent:0,failed:0,blocked:0};
  const cutoff=settings.cutoff;
  const rows=read<Row[]>(await service.from('parking_notification_dispatch').select('*')
    .in('state',['pending','failed','sending'])
    .eq('release_state','approved')
    .gte('created_at',cutoff).order('created_at',{ascending:true}).limit(100),'grouped queue')||[];
  if(settings.dryRun)return {mode:'DRY_RUN',sent:0,failed:0,blocked:rows.length};
  let sent=0,failed=0,blocked=0;
  for(const row of rows){
    if(sent+failed>=limit)break;
    if(!row.created_at||new Date(row.created_at).getTime()<new Date(cutoff).getTime()||
       row.release_state!=='approved'||!['live','recovery'].includes(row.origin)){
      blocked++;continue;
    }
    const now=Date.now();
    if(row.next_attempt_at&&Date.parse(row.next_attempt_at)>now)continue;
    if(row.state==='sending'&&row.locked_until&&Date.parse(row.locked_until)>now)continue;
    const claim=await service.from('parking_notification_dispatch').update({
      state:'sending',locked_until:new Date(now+120000).toISOString(),
      attempts:row.attempts+1
    }).eq('id',row.id).eq('state',row.state).eq('attempts',row.attempts)
      .gte('created_at',cutoff).eq('release_state','approved').select('id').maybeSingle();
    if(claim.error||!claim.data)continue;
    let sendAttempted=false;
    try{
      const caseRow=await verifyCase(service,row);
      if(!caseRow||!recoveryStillEligible(row,caseRow)||
          await legacyAlreadySent(service,row)){
        if(row.event_type.endsWith('.created')){
          const result=await service.from('parking_notification_dispatch').update({
            state:'obsolete',locked_until:null,
            last_error:'Case missing, recovered case closed, or historic notice already sent'
          }).eq('id',row.id).eq('state','sending');
          if(result.error)throw result.error;
          blocked++;continue;
        }
        throw new Error('Case not found for closure or resolution notice');
      }
      const members=await eventMembers(service,row.community_id);
      const envelope=makeGroupedEmail(row as any,members,appUrl);
      // A PDF is mandatory for BOTH incident events and an XLSX for weekly.
      envelope.attachments=await artifact(service,row);
      // Re-read recovered incidents immediately before reserving the provider
      // request, as closures may occur while the PDF is prepared.
      if(row.origin==='recovery' &&
          (!recoveryStillEligible(row,await verifyCase(service,row)) ||
           await legacyAlreadySent(service,row))){
        const retired=await service.from('parking_notification_dispatch').update({
          state:'obsolete',locked_until:null,
          last_error:'Recovered incident closed or previously emailed during preparation'
        }).eq('id',row.id).eq('state','sending');
        if(retired.error)throw retired.error;
        blocked++;continue;
      }
      const hold='2099-12-31T00:00:00.000Z';
      const reserved=await service.from('parking_notification_dispatch').update({
        locked_until:hold,next_attempt_at:hold
      }).eq('id',row.id).eq('state','sending').select('id').maybeSingle();
      if(reserved.error||!reserved.data)throw new Error('Grouped dispatch send lock unavailable');
      sendAttempted=true;
      // The signed Apps Script bridge cannot preserve CC/templates. Resend only
      // until parity is proven; never drop recipients or risk double-send.
      const id=await injected.send(envelope,settings.resend);
      const saved=await service.from('parking_notification_dispatch').update({
        state:'sent',provider_message_id:id,locked_until:null,
        next_attempt_at:null,sent_at:new Date().toISOString(),last_error:null
      }).eq('id',row.id).eq('state','sending');
      if(saved.error)throw saved.error;
      sent++;
    }catch(error){
      const hold='2099-12-31T00:00:00.000Z';
      const delay=sendAttempted?hold:
        new Date(Date.now()+Math.min(24,2**Math.min(row.attempts+1,5))*3600000).toISOString();
      const failedSave=await service.from('parking_notification_dispatch').update({
        state:'failed',locked_until:null,next_attempt_at:delay,
        last_error:(sendAttempted?'MANUAL_RECONCILIATION_REQUIRED: ':'')+
          String(error).slice(0,400)
      }).eq('id',row.id).eq('state','sending');
      if(failedSave.error)console.error('Grouped dispatch failure state write error');
      failed++;
    }
  }
  return {mode:'GROUPED',sent,failed,blocked};
}
