// Frontend guard contract: rejects outdated Edge replies, no external calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../../assets/js/admin/mail-test.js',import.meta.url),'utf8');
const verify=vm.runInNewContext(source+'\nverifyAdminEmailPreviewContract;');
const base={readOnly:true,contractVersion:'mail-release-e1-v1',
  edgeCapabilities:{compactDwelling:true,requestPreview:true},
  eventType:'incident.created',registrationAt:'2026-12-10T10:24:00Z',
  plate:'No consta',dwellingLabel:'No identificada',dwellingVerified:false,
  template:{id:'incident-notification',variables:{
    REFERENCE:'synthetic',INCIDENT_TYPE:'QR no presentado',
    PLATE:'No consta',DWELLING:'No identificada',
    CREATED_AT:'10/12/2026, 11:24',CASE_URL:'https://example.invalid/case'
  }}};
test('compatible backend can legitimately have no historic identity',()=>{
  assert.equal(verify(base),true);
  assert.equal(verify({...base,plate:'1234ABC',dwellingLabel:'Bloque 2',
    dwellingVerified:true,template:{...base.template,variables:{...base.template.variables,
      PLATE:'1234ABC',DWELLING:'Bloque 2'}}}),true);
});
test('stale backend with missing variables and identity is rejected',()=>{
  assert.equal(verify({...base,plate:undefined,dwellingLabel:undefined,
    dwellingVerified:undefined,registrationAt:undefined,
    template:{...base.template,variables:{
      REFERENCE:'synthetic',INCIDENT_TYPE:'QR no presentado',
      CREATED_AT:'10/12/2026, 11:24',CASE_URL:'https://example.invalid/case'}}}),false);
  assert.equal(verify({...base,template:{...base.template,variables:{
    ...base.template.variables,DWELLING:'Otro edificio'}}}),false);
  assert.equal(verify({...base,template:{...base.template,variables:{
    ...base.template.variables,EXTRA:'x'}}}),false);
});
test('closure requires both creation and closure times',()=>{
  const complete={...base,eventType:'incident.closed',
    template:{id:'incidencia-cerrada',variables:{...base.template.variables,
      CLOSED_AT:'10/12/2026, 13:15',PDF_URL:'https://example.invalid/pdf'}}};
  assert.equal(verify(complete),true);
  assert.equal(verify({...complete,template:{...complete.template,variables:{
    ...complete.template.variables,CREATED_AT:''}}}),false);
  assert.equal(verify({...complete,template:{...complete.template,variables:{
    ...complete.template.variables,CLOSED_AT:''}}}),false);
});
test('preview rejects backend mismatch before enabling SEND',()=>{
  assert.match(source,/if\(!verifyAdminEmailPreviewContract\(result\)\)/);
  assert.match(source,/reviewed=null;box.innerHTML/);
});
