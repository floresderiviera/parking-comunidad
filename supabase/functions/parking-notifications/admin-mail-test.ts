// Manual ADMIN test lane. It never uses, claims or updates grouped dispatches.
// PREVIEW and LIST are read-only. SEND requires independent explicit opt-ins,
// an exact reviewed dispatch/admin/destination, and a durable one-shot Storage lock.
import {makeGroupedEmail,resolveGroupedRecipients} from './grouped-mail.ts';
import {resolveIncidentEmailFields,eventMainPlate} from './incident-email-fields.ts';
import {resolveRequestEmailFields} from './request-email-fields.ts';
import {resolveCurrentIncidentDwellingPreview} from './admin-current-dwelling.ts';
import {eventMembers,incidentPhoto} from './grouped-dispatch-worker.ts';
import {sendViaResend,validateResendInput} from './resend-mail.ts';
import type {ResendMail,ResendConfig} from './resend-mail.ts';

type Row=Record<string,any>;
// ROOT is already allowed to inspect community incidents through the established
// admin authorization path; this lane must not demand an extra membership for
// read-only commands. Sending remains limited to an active ADMIN member.
export function authorizeAdminMailTestAccess(
  profile:{is_root?:boolean;state?:string},
  member:{roles?:unknown;state?:string}|null,
  command:string
):{isRoot:boolean;activeAdmin:boolean}{
  if(!['list','preview','send'].includes(command))
    throw new Error('Invalid ADMIN mail test action');
  if(profile?.state!=='Activo')
    throw new Error('Active profile required');
  const isRoot=profile.is_root===true;
  const activeAdmin=member?.state==='Activo'&&Array.isArray(member.roles)&&
    member.roles.includes('ADMIN');
  if(!isRoot&&!activeAdmin)
    throw new Error('Active ADMIN membership required');
  if(command==='send'&&!activeAdmin)
    throw new Error('An active ADMIN membership is required to send a test; ROOT alone is read-only');
  return {isRoot,activeAdmin:!!activeAdmin};
}


const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL=/^[^\s@,;<>\r\n]+@[^\s@,;<>\r\n]+\.[^\s@,;<>\r\n]+$/;
const reports='parking-private-reports';
const PREVIEW_EVENTS=['incident.created','incident.closed','request.created','request.resolved'];
function record<T>(response:{data:T|null;error:any},label:string):T{
  if(response.error)throw new Error(label+': '+String(response.error.message||response.error));
  return response.data as T;
}
function assertId(input:string):string{
  if(!UUID.test(input))throw new Error('Invalid test dispatch ID');
  return input.toLowerCase();
}
function allowlisted(raw:string|undefined,id:string):boolean{
  const parts=String(raw||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
  return parts.length>0&&parts.length<=2&&parts.every(x=>UUID.test(x))&&
    new Set(parts).size===parts.length&&parts.includes(id.toLowerCase());
}
async function sha(text:string):Promise<string>{
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))))
    .map(x=>x.toString(16).padStart(2,'0')).join('');
}
async function testUuid(dispatchId:string):Promise<string>{
  const hex=await sha('parking-manual-mail-test:v1:'+dispatchId);
  const a=hex.slice(0,32).split('');
  a[12]='4';a[16]=((parseInt(a[16],16)&3)|8).toString(16);
  const s=a.join('');
  return s.slice(0,8)+'-'+s.slice(8,12)+'-'+s.slice(12,16)+'-'+s.slice(16,20)+'-'+s.slice(20,32);
}
function reportName(row:Row):string{
  return row.community_id+'/incidents/'+row.entity_id+'/informe-oficial.pdf';
}
async function closedDocumentReady(service:any,row:Row):Promise<boolean>{
  const fetched=await service.storage.from(reports).download(reportName(row));
  if(fetched.error||!fetched.data)return false;
  const bytes=new Uint8Array(await fetched.data.arrayBuffer());
  const head=new TextDecoder().decode(bytes.slice(0,5));
  const tail=new TextDecoder().decode(bytes.slice(-1024));
  return bytes.length>50&&bytes.length<=12*1024*1024&&head==='%PDF-'&&tail.includes('%%EOF');
}
export async function listAdminMailCandidates(service:any,communityId:string){
  const found=record<Row[]>(await service.from('parking_notification_dispatch')
    .select('id,entity_id,community_id,event_type,event_at,type_label,state_label,origin,release_state,state,event_snapshot')
    .eq('community_id',communityId).eq('origin','live')
    .in('event_type',PREVIEW_EVENTS)
    .order('event_at',{ascending:false}).limit(120),'test candidate list')||[];
  return found.filter(x=>UUID.test(x.id)&&x.release_state==='approved'&&x.state!=='obsolete')
    .map(x=>({dispatchId:x.id,entityId:x.entity_id,
      incidentId:x.event_type.startsWith('incident.')?x.entity_id:null,
      requestId:x.event_type.startsWith('request.')?x.entity_id:null,
      eventType:x.event_type,date:x.event_at,reason:x.type_label||'',
      plate:x.event_type.startsWith('incident.')?eventMainPlate(x.event_snapshot):'',
      queueState:x.state}));
}
async function build(service:any,communityId:string,dispatchId:string,adminEmail:string,appUrl:string){
  const id=assertId(dispatchId);
  const row=record<Row|null>(await service.from('parking_notification_dispatch').select('*')
    .eq('id',id).eq('community_id',communityId).eq('origin','live')
    .in('event_type',PREVIEW_EVENTS)
    .eq('release_state','approved').neq('state','obsolete').maybeSingle(),'test dispatch');
  if(!row)throw new Error('Dispatch not found or ineligible for test');
  const isIncident=row.event_type.startsWith('incident.');
  const caseRow=isIncident
    ?record<Row|null>(await service.from('incidents')
      .select('id,community_id,state,photo_url,created_at,dwelling_id,vehicle_id')
      .eq('id',row.entity_id).eq('community_id',communityId).maybeSingle(),'test incident')
    :record<Row|null>(await service.from('requests')
      .select('id,community_id,state,created_at,requested_at,resolved_at,dwelling_id,origin_plate')
      .eq('id',row.entity_id).eq('community_id',communityId).maybeSingle(),'test request');
  if(!caseRow)throw new Error(isIncident?'Incident not found':'Request not found');
  const members=await eventMembers(service,communityId);
  const operationalTo=resolveGroupedRecipients(row.owner_user_id,members,row.community_id).recipient;
  const fields=isIncident
    ?await resolveIncidentEmailFields(service,row,members,operationalTo)
    :await resolveRequestEmailFields(service,row,members,operationalTo);
  const operational=makeGroupedEmail(row as any,members,appUrl,fields);
  const mail:ResendMail={...operational,outboxId:await testUuid(id),
    recipient:adminEmail,cc:[],attachments:[]};
  let photoDataUrl:string|null=null;
  let closedReady=false;
  if(row.event_type==='incident.created'){
    mail.attachments=await incidentPhoto(service,row,caseRow);
    const photo=mail.attachments[0];
    photoDataUrl='data:'+photo.content_type+';base64,'+photo.content;
  }else if(row.event_type==='incident.closed'){
    closedReady=await closedDocumentReady(service,row);
  }
  const eligible=row.event_type==='incident.created'
    ?caseRow.state==='Abierta'
    :row.event_type==='incident.closed'?caseRow.state==='Cerrada'&&closedReady:false;
  // Hash all reviewed fields including exact bytes of photo. SEND rebuilds
  // from immutable source and must match this fingerprint before any write.
  const fingerprint=await sha(JSON.stringify({dispatchId:id,communityId,
    adminEmail,originalTo:operational.recipient,originalCc:operational.cc,
    template:mail.template,attachments:mail.attachments,caseState:caseRow.state,
    fields,closedReady}));
  return {id,row,caseRow,isIncident,mail,operational,photoDataUrl,closedReady,eligible,fields,fingerprint};
}
export async function previewAdminMailTest(service:any,args:{
  communityId:string;dispatchId:string;adminEmail:string;appUrl:string
}){
  if(!EMAIL.test(args.adminEmail))throw new Error('Invalid ADMIN email');
  const x=await build(service,args.communityId,args.dispatchId,args.adminEmail,args.appUrl);
  const currentDwelling=x.isIncident
    ?await resolveCurrentIncidentDwellingPreview(service,x.row,x.caseRow)
    :{label:null,source:null};
  return {
    readOnly:true,contractVersion:'mail-release-e1-v1',
    edgeCapabilities:{compactDwelling:true,requestPreview:true},
    dispatchId:x.id,eventType:x.row.event_type,
    reason:x.row.type_label||'',eventAt:x.row.event_at,
    plate:x.fields.plate,observedPlate:x.fields.observedPlate,
    dwellingLabel:x.fields.dwelling,dwellingVerified:x.fields.dwellingVerified,
    dwellingSource:x.isIncident&&'dwellingSource' in x.fields
      ?x.fields.dwellingSource:'request-original',
    currentDwellingLabel:currentDwelling.label,
    currentDwellingSource:currentDwelling.source,
    registrationAt:x.fields.createdAt,
    currentState:x.caseRow.state,template:x.mail.template,
    photoDataUrl:x.photoDataUrl,photoFilename:x.mail.attachments[0]?.filename||null,
    originalTo:x.operational.recipient,originalCc:x.operational.cc,
    testTo:args.adminEmail,testCc:[],closedPdfReady:x.closedReady,
    eligible:x.eligible,previewOnly:!x.isIncident,fingerprint:x.fingerprint,
    message:'Previsualización únicamente. Ningún correo ha sido enviado.',
    prodLinkWarning:'Los enlaces apuntan a la aplicación principal, no a PRE.'
  };
}
export async function sendAdminMailTest(service:any,args:{
  communityId:string;dispatchId:string;adminId:string;adminEmail:string;
  appUrl:string;reviewedFingerprint:string;confirmedRecipient:string;
  confirmation:string;env:Record<string,string|undefined>;resend:ResendConfig;
},dependencies:{send:(mail:ResendMail,config:ResendConfig)=>Promise<string>}={send:sendViaResend}){
  const id=assertId(args.dispatchId),env=args.env;
  if(env.PARKING_TEST_MAIL_ENABLED!=='true'||
     env.OPERATIONAL_EMAILS_DISABLED!=='true'||
     env.PARKING_EMAIL_DRY_RUN!=='true'||
     env.PARKING_GROUPED_EMAIL_ENABLED==='true'||
     env.PARKING_TEST_MAIL_LINKS_VERIFIED!=='true')
    throw new Error('Manual test lane is disabled');
  if(env.PARKING_TEST_MAIL_ALLOWED_ADMIN_ID!==args.adminId||
     env.PARKING_TEST_MAIL_ALLOWED_EMAIL?.toLowerCase()!==args.adminEmail.toLowerCase()||
     !allowlisted(env.PARKING_TEST_MAIL_ALLOWED_DISPATCH_IDS,id))
    throw new Error('ADMIN or dispatch is not approved for a one-shot test');
  if(args.confirmation!=='ENVIAR PRUEBA'||
     args.confirmedRecipient?.toLowerCase()!==args.adminEmail.toLowerCase()||
     !/^[a-f0-9]{64}$/.test(args.reviewedFingerprint||''))
    throw new Error('Explicit confirmation and reviewed preview are required');
  const x=await build(service,args.communityId,id,args.adminEmail,args.appUrl);
  if(!x.eligible)throw new Error('The incident is no longer eligible for a test');
  if(x.fingerprint!==args.reviewedFingerprint)
    throw new Error('Content or recipients changed: preview again');
  // No real recipient or CC is ever used in this lane.
  if(x.mail.recipient!==args.adminEmail||x.mail.cc?.length)
    throw new Error('Test mail recipient isolation failed');
  validateResendInput(x.mail,args.resend);
  const lock=String(args.communityId)+'/mail-tests/one-shot/'+x.id+'.json';
  const stamped=new TextEncoder().encode(JSON.stringify({
    purpose:'MANUAL_ADMIN_TEST_ONLY',dispatchId:id,adminId:args.adminId,
    eventType:x.row.event_type,createdAt:new Date().toISOString()
  }));
  const reserved=await service.storage.from(reports).upload(lock,stamped,{
    upsert:false,contentType:'application/json'
  });
  // Once reserved, never retry automatically even if provider response is ambiguous.
  if(reserved.error)throw new Error('Test already reserved or storage lock unavailable; inspect before retry');
  const providerId=await dependencies.send(x.mail,args.resend);
  return {ok:true,delivery:'accepted_not_confirmed_delivered',testTo:args.adminEmail,
    providerId,dispatchId:id,mailSentToOwner:false,queueUntouched:true};
}
