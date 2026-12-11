import assert from 'node:assert/strict';
import fs from 'node:fs';
const src=fs.readFileSync('assets/js/owner/owner.js','utf8');
const css=fs.readFileSync('assets/css/app.css','utf8');
const section=src.slice(src.indexOf('async function ownerHome(){'));
const order=['<h1>Inicio</h1>','owner-home-houses-section','<h2>Estado general</h2>',
  '<h2>Pendientes</h2>','<h2>Acciones rápidas</h2>','<h2>Requiere tu atención</h2>'];
for(let i=1;i<order.length;i++){
  assert.ok(section.indexOf(order[i])>section.indexOf(order[i-1]),
    'Dashboard order: '+order[i]);
}
assert.equal(section.match(/owner-home-houses-section/g).length,1);
assert.match(section,/owner-home-slot-qr/);
assert.match(section,/owner-home-house-exchange/);
assert.match(section,/owner-home-exchange-select/);
assert.match(section,/ownerAssignSlot\(v,vs\)/);
assert.match(section,/h\.Estado==='Activa'&&reserve\.length/);
assert.match(section,/v\.Estado==='Desasignado'&&v\.QR_Estado==='Activo'&&!!v\.QR_Token/);
assert.match(section,/current\.Estado!==v\.Estado/);
const i18n=fs.readFileSync('assets/js/i18n.js','utf8');
assert.match(i18n,/PARKING_I18N\.es\.ownerSwap=/);
assert.match(i18n,/PARKING_I18N\.en\.ownerSwap=/);
assert.match(section,/QR_Estado==='Activo'&&v.QR_Token/);
assert.match(section,/v.Estado==='Activo'&&v.Tipo!=='Moto'/);
assert.match(section,/if\(v.Estado==='Baja'\|\|v.Estado==='Suspendido'\)/);
assert.match(section,/pendingFor\(v,'REACTIVACION_VEHICULO'\)/);
assert.match(section,/pendingFor\(v,'RENOVACION_QR'\)/);
assert.match(section,/v.Estado==='Desasignado'&&v.Tipo!=='Moto'/);
assert.match(section,/attention.length\?/);
assert.match(section,/ownerRequest\(item.v,'REACTIVACION_VEHICULO'\)/);
assert.match(section,/ownerRequest\(item.v,'RENOVACION_QR'\)/);
assert.match(section,/ownerReplaceVehicle\(v\)/);
assert.match(section,/temporaryPeriodsPanel\(v,ownerVehicles\)/);
assert.match(section,/ownerQr\(vehicle\)/);
assert.match(section,/data-action="temporary"/);
assert.match(section,/data-action="replace"/);
assert.ok(!section.includes('Mis QR'));
assert.ok(!section.includes('owner-home-global-qr'));
assert.match(css,/@media\(max-width:720px\)/);
assert.match(css,/\.owner-home-quick-grid\{grid-template-columns:1fr\}/);
console.log('Owner home dashboard structure, conditional actions, existing flows and mobile layout: OK');
assert.ok(src.includes("v.Estado==='Activo'? `<button class=\"secondary owner-periods\""));
assert.ok(src.includes("v.Tipo==='Moto'?'No aplica':(v.QR_Estado||'—')"));
