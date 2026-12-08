// Server-only Resend transport. No alternate provider fallback and no retries.
// Resend idempotency is 24 hours; durable outbox locks remain mandatory.
export type NotificationEvent = {
  eventType:'incident.created'|'incident.closed'|'request.created'|'request.resolved'|'weekly.report';
  reference?:string;type?:string;status?:string;caseUrl?:string;resolution?:'approved'|'rejected';
};
export type NotificationAttachment={filename:string;content:string};
export type ResendMail={outboxId:string;recipient:string;event:NotificationEvent;attachments:NotificationAttachment[]};
export type ResendConfig={apiKey:string;from:string};

const EMAIL=/^[^\s@,;<>\r\n]+@[^\s@,;<>\r\n]+\.[^\s@,;<>\r\n]+$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DOMAIN='parking-comunidad.cloudns.ph';
const DISPLAY='Parking Comunidad · No responder';
// Public Pages path derived from the GitHub project and deployment structure.
// This URL has no tokens or personal identifiers, and requires app login.
const HOME_URL='https://floresderiviera.github.io/parking-comunidad/';
function escapeHtml(text:unknown):string{
  return String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||c));
}
function safeLink(input:string|undefined):string|null{
  if(!input)return null;
  try {
    const u=new URL(input);
    const approvedPage=(u.hostname==='floresderiviera.github.io'&&
      (u.pathname.startsWith('/parking-comunidad/'))) ||
      (u.hostname==='alanmulloa.github.io'&&u.pathname.startsWith('/parking-scanner/'));
    if(u.protocol!=='https:'||u.username||u.password||!approvedPage)return null;
    if([...u.searchParams.keys()].some(k=>!['openIncident','openRequest'].includes(k)))return null;
    return u.toString();
  }catch{return null;}
}
export function renderResendMail(event:NotificationEvent){
  const name=event.eventType;
  const titles:Record<string,string>={
    'incident.created':'Nueva incidencia registrada',
    'incident.closed':'Incidencia cerrada',
    'request.created':'Nueva solicitud registrada',
    'request.resolved':event.resolution==='approved'?'Solicitud aprobada':'Solicitud rechazada',
    'weekly.report':'Informe semanal de incidencias'
  };
  if(!Object.prototype.hasOwnProperty.call(titles,name) ||
     (name==='request.resolved'&&!['approved','rejected'].includes(String(event.resolution))))
    throw new Error('Unsupported operational email event');
  const title=titles[name]+' · Urbanización Flores de Riviera';
  const lines=[
    'Urbanización Flores de Riviera',
    'Gestión de acceso y parking de la comunidad',
    '',
    titles[name],
    name==='weekly.report'?'Se adjunta el informe semanal en Excel. Su contenido es confidencial.':'',
    event.reference?'Referencia: '+event.reference:'',
    event.type?'Tipo: '+event.type:'',
    event.status?'Estado: '+event.status:'',
    'Consulta los detalles desde Parking Comunidad con tu sesión.',
    '',
    'Este mensaje es automático. No respondas a esta dirección.'
  ].filter(Boolean);
  // Deep link for known cases; plain login/home link for weekly and pilot emails.
  // Unsafe supplied links must never be embedded or appear in visible text.
  const link=safeLink(event.caseUrl)||HOME_URL;
  const detail=[
    name==='weekly.report'?'<p>Se adjunta el informe semanal en Excel. Su contenido es confidencial.</p>':'',
    event.reference?'<p><strong>Referencia:</strong> '+escapeHtml(event.reference)+'</p>':'',
    event.type?'<p><strong>Tipo:</strong> '+escapeHtml(event.type)+'</p>':'',
    event.status?'<p><strong>Estado:</strong> '+escapeHtml(event.status)+'</p>':'',
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0"><tr><td bgcolor="#104c3f" style="background:#104c3f;border-radius:6px;text-align:center">'+
      '<a href="'+escapeHtml(link)+'" style="display:inline-block;padding:15px 25px;color:#ffffff;background:#104c3f;border-radius:6px;text-decoration:none;font-family:Arial,sans-serif;font-size:15px;font-weight:bold">Abrir Parking Comunidad</a>'+
      '</td></tr></table>',
    '<p>Accede con tu sesión para consultar la información.</p>'
  ].join('');
  return {
    subject:title,text:lines.join('\n')+'\nAbrir Parking Comunidad: '+link,
    html:'<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f4f7f6;font-family:Arial,sans-serif;color:#173b35">'+
      '<table role="presentation" style="max-width:600px;width:100%;margin:auto;background:#fff;border-collapse:collapse"><tr><td style="background:#adf3e1;padding:28px">'+
      '<h1 style="font-size:22px;margin:0">Urbanización Flores de Riviera</h1><p style="margin:8px 0 0">Gestión de acceso y parking de la comunidad</p></td></tr>'+
      '<tr><td style="padding:28px"><h2 style="margin:0 0 18px;font-size:20px">'+escapeHtml(titles[name])+'</h2>'+detail+
      '</td></tr><tr><td style="background:#e8f4ef;padding:18px;font-size:12px">Parking Comunidad · No responder. Este correo se ha generado automáticamente.</td></tr></table></body></html>'
  };
}
export function validateResendInput(mail:ResendMail,config:ResendConfig){
  if(!config.apiKey||!/^re_[A-Za-z0-9_-]{8,}$/.test(config.apiKey))
    throw new Error('Resend API key not configured');
  const from=config.from.trim().toLowerCase();
  if(from!=='notificaciones@'+DOMAIN)
    throw new Error('Resend sender must use the verified dedicated address');
  if(!UUID.test(mail.outboxId))throw new Error('Invalid outbox ID');
  if(!EMAIL.test(mail.recipient))throw new Error('Invalid recipient');
  if(!Array.isArray(mail.attachments)||mail.attachments.length>1)throw new Error('Invalid attachments');
  const required=mail.event.eventType==='incident.closed'||mail.event.eventType==='weekly.report';
  if(required!== (mail.attachments.length===1))throw new Error('Invalid attachment count for event');
  for(const a of mail.attachments){
    const expected=mail.event.eventType==='weekly.report'?'Informe_semanal.xlsx':'Informe_incidencia.pdf';
    if(a.filename!==expected || a.content.length>17*1024*1024 ||
       a.content.length%4!==0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.content))
      throw new Error('Invalid attachment');
  }
  return renderResendMail(mail.event);
}
export class ResendDefinitelyRejectedError extends Error {
  constructor(public readonly status: number){
    super('Resend explicitly rejected request (HTTP '+status+'); no provider acceptance');
    this.name='ResendDefinitelyRejectedError';
  }
}
export async function sendViaResend(
  mail:ResendMail,config:ResendConfig,fetchImpl:typeof fetch=fetch
):Promise<string>{
  const body=validateResendInput(mail,config);
  const request={
    from:DISPLAY+' <'+config.from.trim().toLowerCase()+'>',
    to:[mail.recipient.trim().toLowerCase()],
    subject:body.subject,html:body.html,text:body.text,
    attachments:mail.attachments.map(x=>({filename:x.filename,content:x.content}))
  };
  // Stable per outbox row. A new random key would defeat provider deduplication.
  const response=await fetchImpl('https://api.resend.com/emails',{
    method:'POST',
    headers:{
      authorization:'Bearer '+config.apiKey,
      'content-type':'application/json',
      'Idempotency-Key':'parking-outbox-'+mail.outboxId.toLowerCase()
    },
    body:JSON.stringify(request),signal:AbortSignal.timeout(20000)
  });
  const result=await response.json().catch(()=>null);
  // Only an explicit provider rejection on a 401/403/429 status may
  // trigger fallback. 5xx, timeouts, malformed JSON, 409 and even 2xx
  // without a message ID are AMBIGUOUS and must never fail over.
  if(!response.ok && [401,403,429].includes(response.status) &&
     result && typeof result==='object' && typeof result.name==='string' &&
     result.name.length>0 && result.name.length<100)
    throw new ResendDefinitelyRejectedError(response.status);
  if(!response.ok||!result||typeof result.id!=='string'||
     !/^[a-zA-Z0-9-]{8,100}$/.test(result.id))
    throw new Error('Resend acceptance missing or uncertain; reconcile manually (HTTP '+response.status+')');
  // Resend acceptance is not evidence that the email reached its recipient.
  return 'resend-accepted:'+result.id;
}
