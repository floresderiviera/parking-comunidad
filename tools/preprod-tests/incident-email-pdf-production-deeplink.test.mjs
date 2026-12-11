// Production email PDF_URL contract: authenticate through the app and redirect
// only to the official short-lived signed PDF from the configured Supabase API.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin=fs.readFileSync(new URL('../../assets/js/admin/incidents.js',import.meta.url),'utf8');
const owner=fs.readFileSync(new URL('../../assets/js/owner/owner.js',import.meta.url),'utf8');
const auth=fs.readFileSync(new URL('../../assets/js/auth-navigation.js',import.meta.url),'utf8');
const router=fs.readFileSync(new URL('../../assets/js/supabase/router.js',import.meta.url),'utf8');
const bundle=fs.readFileSync(new URL('../../assets/js/app.bundle.js',import.meta.url),'utf8');

const start=admin.indexOf('async function openIncidentPdfFromEmailLink(');
const finish=admin.indexOf('async function generateIncidentPdf(',start);
assert.ok(start>0&&finish>start,'Expected PDF email link helpers in PRO');
const isolated=admin.slice(start,finish);
const id='00000000-0000-4000-8000-000000000204';
const api='https://tefnzjvylcvffnorgzls.supabase.co';
const signed=api+'/storage/v1/object/sign/parking-private-reports/community/incidents/'+id+'/informe-oficial.pdf?token=test-token';

function harness(search='?openIncident='+id+'&viewPdf=1',payload={url:signed}){
  let called=0;
  let assigned=null;
  const changes=[];
  const location={
    href:'https://floresderiviera.github.io/parking-comunidad/index.html'+search,
    assign(value){assigned=value;}
  };
  const ctx=vm.createContext({
    URL,location,history:{state:null,replaceState(_state,_title,value){changes.push(value);}},
    window:{parkingSupabase:{supabaseUrl:api}},
    call:async(action,args)=>{
      called++;
      assert.equal(action,'downloadIncidentPdf');
      assert.equal(args.id,id);
      return payload;
    }
  });
  vm.runInContext(isolated+'\nthis.consume=consumeIncidentPdfDeepLink;this.open=openIncidentPdfFromEmailLink;',ctx);
  return {ctx,changes,location,get called(){return called;},get assigned(){return assigned;}};
}

test('PDF_URL marker is consumed only for the matching incident',()=>{
  const correct=harness();
  assert.equal(correct.ctx.consume(id),true);
  assert.equal(correct.changes.length,1);
  assert.match(correct.changes[0],/openIncident=/);
  assert.doesNotMatch(correct.changes[0],/viewPdf=/);
  assert.equal(harness('?openIncident='+id).ctx.consume(id),false);
  assert.equal(harness('?openIncident='+id+'&viewPdf=0').ctx.consume(id),false);
  assert.equal(harness('?openIncident='+id+'&viewPdf=1').ctx.consume(
    '00000000-0000-4000-8000-000000000999'),false);
});
test('closed incident redirects to authorized signed private PDF, not incident page',async()=>{
  const h=harness();
  await h.ctx.open({ID_Incidencia:id,Estado:'Cerrada'});
  assert.equal(h.called,1);
  assert.equal(h.assigned,signed);
});
test('open incident or missing document cannot redirect',async()=>{
  const active=harness();
  await assert.rejects(active.ctx.open({ID_Incidencia:id,Estado:'Abierta'}),/PDF final de cierre/);
  assert.equal(active.called,0);
  assert.equal(active.assigned,null);
  for(const payload of [{missing:true},{url:null}]){
    const missing=harness(undefined,payload);
    await assert.rejects(missing.ctx.open({ID_Incidencia:id,Estado:'Cerrada'}),/todavía no está disponible/);
    assert.equal(missing.assigned,null);
  }
});
test('untrusted URL cannot redirect outside private Supabase PDF',async()=>{
  for(const url of [
    'https://malicious.example/storage/v1/object/sign/parking-private-reports/document.pdf',
    'http://tefnzjvylcvffnorgzls.supabase.co/storage/v1/object/sign/parking-private-reports/document.pdf',
    api+'/storage/v1/object/sign/other-bucket/document.pdf',
    api+'/storage/v1/object/public/parking-private-reports/document.pdf'
  ]){
    const h=harness(undefined,{url});
    await assert.rejects(h.ctx.open({ID_Incidencia:id,Estado:'Cerrada'}),/enlace del PDF oficial no es válido/);
    assert.equal(h.assigned,null);
  }
});
test('both authenticated roles consume only the PDF_URL request; case URL still opens case',()=>{
  assert.match(auth,/deep\.get\('openIncident'\)/);
  assert.match(admin,/if\(consumeIncidentPdfDeepLink\(target\.ID_Incidencia\)\)/);
  assert.match(owner,/if\(preset\?\.incidentId&&consumeIncidentPdfDeepLink\(preset\.incidentId\)\)/);
  assert.match(owner,/openIncidentPdfFromEmailLink\(incident\)/);
  assert.match(admin,/openIncidentPdfFromEmailLink\(target\)/);
  assert.match(router,/action:'download-official-pdf'/);
  assert.match(router,/signed\.pathname\.startsWith\('\/storage\/v1\/object\/sign\/'\)/);
  assert.match(bundle,/function consumeIncidentPdfDeepLink\(/);
  assert.match(bundle,/async function openIncidentPdfFromEmailLink\(/);
  assert.doesNotMatch(isolated,/sendViaResend|processGroupedDispatch|db\.push/);
});
