/**
 * SINGLE-MESSAGE MailApp smoke test for the owner.
 * Never install a trigger, deploy as Web App or route from the legacy bridge.
 * No Supabase, outbox, PDF, storage or real case lookup.
 *
 * Three separate manual editor actions:
 *  1. parkingOneShotReview_()    -- no email, shows the exact draft
 *  2. parkingOneShotApprove_()   -- only AFTER explicit human approval
 *  3. parkingOneShotSend_()      -- at most one MailApp invocation
 *
 * This proves MailApp delivery only. The signed Supabase bridge has already
 * passed a separate no-send HTTP diagnostic.
 */
var PARKING_ONE_SHOT_TO_ = 'alanmulloa@gmail.com';
var PARKING_ONE_SHOT_KEY_ = 'PARKING_MAILAPP_SINGLE_TEST_20261208_V1';
var PARKING_ONE_SHOT_APPROVAL_ = PARKING_ONE_SHOT_KEY_+'_APPROVAL';
var PARKING_ONE_SHOT_RESERVATION_ = PARKING_ONE_SHOT_KEY_+'_RESERVATION';
function parkingOneShotDraft_() {
  var props=PropertiesService.getScriptProperties();
  if (props.getProperty('PARKING_MAILAPP_ENABLED')==='true' ||
      props.getProperty('PARKING_MAILAPP_LIVE_ENABLED')==='true')
    throw new Error('Global MailApp switches must remain off for isolated test');
  var allow=String(props.getProperty('PARKING_MAILAPP_ALLOWED_EMAILS')||'')
    .toLowerCase().split(',').map(function(x){return x.trim()}).filter(Boolean);
  if(allow.indexOf(PARKING_ONE_SHOT_TO_)<0)
    throw new Error('Approved test recipient is not in the existing allowlist');
  var source=parkingMailTemplatePreview_({
    eventType:'incident.created',
    reference:'MAILAPP-PRUEBA-001',
    type:'Incidencia ficticia para probar notificaciones',
    status:'Prueba, no operativa'
  });
  var heading='PRUEBA CONTROLADA - DATOS FICTICIOS. No existe ninguna incidencia real.';
  var html=source.htmlBody.replace('<h1 ', '<p style="font-size:14px;font-weight:bold;color:#adf3e1">'+
    parkingMailTemplateEscape_(heading)+'</p><h1 ');
  if(html===source.htmlBody)throw new Error('Unable to apply controlled test warning');
  var draft={
    to:PARKING_ONE_SHOT_TO_,
    subject:'[PRUEBA - NO OPERATIVO] '+source.subject,
    body:heading+'\n\n'+source.textBody,
    htmlBody:html,
    attachments:[],
    senderName:'Parking Comunidad · No responder'
  };
  return draft;
}
function parkingOneShotFingerprint_(draft){
  // Digest covers all externally visible fields including the HTML body.
  var content=JSON.stringify(draft);
  return parkingBridgeHex_(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,content,Utilities.Charset.UTF_8
  ));
}
function parkingOneShotReview_(){
  var draft=parkingOneShotDraft_();
  var digest=parkingOneShotFingerprint_(draft);
  Logger.log('TO: '+draft.to);
  Logger.log('SUBJECT: '+draft.subject);
  Logger.log('TEXT BODY:\n'+draft.body);
  Logger.log('HTML BODY:\n'+draft.htmlBody);
  Logger.log('ATTACHMENTS: none');
  Logger.log('DRAFT_SHA256: '+digest);
  Logger.log('NO EMAIL SENT. To proceed, obtain explicit review and approval first.');
  return {recipient:draft.to,subject:draft.subject,textBody:draft.body,
    htmlBody:draft.htmlBody,attachments:[],sha256:digest,mailSent:false};
}
function parkingOneShotApprove_(){
  // DO NOT RUN UNTIL the owner has reviewed the exact draft and consented to
  // precisely one mail to the hardcoded private test address.
  var props=PropertiesService.getScriptProperties();
  var draft=parkingOneShotDraft_();
  if(props.getProperty(PARKING_ONE_SHOT_RESERVATION_)!==null)
    throw new Error('One-shot mail already reserved; never retry automatically');
  var digest=parkingOneShotFingerprint_(draft);
  props.setProperty(PARKING_ONE_SHOT_APPROVAL_,JSON.stringify({
    digest:digest,expiresAt:Date.now()+10*60*1000
  }));
  Logger.log('Single test approved locally for up to 10 minutes; no email sent.');
}
function parkingOneShotSend_(){
  var props=PropertiesService.getScriptProperties();
  var draft=parkingOneShotDraft_();
  var approval;
  try {approval=JSON.parse(props.getProperty(PARKING_ONE_SHOT_APPROVAL_)||'null');}
  catch(_){throw new Error('Invalid approval; cannot send');}
  if(!approval||approval.digest!==parkingOneShotFingerprint_(draft)||
     typeof approval.expiresAt!=='number'||Date.now()>approval.expiresAt||
     approval.expiresAt>Date.now()+10*60*1000)
    throw new Error('Explicit matching approval missing or expired');
  var lock=LockService.getScriptLock();lock.waitLock(10000);
  try{
    if(props.getProperty(PARKING_ONE_SHOT_RESERVATION_)!==null)
      throw new Error('One-shot test already reserved: do not resend');
    // Claim BEFORE calling an external provider: errors require manual reconciliation.
    props.setProperty(PARKING_ONE_SHOT_RESERVATION_,
      JSON.stringify({state:'reserved',at:new Date().toISOString(),
        digest:approval.digest,to:draft.to}));
    props.deleteProperty(PARKING_ONE_SHOT_APPROVAL_);
  }finally{lock.releaseLock()}
  try {
    MailApp.sendEmail({to:draft.to,subject:draft.subject,
      body:draft.body,htmlBody:draft.htmlBody,
      name:draft.senderName,attachments:[]});
  }catch(_err){
    props.setProperty(PARKING_ONE_SHOT_RESERVATION_,
      JSON.stringify({state:'uncertain',at:new Date().toISOString(),
        digest:approval.digest,to:draft.to}));
    throw new Error('Delivery result uncertain: do not retry without manual reconciliation');
  }
  props.setProperty(PARKING_ONE_SHOT_RESERVATION_,
    JSON.stringify({state:'accepted_by_mailapp',at:new Date().toISOString(),
      digest:approval.digest,to:draft.to}));
  Logger.log('MailApp invocation accepted for one synthetic email. Check inbox; delivery not guaranteed.');
  return {accepted:true,deliveryConfirmed:false,recipient:draft.to};
}
