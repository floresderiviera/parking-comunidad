// 100% offline grouped worker & immutable PDF checks, no credentials/network/DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const {buildSync}=createRequire(import.meta.url)('esbuild');
async function load(path){
  const built=buildSync({entryPoints:[new URL(path,import.meta.url).pathname],
    bundle:true,format:'esm',platform:'neutral',target:'es2022',write:false}).outputFiles[0].text;
  return import('data:text/javascript;base64,'+Buffer.from(built).toString('base64'));
}
const {generateIncidentEventPdf}=await load('../../supabase/functions/parking-notifications/incident-event-pdf.ts');
const {processGroupedDispatch}=await load('../../supabase/functions/parking-notifications/grouped-dispatch-worker.ts');
// Synthetic structurally valid PDF fixture for transport mechanics, not
// proof of visual parity with the real jsPDF report.
function reviewedPdfFixture(record){
  const pdf=new TextDecoder().decode(generateIncidentEventPdf(record));
  const marker='%Parking Comunidad';
  return new TextEncoder().encode(pdf.replace(marker,'%'+ 'R'.repeat(marker.length-1)));
}

const UUID=n=>String(n).padStart(8,'0')+'-0000-4000-8000-000000000001';
const row={
  id:UUID(10),entity_id:UUID(12),community_id:UUID(11),owner_user_id:UUID(1),
  event_type:'incident.created',event_at:'2026-12-08T19:31:00.000Z',
  type_label:'QR no presentado',state_label:'Abierta',
  event_snapshot:{observed_plate:'0033HGC',description:'Vehiculo en plaza ajena'},
  period_start:null,period_end:null,attachment_path:null,
  created_at:'2026-12-08T19:31:01.000Z',origin:'live',release_state:'approved',
  state:'pending',attempts:0,next_attempt_at:null,locked_until:null
};
const settings={
  enabled:true,disabled:false,dryRun:false,cutoff:'2026-12-08T19:27:09.000Z',
  resend:{from:'notificaciones@parking-comunidad.cloudns.ph',apiKey:'re_not_real_123456789'}
};
const app='https://floresderiviera.github.io/parking-comunidad/index.html';

test('immutable opening and closing PDF have valid offsets and frozen contents',()=>{
  for(const kind of ['incident.created','incident.closed']){
    const caseRow={...row,event_type:kind,state_label:kind==='incident.created'?'Abierta':'Cerrada',
      event_snapshot:{...row.event_snapshot,close_action:'Aviso',close_comment:'ADMIN_PRIVATE_COMMENT_NEVER_EMAIL'}};
    const bytes=generateIncidentEventPdf(caseRow);
    const pdf=Buffer.from(bytes).toString('utf8');
    assert.match(pdf,/^%PDF-1\.4/);
    assert.match(pdf,/\n%%EOF\n$/);
    assert.match(pdf,/\/Type \/Page /);
    assert.match(pdf,/0033HGC/);
    assert.doesNotMatch(pdf,/ADMIN_PRIVATE_COMMENT_NEVER_EMAIL/);
    assert.match(pdf,/QR no presentado/);
    assert.ok(pdf.includes(kind==='incident.created'?'REGISTRO DE INCIDENCIA':'CIERRE DE INCIDENCIA'));
    const offset=Number(pdf.match(/startxref\n(\d+)\n%%EOF/)[1]);
    assert.equal(pdf.slice(offset,offset+5),'xref\n');
    assert.ok(bytes.length<12000);
  }
  assert.throws(()=>generateIncidentEventPdf({...row,event_snapshot:null}),/Missing immutable/);
});
function fixture(record={...row},opts={}){
  const queue=structuredClone(record),pdfs=new Map(),reads=[],updates=[],sends=[];
  const incidentCase={
    id:queue.entity_id,community_id:queue.community_id,state:opts.caseState||'Abierta',
    created_at:opts.caseCreatedAt||'2026-12-07T10:00:00.000Z'
  };
  const memberships=[
    {user_id:UUID(1),community_id:row.community_id,state:'Activo',roles:['PROPIETARIO']},
    {user_id:UUID(2),community_id:row.community_id,state:'Activo',roles:['ADMIN']},
    {user_id:UUID(3),community_id:row.community_id,state:'Activo',roles:['ADMIN']},
    {user_id:UUID(4),community_id:row.community_id,state:'Activo',roles:['ADMIN']}
  ];
  const profiles=[
    {user_id:UUID(1),email:'owner@example.net',state:'Activo'},
    {user_id:UUID(2),email:'admin2@example.net',state:'Activo'},
    {user_id:UUID(3),email:'admin1@example.net',state:'Activo'},
    {user_id:UUID(4),email:'admin3@example.net',state:'Activo'}
  ];
  class Q{
    constructor(table){this.table=table;this.pred=[];this.updates=null;this.n=Infinity;}
    select(){return this;}
    in(key,vals){this.pred.push(x=>vals.includes(x[key]));return this;}
    eq(key,value){this.pred.push(x=>x[key]===value);return this;}
    gte(key,value){this.pred.push(x=>String(x[key])>=String(value));return this;}
    order(){return this;}
    limit(n){this.n=n;return this;}
    update(patch){this.updates=patch;return this;}
    async maybeSingle(){const x=await this.run();return {data:x.data?.[0]||null,error:x.error};}
    then(ok,bad){return this.run().then(ok,bad);}
    async run(){
      reads.push(this.table);
      let rows;
      if(this.table==='parking_notification_dispatch')rows=[queue];
      else if(this.table==='community_members')rows=memberships;
      else if(this.table==='profiles')rows=profiles;
      else if(this.table==='incidents')rows=[incidentCase];
      else if(this.table==='parking_notification_outbox')
        rows=opts.legacySent?[{id:'legacy',community_id:queue.community_id,
          event_type:'incident.created',entity_id:queue.entity_id,state:'sent'}]:[];
      else if(this.table==='requests')rows=[{id:queue.entity_id,community_id:queue.community_id}];
      else throw new Error('Unmocked '+this.table);
      const results=rows.filter(x=>this.pred.every(p=>p(x))).slice(0,this.n);
      if(this.updates){for(const x of results){Object.assign(x,this.updates);updates.push(this.updates);} }
      return {data:results.map(x=>structuredClone(x)),error:null};
    }
  }
  const service={
    from:table=>new Q(table),
    storage:{from:()=>({
      download:async(path)=>{
        reads.push('storage:download');
        if(!pdfs.has(path))return {data:null,error:{message:'not found'}};
        const copy=pdfs.get(path).slice();
        return {data:{arrayBuffer:async()=>copy.buffer},error:null};
      },
      upload:async(path,bytes)=>{
        reads.push('storage:upload');
        if(pdfs.has(path))return {error:{message:'duplicate'}};
        pdfs.set(path,bytes.slice());return {error:null};
      }
    })}
  };
  // Live opening fixture starts with a separately prepared immutable object.
  if(queue.origin==='live'&&queue.event_type==='incident.created'&&
     queue.event_snapshot&&opts.preloadOfficial!==false){
    const path=queue.community_id+'/incidents/'+queue.entity_id+
      '/opening-'+queue.id+'.pdf';
    pdfs.set(path,reviewedPdfFixture(queue));
  }
  const injected={
    send:async(input,env)=>{
      sends.push({input,env});
      if(opts.sendError)throw Error('timeout after possible acceptance');
      return 'resend-accepted:fake-provider-id';
    }
  };
  return {service,queue,pdfs,reads,updates,sends,injected,incidentCase,
    run:(cfg=settings)=>processGroupedDispatch(service,app,cfg,injected)};
}
test('three independent gates fail closed before any database read',async()=>{
  for(const cfg of [
    {...settings,disabled:true},
    {...settings,enabled:false},
    {...settings,cutoff:null},
    {...settings,cutoff:'2026-12-08'}
  ]){
    const f=fixture();
    const res=await f.run(cfg);
    assert.equal(res.sent,0);
    assert.equal(f.reads.length,0);
    assert.equal(f.sends.length,0);
  }
});
test('dry run is truly read only: no reservations, Storage writes or provider calls',async()=>{
  const f=fixture();
  const result=await f.run({...settings,dryRun:true});
  assert.equal(result.mode,'DRY_RUN');
  assert.equal(result.sent,0);
  assert.equal(f.queue.state,'pending');
  assert.equal(f.updates.length,0);
  assert.ok(f.reads.every(x=>x==='parking_notification_dispatch'));
  assert.equal(f.sends.length,0);
});
test('one grouped provider call with preloaded PDF and owner To/three admins CC',async()=>{
  const f=fixture();
  const res=await f.run();
  assert.equal(res.sent,1);
  assert.equal(f.queue.state,'sent');
  assert.equal(f.sends.length,1);
  assert.equal(f.sends[0].input.recipient,'owner@example.net');
  assert.deepEqual(f.sends[0].input.cc,['admin1@example.net','admin2@example.net','admin3@example.net']);
  assert.equal(f.sends[0].input.template.id,'incident-notification');
  assert.equal(f.sends[0].input.attachments.length,1);
  assert.match(f.queue.attachment_path,/opening-/);
  assert.equal(Buffer.from(f.sends[0].input.attachments[0].content,'base64').slice(0,5).toString(),'%PDF-');
  assert.equal((await f.run()).sent,0,'must never replay sent row');
  assert.equal(f.sends.length,1);
});

test('live incident opening without official PDF fails closed, no short fallback',async()=>{
  const f=fixture(undefined,{preloadOfficial:false});
  const result=await f.run();
  assert.equal(result.sent,0);
  assert.equal(result.failed,1);
  assert.equal(f.sends.length,0);
  assert.equal(f.queue.attachment_path,null);
  assert.equal(f.reads.includes('storage:upload'),false);
  assert.match(f.queue.last_error,/OFFICIAL_OPENING_PDF_REQUIRED/);
});
test('existing obsolete short opening PDF is forbidden',async()=>{
  const f=fixture(undefined,{preloadOfficial:false});
  const path=f.queue.community_id+'/incidents/'+f.queue.entity_id+
    '/opening-'+f.queue.id+'.pdf';
  f.pdfs.set(path,generateIncidentEventPdf(f.queue));
  const result=await f.run();
  assert.equal(result.sent,0);
  assert.equal(result.failed,1);
  assert.equal(f.sends.length,0);
  assert.match(f.queue.last_error,/LEGACY_REDUCED_PDF_FORBIDDEN/);
});
test('live closing reuses canonical final PDF and freezes byte-identical event attachment',async()=>{
  const final={...row,event_type:'incident.closed',state_label:'Cerrada'};
  const f=fixture(final,{preloadOfficial:false,caseState:'Cerrada'});
  const canonical=final.community_id+'/incidents/'+final.entity_id+'/informe-oficial.pdf';
  const eventPath=final.community_id+'/incidents/'+final.entity_id+'/closing-'+final.id+'.pdf';
  const bytes=reviewedPdfFixture(final);
  f.pdfs.set(canonical,bytes);
  const result=await f.run();
  assert.equal(result.sent,1);
  assert.equal(f.sends.length,1);
  assert.equal(f.queue.attachment_path,eventPath);
  assert.equal(f.reads.includes('storage:upload'),true);
  assert.deepEqual(f.pdfs.get(eventPath),bytes);
  assert.deepEqual(Buffer.from(f.sends[0].input.attachments[0].content,'base64'),Buffer.from(bytes));
  assert.equal((await f.run()).sent,0,'must not send a second time');
});
test('closing without canonical final PDF never generates abbreviated replacement',async()=>{
  const f=fixture({...row,event_type:'incident.closed',state_label:'Cerrada'},
    {caseState:'Cerrada',preloadOfficial:false});
  const result=await f.run();
  assert.equal(result.sent,0);
  assert.equal(result.failed,1);
  assert.equal(f.sends.length,0);
  assert.equal(f.reads.includes('storage:upload'),false);
  assert.match(f.queue.last_error,/OFFICIAL_CLOSING_PDF_REQUIRED/);
});
test('worker no longer generates abbreviated incident PDF',()=>{
  const code=fs.readFileSync(new URL('../../supabase/functions/parking-notifications/grouped-dispatch-worker.ts',import.meta.url),'utf8');
  assert.doesNotMatch(code,/import \{generateIncidentEventPdf\}/);
  assert.doesNotMatch(code,/pdf\(row\)|injected\.pdf/);
  assert.match(code,/OFFICIAL_OPENING_PDF_REQUIRED/);
  assert.match(code,/LEGACY_REDUCED_PDF_FORBIDDEN/);
  assert.match(code,/informe-oficial\.pdf/);
});
test('ambiguous provider response remains held for manual review',async()=>{
  const f=fixture(undefined,{sendError:true});
  const result=await f.run();
  assert.equal(result.failed,1);
  assert.equal(f.queue.state,'failed');
  assert.equal(f.queue.next_attempt_at,'2099-12-31T00:00:00.000Z');
  assert.match(f.queue.last_error,/MANUAL_RECONCILIATION_REQUIRED/);
  assert.equal(f.sends.length,1);
});
test('grouped requests render templates without attachments or Storage',async()=>{
  for(const [eventType,alias,state] of [
    ['request.created','parking-request-notice','Abierta'],
    ['request.resolved','solicitud-resuelta','Aprobada']
  ]){
    const f=fixture({...row,event_type:eventType,type_label:'RENOVACION_QR',
      state_label:state,event_snapshot:null,attachment_path:null});
    const result=await f.run();
    assert.equal(result.sent,1);
    assert.equal(f.sends.length,1);
    assert.equal(f.sends[0].input.template.id,alias);
    assert.equal(f.sends[0].input.attachments.length,0);
    assert.equal(f.reads.filter(x=>x.startsWith('storage:')).length,0);
  }
});
test('weekly report delivers one existing immutable XLSX to active admins',async()=>{
  const path=row.community_id+'/2026-12-07/Informe_Incidencias_2026-12-07.xlsx';
  const f=fixture({...row,event_type:'weekly.report',owner_user_id:null,
    type_label:'Informe semanal',state_label:null,
    period_start:'2026-12-07',period_end:'2026-12-14',
    event_snapshot:null,attachment_path:path});
  f.pdfs.set(path,new Uint8Array([0x50,0x4b,0x03,0x04,1,2,3,4,5,6,7]));
  const result=await f.run();
  assert.equal(result.sent,1);
  assert.equal(f.sends.length,1);
  assert.equal(f.sends[0].input.recipient,'admin1@example.net');
  assert.deepEqual(f.sends[0].input.cc,['admin2@example.net','admin3@example.net']);
  assert.equal(f.sends[0].input.template.id,'weekly-incident-report');
  assert.equal(f.sends[0].input.attachments[0].filename,'Informe_semanal.xlsx');
  assert.equal(f.reads.includes('storage:upload'),false);
});
test('no incident snapshot fails closed without contacting Resend',async()=>{
  const f=fixture({...row,event_snapshot:null});
  const result=await f.run();
  assert.equal(result.failed,1);
  assert.equal(f.sends.length,0);
});

test('unapproved historic recovery is held; worker cannot send it',async()=>{
  const f=fixture({...row,origin:'recovery',release_state:'held'});
  const result=await f.run();
  assert.equal(result.sent,0);
  assert.equal(f.queue.state,'pending');
  assert.equal(f.sends.length,0);
});
test('approved historic recovery without reviewed official PDF fails closed',async()=>{
  const f=fixture({...row,origin:'recovery',release_state:'approved',
    event_at:'2026-12-07T10:00:00.000Z'});
  const result=await f.run();
  assert.equal(result.sent,0);
  assert.equal(result.failed,1);
  assert.equal(f.sends.length,0);
  assert.equal(f.queue.attachment_path,null);
  assert.equal(f.reads.includes('storage:upload'),false);
  assert.match(f.queue.last_error,/OFFICIAL_OPENING_PDF_REQUIRED/);
});
test('approved open recovery sends exactly once using historical owner',async()=>{
  const f=fixture({...row,origin:'recovery',release_state:'approved',
    event_at:'2026-12-07T10:00:00.000Z'});
  // Simulate an already reviewed immutable official opening document.
  // The actual PDF creation/review workflow is deliberately a separate gate.
  const officialPath=f.queue.community_id+'/incidents/'+f.queue.entity_id+
    '/opening-'+f.queue.id+'.pdf';
  f.pdfs.set(officialPath,reviewedPdfFixture(f.queue));
  const result=await f.run();
  assert.equal(result.sent,1);
  assert.equal(f.sends.length,1);
  assert.equal(f.sends[0].input.recipient,'owner@example.net');
  assert.equal((await f.run()).sent,0);
});
test('closed historic incident is obsoleted, never emailed',async()=>{
  const f=fixture({...row,origin:'recovery',release_state:'approved',
    event_at:'2026-12-07T10:00:00.000Z'},{caseState:'Cerrada'});
  const result=await f.run();
  assert.equal(result.sent,0);
  assert.equal(f.queue.state,'obsolete');
  assert.equal(f.sends.length,0);
});
test('legacy-sent historic case is suppressed',async()=>{
  const f=fixture({...row,origin:'recovery',release_state:'approved',
    event_at:'2026-12-07T10:00:00.000Z'},{legacySent:true});
  const result=await f.run();
  assert.equal(result.sent,0);
  assert.equal(f.queue.state,'obsolete');
  assert.equal(f.sends.length,0);
});
test('old incident outside approved historic window is not released',async()=>{
  const f=fixture({...row,origin:'recovery',release_state:'approved',
    event_at:'2026-12-06T22:59:59.000Z'},
    {caseCreatedAt:'2026-12-06T22:59:59.000Z'});
  const result=await f.run();
  assert.equal(result.sent,0);
  assert.equal(f.queue.state,'obsolete');
  assert.equal(f.sends.length,0);
});
test('incident closes during PDF preparation: final guard prevents mail',async()=>{
  const f=fixture({...row,origin:'recovery',release_state:'approved',
    event_at:'2026-12-07T10:00:00.000Z'});
  const officialPath=f.queue.community_id+'/incidents/'+f.queue.entity_id+
    '/opening-'+f.queue.id+'.pdf';
  f.pdfs.set(officialPath,reviewedPdfFixture(f.queue));
  const original=f.service.storage.from;
  f.service.storage.from=(bucketName)=>{
    const storage=original(bucketName);
    const download=storage.download;
    storage.download=async(...args)=>{
      const result=await download(...args);
      f.incidentCase.state='Cerrada';
      return result;
    };
    return storage;
  };
  const result=await f.run();
  assert.equal(result.sent,0);
  assert.equal(f.queue.state,'obsolete');
  assert.equal(f.sends.length,0);
});
test('tick is grouped-only and weekly generator no longer creates legacy messages',async()=>{
  const {readFileSync}=await import('node:fs');
  const source=readFileSync(new URL('../../supabase/functions/parking-notifications/index.ts',import.meta.url),'utf8');
  const tick=source.slice(source.indexOf("if(action==='tick')"),source.indexOf("if(action==='download-official-pdf')"));
  assert.match(tick,/processGroupedDispatch\(/);
  assert.doesNotMatch(tick,/processOutbox\(/);
  const weekly=source.slice(source.indexOf('async function saveReport('),source.indexOf('function weeklyBase('));
  assert.doesNotMatch(weekly,/parking_queue_weekly_report|parking_notification_outbox|recipient_email/);
});
