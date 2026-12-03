#!/usr/bin/env node
// Read-only preflight of Supabase Auth and Storage. Never prints credentials or private objects.
import { execFileSync } from 'node:child_process';
import https from 'node:https';

const projectRef = 'tefnzjvylcvffnorgzls';
const baseUrl = new URL('https://' + projectRef + '.supabase.co');
const buckets = ['parking-private', 'parking-private-reports'];
const pageSize = 100;

function apiKeyHeaders(key) {
  const clean = String(key || '').trim();
  if (clean.startsWith('sb_secret_')) return { apikey: clean };
  if (/^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(clean))
    return { apikey: clean, Authorization: 'Bearer ' + clean };
  throw new Error('Keychain value is not a recognized admin API key; check project API Keys');
}

function keychainSecret(name) {
  return execFileSync('/usr/bin/security', [
    'find-generic-password', '-a', process.env.USER || '', '-s', name, '-w'
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trimEnd();
}

async function request(path, method = 'GET', body = null, secret) {
  const target = new URL(path, baseUrl);
  const bytes = body === null ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const headers = { ...apiKeyHeaders(secret), Accept: 'application/json' };
    if (bytes) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(bytes.length);
    }
    const req = https.request(target, { method, headers, timeout: 15000 }, res => {
      const chunks = [];
      let size = 0;
      res.on('data', data => {
        size += data.length;
        if (size > 2000000) { req.destroy(new Error('Response exceeds safety limit')); return; }
        chunks.push(data);
      });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error('Supabase API returned HTTP ' + res.statusCode));
          return;
        }
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(new Error('Unexpected non-JSON Supabase response')); }
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Supabase API timeout')));
    req.on('error', reject);
    if (bytes) req.write(bytes);
    req.end();
  });
}

async function countObjects(bucket, secret) {
  let total = 0;
  const prefixes = [''];
  const visited = new Set();
  while (prefixes.length) {
    const prefix = prefixes.shift();
    if (visited.has(prefix)) continue;
    visited.add(prefix);
    for (let offset = 0; ; offset += pageSize) {
      if (offset > 1000000) throw new Error('Storage pagination safety limit reached');
      const list = await request('/storage/v1/object/list/' + encodeURIComponent(bucket),
        'POST', { prefix, limit: pageSize, offset }, secret);
      if (!Array.isArray(list)) throw new Error('Storage list response is not an array');
      for (const item of list) {
        if (typeof item?.name !== 'string' || !item.name) throw new Error('Storage returned invalid name');
        if (item.id == null && item.metadata == null) prefixes.push(prefix + item.name + '/');
        else total++;
      }
      if (list.length < pageSize) break;
    }
  }
  return total;
}

try {
  if (process.platform !== 'darwin') throw new Error('This probe must run on macOS');
  const secret = keychainSecret('parking-supabase-service-role');
  if (!secret) throw new Error('Missing Keychain service role value');
  const users = await request('/auth/v1/admin/users?page=1&per_page=1', 'GET', null, secret);
  if (!users || !Array.isArray(users.users)) throw new Error('Invalid Auth Admin response');
  console.log('OK: Auth Admin API read access');
  for (const bucket of buckets) {
    const count = await countObjects(bucket, secret);
    console.log('OK: Storage ' + bucket + ': ' + count + ' objects visible');
  }
  console.log('Read-only checks passed. No backup, file download or Supabase write performed.');
} catch (error) {
  console.error('CHECK FAILED: ' + error.message);
  process.exitCode = 1;
}
