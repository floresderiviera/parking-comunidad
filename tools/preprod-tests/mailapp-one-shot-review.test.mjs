// Offline-only behavioral tests of the manual MailApp smoke harness.
// No network, no Apps Script API, no Supabase, no Gmail, no real mail.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
const src=[
  read('legacy-apps-script/OperationalEmailTemplates.preview.gs'),
  read('legacy-apps-script/MailAppOneShotReview.gs'),
].join('\n');
function setup({allowed=true}={}){
  const values=new Map([
    ['PARKING_MAILAPP_ALLOWED_EMAILS',allowed?'alanmulloa@gmail.com':''],
    ['PARKING_MAILAPP_ENABLED','false'],
    ['PARKING_MAILAPP_LIVE_ENABLED','false']
  ]);
  let calls=0;
  let failSend=false;
  const logs=[];
  const props={
    getProperty:k=>values.has(k)?values.get(k):null,
    setProperty(k,v){values.set(k,v);return this;},
    deleteProperty(k){values.delete(k);return this;}
  };
  const ctx={
    Date,JSON,String,Number,Array,Object,Math,RegExp,Error,
    PropertiesService:{getScriptProperties:()=>props},
    LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
    Utilities:{
      DigestAlgorithm:{SHA_256:'sha256'},
      Charset:{UTF_8:'UTF-8'},
      computeDigest:(_algo,text)=>Array.from(createHash('sha256').update(text,'utf8').digest())
    },
    parkingBridgeHex_:bytes=>bytes.map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join(''),
    Logger:{log:x=>logs.push(x)},
    MailApp:{sendEmail:()=>{calls++;if(failSend)throw new Error('test provider failed')}}
  };
  vm.runInNewContext(src,ctx,{timeout:1000});
  return {ctx,values,logs,get calls(){return calls},fail:()=>{failSend=true}};
}
test('review does not send and contains exact synthetic copy, HTML and no attachments',()=>{
  const e=setup();
  const draft=e.ctx.parkingOneShotReview_();
  assert.equal(e.calls,0);
  assert.equal(draft.recipient,'alanmulloa@gmail.com');
  assert.match(draft.subject,/^\[PRUEBA - NO OPERATIVO\]/);
  assert.match(draft.textBody,/MAILAPP-PRUEBA-001/);
  assert.match(draft.textBody,/DATOS FICTICIOS/);
  assert.match(draft.htmlBody,/DATOS FICTICIOS/);
  assert.equal(draft.attachments.length,0);
  assert.match(draft.sha256,/^[a-f0-9]{64}$/);
  assert.equal(e.values.has('PARKING_MAILAPP_SINGLE_TEST_20261208_V1_RESERVATION'),false);
});
test('sending without separate approval fails, including if recipient not on allowlist',()=>{
  for(const allowed of [true,false]){
    const e=setup({allowed});
    assert.throws(()=>e.ctx.parkingOneShotSend_());
    assert.equal(e.calls,0);
  }
});
test('approval action alone never sends; sending with matching approval reserves exactly once',()=>{
  const e=setup();
  e.ctx.parkingOneShotApprove_();
  assert.equal(e.calls,0);
  const out=e.ctx.parkingOneShotSend_();
  assert.equal(out.accepted,true);
  assert.equal(out.deliveryConfirmed,false);
  assert.equal(e.calls,1);
  assert.throws(()=>e.ctx.parkingOneShotSend_(),/approval|reserved|expired/i);
  assert.throws(()=>e.ctx.parkingOneShotApprove_(),/already reserved/);
  assert.equal(e.calls,1);
  const reservation=JSON.parse(e.values.get('PARKING_MAILAPP_SINGLE_TEST_20261208_V1_RESERVATION'));
  assert.equal(reservation.state,'accepted_by_mailapp');
});
test('mutated draft, expired approval, live switches and failed sends fail closed',()=>{
  let e=setup();e.ctx.parkingOneShotApprove_();
  e.values.set('PARKING_MAILAPP_SINGLE_TEST_20261208_V1_APPROVAL',
    JSON.stringify({digest:'0'.repeat(64),expiresAt:Date.now()+10000}));
  assert.throws(()=>e.ctx.parkingOneShotSend_(),/approval/);assert.equal(e.calls,0);
  e=setup();e.ctx.parkingOneShotApprove_();
  e.values.set('PARKING_MAILAPP_SINGLE_TEST_20261208_V1_APPROVAL',
    JSON.stringify({digest:e.ctx.parkingOneShotFingerprint_(e.ctx.parkingOneShotDraft_()),expiresAt:Date.now()-1}));
  assert.throws(()=>e.ctx.parkingOneShotSend_(),/expired/);assert.equal(e.calls,0);
  e=setup();e.values.set('PARKING_MAILAPP_ENABLED','true');
  assert.throws(()=>e.ctx.parkingOneShotApprove_(),/switches/);
  assert.equal(e.calls,0);
  e=setup();e.ctx.parkingOneShotApprove_();e.fail();
  assert.throws(()=>e.ctx.parkingOneShotSend_(),/uncertain/);
  assert.equal(e.calls,1);
  assert.equal(JSON.parse(e.values.get('PARKING_MAILAPP_SINGLE_TEST_20261208_V1_RESERVATION')).state,'uncertain');
  assert.throws(()=>e.ctx.parkingOneShotSend_());
  assert.equal(e.calls,1);
});
test('no automatic route, trigger, Supabase or outbox access',()=>{
  assert.doesNotMatch(src,/\b(doPost|doGet|ScriptApp\.newTrigger|fetch\(|service\.from|supabase\.from)\s*\(/);
  assert.doesNotMatch(src,/processOutbox\s*\(/);
});
