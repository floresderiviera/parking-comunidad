// One shared manual for PRE and PRO. Offline regression only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=p=>fs.readFileSync(new URL('../../'+p,import.meta.url),'utf8');

test('button has one shared Pages URL in source and compiled bundle',()=>{
  const src=read('assets/js/auth-navigation.js');
  const compiled=read('assets/js/app.bundle.js');
  const fn=src.match(/function userManualUrl\(\)\{[\s\S]*?\n\}/)?.[0];
  assert.ok(fn);
  assert.match(fn,/https:\/\/floresderiviera\.github\.io\/parking-comunidad\/docs\/user-manual\/manual\.html\?lang=/);
  assert.match(fn,/currentLanguage\(\)==='en'/);
  assert.doesNotMatch(fn,/preproduccion|\.pdf/);
  assert.ok(compiled.includes(fn));
});
test('Pages copies shared docs to the root, never separately per environment',()=>{
  const y=read('.github/workflows/deploy-pages.yml');
  for(const name of ['manual.html','Manual_Usuario_Parking_Comunidad_ES.md','Community_Parking_User_Manual_EN.md']){
    assert.ok(y.includes('pre-src/docs/user-manual/'+name));
    assert.ok(y.includes('_site/docs/user-manual/'+name));
  }
});
test('viewer reads same-origin Markdown with HTML disabled',()=>{
  const html=read('docs/user-manual/manual.html');
  assert.match(html,/fetch\(new URL\(filename,location\.href\),\{credentials:'omit',cache:'no-store'\}\)/);
  assert.match(html,/html:false/);
  assert.match(html,/Community_Parking_User_Manual_EN\.md/);
  assert.match(html,/Manual_Usuario_Parking_Comunidad_ES\.md/);
  assert.doesNotMatch(html,/api\.github\.com|SERVICE_ROLE|GITHUB_TOKEN/);
});
test('the same ES and EN manuals state current operational and PRE-only limits',()=>{
  const es=read('docs/user-manual/Manual_Usuario_Parking_Comunidad_ES.md');
  const en=read('docs/user-manual/Community_Parking_User_Manual_EN.md');
  assert.match(es,/habilitados en el backend compartido/);
  assert.match(en,/enabled in the shared backend/);
  assert.match(es,/26 avisos históricos pendientes/);
  assert.match(en,/26 historical notices pending/);
  assert.match(es,/PDF_URL/);assert.match(en,/PDF_URL/);
  assert.match(es,/PRE/);assert.match(en,/PRO/);
  assert.doesNotMatch(es,/Los envios operativos siguen bloqueados/);
  assert.doesNotMatch(en,/Operational sending remains disabled/);
});
