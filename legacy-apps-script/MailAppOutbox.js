const PARKING_MAILAPP_ACTION_='mail.outbox.send';
const PARKING_MAILAPP_MAX_ATTACHMENT_BYTES_=12*1024*1024;

/*
 * Durable, fail-closed idempotency ledger. One Script Property per outbox UUID.
 * Never automatically delete or expire reservations: a timeout can occur after
 * MailApp accepted the message. Reconciliation is an explicit manual operation.
 * Script Properties have finite storage; a full ledger must block new sends.
 */
const PARKING_MAILAPP_OUTBOX_KEY_PREFIX_='PARKING_MAILAPP_OUTBOX_';

function parkingMailAppOutboxKey_(outboxId){
  return PARKING_MAILAPP_OUTBOX_KEY_PREFIX_+outboxId.toLowerCase();
}

function parkingMailAppReserve_(outboxId){
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try{
    const props=parkingBridgeProps_(),key=parkingMailAppOutboxKey_(outboxId);
    if(props.getProperty(key)!==null)throw new Error('Notificación ya reservada; requiere conciliación manual.');
    // Fail closed: do not call MailApp if this durable write fails.
    props.setProperty(key,JSON.stringify({state:'reserved',at:new Date().toISOString()}));
  }finally{lock.releaseLock()}
}

function parkingMailAppMark_(outboxId,state){
  // Deliberately never clear the reservation, including after failures.
  // If this write fails, the initial durable 'reserved' marker remains.
  parkingBridgeProps_().setProperty(parkingMailAppOutboxKey_(outboxId),
    JSON.stringify({state:state,at:new Date().toISOString()}));
}

function parkingMailAppHandle_(body){
  const payload=parkingMailAppVerifyRequest_(body),message=parkingMailAppValidatePayload_(payload),props=parkingBridgeProps_();
  if(props.getProperty('PARKING_MAILAPP_ENABLED')!=='true'||props.getProperty('PARKING_MAILAPP_LIVE_ENABLED')!=='true'){
    return parkingBridgeJson_(200,{ok:true,accepted:false,simulated:true,deliveryConfirmed:false});
  }
  if(MailApp.getRemainingDailyQuota()<1)throw new Error('Cuota MailApp agotada.');
  parkingMailAppReserve_(message.outboxId);
  try{
    MailApp.sendEmail({to:message.recipient,subject:message.subject,body:message.body,attachments:message.attachments,name:'Parking Comunidad · No responder'});
  }catch(_error){
    // May have been accepted by Gmail even when MailApp throws/times out.
    // Keep the reservation; do NOT automatically retry this outboxId.
    try{parkingMailAppMark_(message.outboxId,'ambiguous')}catch(_ignored){}
    throw new Error('Resultado MailApp incierto; conciliación manual obligatoria.');
  }
  // Marking accepted is best-effort; an error leaves 'reserved' (safe).
  try{parkingMailAppMark_(message.outboxId,'accepted')}catch(_ignored){}
  return parkingBridgeJson_(200,{ok:true,accepted:true,acceptanceId:'mailapp-accepted:'+message.outboxId,deliveryConfirmed:false});
}

function parkingMailAppVerifyRequest_(body){
  if(!body||body.action!==PARKING_MAILAPP_ACTION_)throw new Error('Acción MailApp no soportada.');
  const ts=parkingBridgeText_(body.ts),nonce=parkingBridgeText_(body.nonce),payloadJson=parkingBridgeText_(body.payloadJson),signature=parkingBridgeText_(body.signature).toLowerCase(),secret=parkingBridgeProps_().getProperty('PARKING_MAILAPP_BRIDGE_SECRET')||'';
  if(secret.length<32)throw new Error('El bridge MailApp no está configurado.');
  if(!/^\d{10}$/.test(ts)||Math.abs(Date.now()/1000-Number(ts))>300)throw new Error('Solicitud MailApp caducada.');
  if(!/^[A-Za-z0-9-]{16,100}$/.test(nonce))throw new Error('Nonce MailApp no válido.');
  if(!/^[a-f0-9]{64}$/.test(signature))throw new Error('Firma MailApp no válida.');
  const expected=parkingBridgeHex_(Utilities.computeHmacSha256Signature([ts,nonce,body.action,payloadJson].join('\n'),secret));
  if(!parkingBridgeConstantTimeEq_(expected,signature))throw new Error('Firma MailApp no válida.');
  const lock=LockService.getScriptLock();lock.waitLock(5000);
  try{
    const cache=CacheService.getScriptCache(),key='PARKING_MAILAPP_NONCE_'+nonce;
    if(cache.get(key))throw new Error('Solicitud MailApp repetida.');
    cache.put(key,'1',600);
  }finally{lock.releaseLock()}
  const payload=parkingBridgeParseJson_(payloadJson,null);
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new Error('Payload MailApp no válido.');
  return payload;
}

function parkingMailAppValidatePayload_(payload){
  const outboxId=parkingBridgeText_(payload.outboxId),recipient=parkingBridgeText_(payload.recipient).trim().toLowerCase(),subject=parkingBridgeText_(payload.subject),body=parkingBridgeText_(payload.body),rawAttachments=payload.attachments||[];
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(outboxId))throw new Error('ID de outbox no válido.');
  if(!/^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(recipient))throw new Error('Destinatario no válido.');
  if(!subject||subject.length>200||/[\r\n]/.test(subject))throw new Error('Asunto no válido.');
  if(!body||body.length>200000)throw new Error('Cuerpo no válido.');
  if(!Array.isArray(rawAttachments)||rawAttachments.length>5)throw new Error('Adjuntos no válidos.');
  const allowed=parkingBridgeText_(parkingBridgeProps_().getProperty('PARKING_MAILAPP_ALLOWED_EMAILS')).split(',').map(function(email){return email.trim().toLowerCase()}).filter(Boolean);
  if(allowed.indexOf(recipient)<0)throw new Error('Destinatario no autorizado.');
  let totalBytes=0;
  const attachments=rawAttachments.map(function(attachment){
    const filename=parkingBridgeText_(attachment&&attachment.filename),content=parkingBridgeText_(attachment&&attachment.content);
    if(!/^[A-Za-z0-9._-]{1,100}\.(pdf|xlsx)$/i.test(filename))throw new Error('Nombre de adjunto no válido.');
    if(!content||content.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(content))throw new Error('Contenido de adjunto no válido.');
    const bytes=Utilities.base64Decode(content);totalBytes+=bytes.length;
    if(totalBytes>PARKING_MAILAPP_MAX_ATTACHMENT_BYTES_)throw new Error('Los adjuntos superan el límite.');
    const mimeType=/\.pdf$/i.test(filename)?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    return Utilities.newBlob(bytes,mimeType,filename);
  });
  return {outboxId:outboxId,recipient:recipient,subject:subject,body:body,attachments:attachments};
}
