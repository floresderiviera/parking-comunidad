import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { inspectEncryptedSnapshot } from '../backup-inventory-check.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'parking-inventory-test-'));
try {
  const names=['parking-db.sql.gz.enc','auth/auth-users.json.enc','auth/auth-config.json.enc','storage/parking-private/a.webp.enc','storage/parking-private-reports/reports/r.pdf.enc'];
  const files=names.map((p,i)=>{
    const dest=path.join(dir,p);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    const bytes=Buffer.from('fixture-'+i);
    fs.writeFileSync(dest,bytes);
    return {path:p,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
  });
  fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({
    encrypted:true,date:'2026-12-03',db:{path:names[0]},auth:{files:2},files,
    buckets:[{name:'parking-private',count:1,expected:1,errors:0},{name:'parking-private-reports',count:1,expected:1,errors:0}]
  }));
  assert.equal((await inspectEncryptedSnapshot(dir)).files,5);
  fs.appendFileSync(path.join(dir,names[4]),'changed');
  await assert.rejects(inspectEncryptedSnapshot(dir),/SHA-256 mismatch/);
  console.log('Encrypted iCloud snapshot inventory: valid manifest and corruption detection OK');
} finally {fs.rmSync(dir,{recursive:true,force:true});}
