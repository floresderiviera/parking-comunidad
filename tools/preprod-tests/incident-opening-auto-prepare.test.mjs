// Opening report preparation is automatic after incident creation, but no
// emails, Supabase network or real data are used by these offline checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const frontend=fs.readFileSync(new URL('../../assets/js/admin/incidents.js',import.meta.url),'utf8');
const backend=fs.readFileSync(new URL('../../supabase/functions/parking-notifications/index.ts',import.meta.url),'utf8');
const router=fs.readFileSync(new URL('../../assets/js/supabase/router.js',import.meta.url),'utf8');
const begin=frontend.indexOf('async function prepareIncidentOpeningReports(');
const end=frontend.indexOf('function unregisteredCollageItems(',begin);
assert.ok(begin>0&&end>begin,'PDF opening preparation must exist');
const helper=frontend.slice(begin,end);
const base={ID_Incidencia:'inc-1',Estado:'Abierta',FechaCierre:null,
  Fotos:['signed-a','signed-b'],Seguimientos:[]};
function fixture(record=base) {
  const calls=[];
  class FileReader {
    readAsDataURL(){this.result='data:application/pdf;base64,JVBERi0xLjQ=';this.onload();}
  }
  const context={
    FileReader,Set,Promise,
    call:async(action,payload)=>{
      calls.push({action,payload});
      if(action==='listIncidentsPayload')return {rows:[record]};
      if(action==='uploadIncidentOpeningPdf')return {ok:true};
      throw new Error('Unexpected mocked call: '+action);
    },
    incidentPhotoUrls:row=>row.Fotos||[],
    recordHousingLabel:()=> 'Bloque 1, 2A',
    generateIncidentPdf:async(row,housing,options)=>{
      assert.equal(row.ID_Incidencia,'inc-1');
      assert.equal(housing,'Bloque 1, 2A');
      assert.equal(options.asBlob,true);
      assert.equal(options.requireAllPhotos,true);
      return {size:2048};
    }
  };
  vm.createContext(context);
  vm.runInContext(helper+'\nthis.prepare=prepareIncidentOpeningReports;',context);
  return {calls,prepare:context.prepare};
}
test('opens document after initial evidence with exact private photo paths',async()=>{
  const f=fixture();
  const errors=await f.prepare(['inc-1','inc-1'],['storage:community/pending/a.jpg','storage:community/pending/b.jpg']);
  assert.equal(errors.length,0);
  assert.deepEqual(f.calls.map(x=>x.action),['listIncidentsPayload','uploadIncidentOpeningPdf']);
  assert.equal(f.calls[1].payload.photoPaths.length,2);
  assert.equal(f.calls[1].payload.pdfBase64,'JVBERi0xLjQ=');
});
test('refuses partial evidence, already closed or followed-up case',async()=>{
  for(const record of [
    {...base,Fotos:['signed-a']},
    {...base,Estado:'Cerrada',FechaCierre:'2026-12-09'},
    {...base,Seguimientos:[{ID_Seguimiento:'followup'}]}
  ]){
    const f=fixture(record);
    const errors=await f.prepare(['inc-1'],['photo-1','photo-2']);
    assert.equal(errors.length,1);
    assert.deepEqual(f.calls.map(x=>x.action),['listIncidentsPayload']);
  }
});
test('server endpoint is restricted, immutable, recent and never sends mail',()=>{
  const begin=backend.indexOf("if(action==='upload-opening-pdf')");
  const end=backend.indexOf("if(action==='upload-pdf')",begin);
  assert.ok(begin>=0&&end>begin);
  const action=backend.slice(begin,end);
  for(const token of ['authenticatedOpeningPdfWriter','created_at',
    'parking_notification_dispatch','release_state','incident_followups',
    'file_objects','photo_paths','OPENING_PDF_EVIDENCE_INCOMPLETE',
    'OPENING_PDF_IMMUTABLE_CONFLICT','upsert:false',
    'OPENING_PDF_EVENT_NOT_PENDING']){
    assert.ok(action.includes(token),token);
  }
  assert.doesNotMatch(action,/sendViaResend\(|processGroupedDispatch\(|sendViaGmailApi\(/);
  assert.match(router,/case 'uploadIncidentOpeningPdf'/);
  assert.match(frontend,/await prepareIncidentOpeningReports\(createdIds,data\.Fotos\)/);
  assert.match(frontend,/if\(out\.mode==='CREATED'\)/);
  assert.ok(backend.includes('Number.isFinite(eventOffset)'),'Must reject invalid event times');
});
