// Genuine offline PDF-byte inspection; no calls to Supabase, Gmail or Storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateOwnerSafePdf,ownerSafePdfFields}
  from '../../supabase/functions/parking-notifications/owner-safe-pdf.mjs';
const edge=readFileSync('supabase/functions/parking-notifications/index.ts','utf8');
const owner=readFileSync('assets/js/owner/owner.js','utf8');
const incident={
 id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 state:'Cerrada',type:'QR no presentado',
 close_action:'Sin actuación',closed_at:'2026-12-07T17:00:00Z',
 description:'DESCRIPCION PRIVADA Q78',close_comment:'COMENTARIO INTERNO Z42',
 observed_plate:'1234ABC',infraction_plate:'9876DEF',
 related_plate:'1111GGG',admin_email:'admin@example.invalid',
 followups:[{observation:'SEGUIMIENTO PRIVADO'}],
 photos:['https://example.invalid/evidence.jpg'],
 compliance_points:6
};
test('real owner PDF has valid xref, trailer, startxref and report fields',()=>{
 const bytes=generateOwnerSafePdf(incident);
 const text=new TextDecoder().decode(bytes);
 assert.ok(text.startsWith('%PDF-1.4\n'));
 assert.match(text,/\/Type \/Catalog/);
 assert.match(text,/\/Type \/Page /);
 assert.match(text,/xref\n0 6\n/);
 assert.match(text,/trailer\n<< \/Size 6 \/Root 1 0 R >>/);
 const offset=Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)?.[1]);
 assert.ok(Number.isInteger(offset)&&offset>0);
 assert.equal(text.slice(offset,offset+5),'xref\n');
 assert.ok(text.includes(incident.id));
 assert.ok(text.includes('Sin actuacion'));
 assert.ok(text.includes('QR no presentado'));
});
test('owner PDF cannot contain arbitrary private case fields even if supplied',()=>{
 const bytes=generateOwnerSafePdf(incident);
 const text=new TextDecoder().decode(bytes);
 for(const secret of ['DESCRIPCION PRIVADA Q78','COMENTARIO INTERNO Z42',
 '1234ABC','9876DEF','1111GGG','admin@example.invalid',
 'SEGUIMIENTO PRIVADO','evidence.jpg','compliance_points'])
   assert.ok(!text.includes(secret),'owner PDF leaked '+secret);
 assert.equal(ownerSafePdfFields(incident).length,8);
});
test('closed case required, invalid identifier rejected and PDF literal escaped',()=>{
 assert.throws(()=>generateOwnerSafePdf({...incident,state:'Abierta'}),/Only closed/);
 assert.throws(()=>generateOwnerSafePdf({...incident,id:'../../traversal'}),/Invalid incident/);
 const pdf=new TextDecoder().decode(generateOwnerSafePdf({...incident,type:'Otro (QR) \\ revision'}));
 assert.ok(pdf.includes('Otro'));
 assert.ok(pdf.includes(String.raw`\(QR\)`));
 assert.ok(pdf.includes(String.raw`\\ revision`));
});
test('owner endpoint never exposes administrative signed URL',()=>{
 const from=edge.indexOf("if(action==='download-official-pdf')");
 const to=edge.indexOf("if(action==='upload-pdf')",from);
 const route=edge.slice(from,to);
 assert.ok(from>=0&&to>from);
 const ownerBranch=route.slice(route.indexOf("if(authorized.audience==='OWNER')"),
                             route.indexOf('const expected='));
 assert.match(ownerBranch,/pdf_base64:encode64\(generateOwnerSafePdf\(incident\)\)/);
 assert.doesNotMatch(ownerBranch,/createSignedUrl|attachment_path/);
 assert.match(owner,/result\?\.audience!=='OWNER'/);
 assert.match(owner,/downloadIncidentPdfFile\(safeUrl,\{ID_Incidencia:incident\.ID_Incidencia,Estado:'Cerrada'\}\)/);
});
test('OWNER email attachment is generated from verified current property',()=>{
 const p=edge.slice(edge.indexOf('async function processOutbox('),edge.indexOf('async function authenticatedAdmin('));
 const start=p.indexOf('const isOwnerClosure='),end=p.indexOf('}else if(row.attachment_path){',start);
 assert.ok(start>=0&&end>start);
 const ownerBranch=p.slice(start,end);
 assert.match(ownerBranch,/responsible_at_event_user_id!==row.recipient_user_id/);
 assert.match(ownerBranch,/\.eq\('responsible_user_id',row.recipient_user_id\)/);
 assert.match(ownerBranch,/generateOwnerSafePdf\(incident\)/);
 assert.match(ownerBranch,/Informe_cierre_propietario\.pdf/);
 assert.doesNotMatch(ownerBranch,/\.download\(row.attachment_path\)/);
 assert.match(edge,/const OPERATIONAL_EMAILS_DISABLED = true;/);
});
