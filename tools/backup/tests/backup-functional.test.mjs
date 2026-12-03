#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { enumerateStorageObjects, safeStoragePath, encryptFile, hashFile, validateBackupDirectory } from '../backup.mjs';

for (const name of ['../other', '/root', 'a//b', 'a/../b', 'a\\b']) {
  assert.throws(() => safeStoragePath(name));
}
const pages = [];
const sample = async (bucket, prefix, limit, offset) => {
  pages.push({ prefix, offset });
  const fixtures = prefix === '' ? [{name:'folder',id:null,metadata:null}, ...Array.from({length:105},(_,i)=>({name:'root'+i,id:'r'+i,metadata:{size:i}}))]
    : prefix === 'folder/' ? [{name:'nested',id:null,metadata:null},{name:'nestedfile',id:'n',metadata:{size:2}}]
    : [{name:'deep',id:'d',metadata:{size:3}}];
  return fixtures.slice(offset,offset+limit);
};
const objects=await enumerateStorageObjects('test',sample,40);
assert.equal(objects.length,107);
assert(objects.some(x=>x.name==='folder/nested/deep'));
assert(pages.some(x=>x.offset===80));
await assert.rejects(enumerateStorageObjects('test',async()=>({error:'denied'})));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'parking-backup-fixtures-'));
try {
  const encrypted=path.join(dir,'snapshot');
  fs.mkdirSync(encrypted);
  const db=path.join(dir,'db.gz');
  fs.writeFileSync(db,'dummy gzip fixture');
  encryptFile(db,path.join(encrypted,'parking-db.sql.gz.enc'),'secret');
  const authDir=path.join(encrypted,'auth');
  fs.mkdirSync(authDir);
  for(const name of ['auth-users.json','auth-config.json']){
    const src=path.join(dir,name);fs.writeFileSync(src,'{}');
    encryptFile(src,path.join(authDir,name+'.enc'),'secret');
  }
  const files=['parking-db.sql.gz.enc',...['auth-users.json','auth-config.json'].map(n=>'auth/'+n+'.enc')].map(p=>({path:p,sha256:hashFile(path.join(encrypted,p))}));
  fs.writeFileSync(path.join(encrypted,'manifest.json'),JSON.stringify({encrypted:true,db:{plaintext_sha256:hashFile(db)},files}));
  assert.equal(validateBackupDirectory(encrypted,'secret'),true);
  fs.appendFileSync(path.join(authDir,'auth-users.json.enc'),'corruption');
  assert.equal(validateBackupDirectory(encrypted,'secret'),false);
} finally {fs.rmSync(dir,{recursive:true,force:true});}
console.log('Functional backup fixtures: nested pagination, unsafe paths, integrity/corruption OK');
