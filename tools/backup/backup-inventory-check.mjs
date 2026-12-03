#!/usr/bin/env node
// Offline manifest and ciphertext integrity check. Never decrypts or contacts Supabase.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const root = path.join(os.homedir(), 'Library/Mobile Documents/com~apple~CloudDocs/Parking-Comunidad/Backups');

export async function inspectEncryptedSnapshot(dir) {
  const manifestPath = path.join(dir,'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  if (!manifest.encrypted || !Array.isArray(manifest.files) || manifest.files.length < 3) throw new Error('Invalid encrypted manifest');
  if (manifest.db?.path !== 'parking-db.sql.gz.enc' || manifest.auth?.files !== 2) throw new Error('Database/Auth manifest fields missing');
  if (!Array.isArray(manifest.buckets) || manifest.buckets.length !== 2) throw new Error('Unexpected bucket inventory');
  const expectedBuckets = new Set(['parking-private','parking-private-reports']);
  const declared = new Map();
  for (const b of manifest.buckets) {
    if (!expectedBuckets.delete(b.name) || !Number.isInteger(b.count) || b.count !== b.expected || b.errors !== 0) {
      throw new Error('Bucket inventory inconsistency');
    }
    declared.set(b.name,b.count);
  }
  if (expectedBuckets.size) throw new Error('Required Storage bucket missing');

  const files = new Map();
  for (const f of manifest.files) {
    if (!f || typeof f.path !== 'string' || !/^[a-f0-9]{64}$/i.test(f.sha256) || !f.path.endsWith('.enc')) {
      throw new Error('Invalid file manifest entry');
    }
    const parts = f.path.split('/');
    if (parts.some(p => !p || p === '.' || p === '..' || p.includes('\\')) || files.has(f.path)) {
      throw new Error('Unsafe or duplicate manifest path');
    }
    files.set(f.path, f.sha256.toLowerCase());
  }
  if (!files.has(manifest.db.path) || !files.has('auth/auth-users.json.enc') || !files.has('auth/auth-config.json.enc')) {
    throw new Error('Missing DB/Auth encrypted files');
  }
  const counts = new Map([...declared.keys()].map(k=>[k,0]));
  const found = new Set();
  async function walk(directory) {
    for (const entry of fs.readdirSync(directory,{withFileTypes:true})) {
      if (entry.name === 'manifest.json' && directory === dir) continue;
      const filename = path.join(directory,entry.name);
      if (entry.isSymbolicLink()) throw new Error('Symlinks not allowed in snapshot');
      if (entry.isDirectory()) { await walk(filename); continue; }
      if (!entry.isFile()) throw new Error('Unexpected item in snapshot');
      const rel = path.relative(dir,filename).split(path.sep).join('/');
      if (!files.has(rel) || found.has(rel)) throw new Error('Undeclared or duplicated file');
      found.add(rel);
      const h = crypto.createHash('sha256');
      await new Promise((resolve,reject)=>{
        const input = fs.createReadStream(filename);
        input.on('data', chunk=>h.update(chunk));
        input.on('error',reject);
        input.on('end',resolve);
      });
      if (h.digest('hex') !== files.get(rel)) throw new Error('Ciphertext SHA-256 mismatch');
      const parts=rel.split('/');
      if (parts[0] === 'storage') {
        if (!counts.has(parts[1])) throw new Error('Undeclared storage bucket');
        counts.set(parts[1],counts.get(parts[1])+1);
      }
    }
  }
  await walk(dir);
  if (found.size !== files.size) throw new Error('Missing encrypted file');
  for(const [name,count] of declared) if (counts.get(name) !== count) throw new Error('Storage count mismatch for ' + name);
  if (files.size !== 3+[...declared.values()].reduce((a,b)=>a+b,0)) throw new Error('Wrong total encrypted file count');
  return { files:files.size, buckets:Object.fromEntries(declared), date:manifest.date };
}

if (process.argv[1] && import.meta.url === new URL('file://' + path.resolve(process.argv[1])).href) {
  try {
    let dir=process.argv[2];
    if (!dir) {
      const versions=fs.readdirSync(root,{withFileTypes:true}).filter(x=>x.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(x.name)).map(x=>x.name).sort();
      if (!versions.length) throw new Error('No dated encrypted backups found in local iCloud Drive');
      dir=path.join(root,versions.at(-1));
    }
    const result=await inspectEncryptedSnapshot(path.resolve(dir));
    console.log('OK: encrypted snapshot checksums and manifest inventory verified');
    console.log('Date:',result.date);
    console.log('Encrypted files:',result.files);
    console.log('Storage counts:',JSON.stringify(result.buckets));
    console.log('This checks local iCloud Drive files, not cloud sync or database restore.');
  } catch(e) {
    console.error('CHECK FAILED:',e.message);
    process.exitCode=1;
  }
}
