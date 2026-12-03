#!/usr/bin/env node
/**
 * backup.mjs - Mac M1 PostgreSQL + Storage backup script
 *
 * Exporta PostgreSQL, Auth y buckets Storage privados usando herramientas nativas.
 * Cifra con contraseña y guarda en iCloud Drive.
 *
 * REQUISITOS:
 * - pg_dump desde PostgreSQL client tools (brew install postgresql)
 * - Node.js HTTPS para Storage API y Auth export
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import { URL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
process.chdir(root);

// Cargar .env si existe
const envFile = path.join(root, '.backup.env');
if (fs.existsSync(envFile)) {
  const allowed = new Set(['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','PGHOST','PGUSER','PGDATABASE','PGPASSWORD','SUPABASE_PASSWORD']);
  const envContent = fs.readFileSync(envFile, 'utf8');
  for (const line of envContent.split('\n')) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!match || !allowed.has(match[1]) || process.env[match[1]] !== undefined) continue;
    const value = match[2].trim();
    process.env[match[1]] = value.length >= 2 && value[0] === '"' && value.at(-1) === '"'
      ? value.slice(1, -1) : value;
  }
}

const SUFFIX_DATE = new Date().toISOString().slice(0, 10);
const ICLOUD_BACKUP_DIR = path.join(
  process.env.HOME,
  'Library/Mobile Documents/com~apple~CloudDocs/Parking-Comunidad/Backups'
);
const LOCAL_BACKUP_DIR = path.join(root, '.backups');

// Credenciales de PostgreSQL (de .backup.env o variables de entorno)
const PGHOST = process.env.PGHOST;
const PGUSER = process.env.PGUSER || 'postgres';
const PGDATABASE = process.env.PGDATABASE || 'postgres';
const PGPASSWORD = process.env.PGPASSWORD;

const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/$/, '');
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_PASSWORD = process.env.SUPABASE_PASSWORD;

// CORRECCIÓN 5: Hacer obligatorio el cifrado
const ENCRYPTION_REQUIRED = true;

// Configuration constants - CORRECCIÓN 13: defined early
const DB_DUMP_FILE = 'parking-db.sql';
const AUTH_USERS_FILE = 'auth-users.json';
const AUTH_CONFIG_FILE = 'auth-config.json';
const BUCKETS = ['parking-private', 'parking-private-reports'];
const TEMP_DIR = path.join(LOCAL_BACKUP_DIR, 'temp');

// Helpers
function log(message, level = 'info') {
  const timestamp = new Date().toISOString();
  const prefixes = { info: '✓', warn: '⚠', error: '✗' };
  console.log('[' + timestamp + '] ' + (prefixes[level] || '·') + ' ' + message);
}

function hashFile(filePath) {
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

function encryptFile(inputPath, outputPath, password) {
  const iv = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, 'parking-backup', 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = fs.readFileSync(inputPath);
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  const tag = cipher.getAuthTag();
  fs.writeFileSync(outputPath, Buffer.concat([iv, tag, encrypted]), { mode:0o600 });
  return outputPath;
}

function decryptFile(inputPath, outputPath, password) {
  const input = fs.readFileSync(inputPath);
  const iv = input.slice(0, 16);
  const tag = input.slice(16, 32);
  const encrypted = input.slice(32);
  const key = crypto.scryptSync(password, 'parking-backup', 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  fs.writeFileSync(outputPath, decrypted, { mode:0o600 });
  return outputPath;
}

// CORRECCIÓN 13: Sin hash truncado, full SHA-256
function getDirectoryStats(dir) {
  if (!fs.existsSync(dir)) return { count: 0, size: 0, sha256: '', files: [] };
  let totalSize = 0, count = 0, hashes = [];
  function walk(currentDir) {
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else {
        count++;
        const stats = fs.statSync(fullPath);
        totalSize += stats.size;
        hashes.push({ name: entry.name, relPath: path.relative(dir, fullPath), hash: hashFile(fullPath), size: stats.size });
      }
    }
  }
  walk(dir);
  return {
    count,
    size: totalSize,
    sha256: crypto.createHash('sha256').update(JSON.stringify(hashes)).digest('hex'),
    files: hashes
  };
}

function apiKeyHeaders(key) {
  // Supabase's new secret keys are API keys, not JWTs.
  if (typeof key !== 'string' || !key.trim()) throw new Error('Missing Supabase API key');
  const clean = key.trim();
  if (clean.startsWith('sb_publishable_')) throw new Error('A publishable key cannot perform administrative backups');
  if (clean.startsWith('sb_secret_')) return { apikey: clean };
  // Legacy service_role is a signed JWT; preserve the bearer token for legacy gateway compatibility.
  if (/^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(clean)) {
    return { apikey: clean, Authorization: 'Bearer ' + clean };
  }
  throw new Error('Unrecognized Supabase API key format; verify the Keychain item');
}

// CORRECCIÓN 1: HTTPS API call without curl/exposing secrets
function httpsGet(url, authKey) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 443,
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'GET',
      timeout: 30000,
      headers: {
        ...apiKeyHeaders(authKey),
        'Content-Type': 'application/json'
      }
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          // CORRECCIÓN 2: Check for error status codes and abort
          if (res.statusCode === 401 || res.statusCode === 403 || res.statusCode === 429 || res.statusCode === 500) {
            reject(new Error('HTTP ' + res.statusCode + ': ' + data));
            return;
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(JSON.parse(data));
          } else {
            reject(new Error('HTTP ' + res.statusCode + ': ' + data));
          }
        } catch (e) {
          reject(new Error('JSON parse error: ' + e.message));
        }
      });
    });

    req.on('timeout', () => req.destroy(new Error('Supabase API timeout')));
    req.on('error', reject);
    req.end();
  });
}

// CORRECCIÓN 1, 11: HTTPS POST for Storage list API
function httpsPost(url, authKey, body) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const bodyStr = JSON.stringify(body);
    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 443,
      path: parsedUrl.pathname,
      method: 'POST',
      timeout: 30000,
      headers: {
        ...apiKeyHeaders(authKey),
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr)
      }
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          // CORRECCIÓN 2: Check for error status codes and abort
          if (res.statusCode === 401 || res.statusCode === 403 || res.statusCode === 429 || res.statusCode === 500) {
            reject(new Error('HTTP ' + res.statusCode + ': ' + data));
            return;
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(JSON.parse(data));
          } else {
            reject(new Error('HTTP ' + res.statusCode + ': ' + data));
          }
        } catch (e) {
          reject(new Error('JSON parse error: ' + e.message));
        }
      });
    });

    req.on('timeout', () => req.destroy(new Error('Supabase API timeout')));
    req.on('error', reject);
    req.write(bodyStr);
    req.end();
  });
}

// CORRECCIÓN 12: Secure temp directories with proper permissions
function setupSecureTempDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  fs.chmodSync(dir, 0o700);
}

async function exportPostgreSQL() {
  if (!PGHOST || !PGUSER || !PGDATABASE || !PGPASSWORD) throw new Error('Missing PostgreSQL settings or PGPASSWORD');
  setupSecureTempDir(LOCAL_BACKUP_DIR);
  const output = path.join(LOCAL_BACKUP_DIR, DB_DUMP_FILE);
  execFileSync('pg_dump', ['--no-owner', '--no-privileges', '-h', PGHOST, '-U', PGUSER, '-d', PGDATABASE, '-f', output], {
    env: { ...process.env, PGHOST, PGUSER, PGDATABASE, PGPASSWORD },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  if (!fs.statSync(output).size) throw new Error('Empty PostgreSQL dump');
  return output;
}

async function exportAuthUsersPage(page, pageSize) {
  const data = await httpsGet(SUPABASE_URL + '/auth/v1/admin/users?page=' + page + '&per_page=' + pageSize, SUPABASE_SERVICE_ROLE_KEY);
  if (!data || !Array.isArray(data.users)) throw new Error('Unexpected Auth users response');
  return { users: data.users, hasMore: data.users.length === pageSize };
}

async function exportAuthUsers() {
  log('Exporting Auth users with pagination...');
  const authDateDir = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE, 'auth');
  fs.mkdirSync(authDateDir, { recursive: true });

  const usersFile = path.join(authDateDir, AUTH_USERS_FILE);

  try {
    // Paginación correcta según Supabase Admin API
    let allUsers = [];
    let page = 1;
    let pageSize = 100;

    while (true) {
      const result = await exportAuthUsersPage(page, pageSize);
      allUsers = [...allUsers, ...result.users];

      if (!result.hasMore || result.users.length < pageSize) {
        break;
      }
      page++;
    }

    const usersJson = JSON.stringify({ users: allUsers, count: allUsers.length, extracted_at: new Date().toISOString() }, null, 2);
    fs.writeFileSync(usersFile, usersJson);
    log('Auth users exported: ' + allUsers.length + ' users (paginated correctly)');
  } catch (error) {
    log('Auth export failed: ' + error.message, 'error');
    throw new Error('Auth export failed - aborting encrypted backup');
  }

  // Export Auth configuration/settings
  const configFile = path.join(authDateDir, AUTH_CONFIG_FILE);
  try {
    const config = await httpsGet(SUPABASE_URL + '/auth/v1/settings', SUPABASE_SERVICE_ROLE_KEY);
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2));
    log('Auth config exported');
  } catch (error) {
    log('Auth config export failed: ' + error.message, 'error');
    throw new Error('Auth config export failed - aborting encrypted backup');
  }

  return authDateDir;
}

function safeStoragePath(name) {
  if (typeof name !== 'string' || !name || name.includes('\\') || name.split('/').some(v => !v || v === '.' || v === '..')) {
    throw new Error('Unsafe Storage object path');
  }
  return name;
}
async function listStorageFiles(bucketName, prefix = '', limit = 100, offset = 0) {
  const data = await httpsPost(SUPABASE_URL + '/storage/v1/object/list/' + encodeURIComponent(bucketName),
    SUPABASE_SERVICE_ROLE_KEY, { prefix, limit, offset });
  if (!Array.isArray(data)) throw new Error('Unexpected Storage list response');
  return data;
}
async function enumerateStorageObjects(bucketName, listPage = listStorageFiles, limit = 100) {
  const objects = [], seen = new Set(), prefixes = [''], visited = new Set();
  while (prefixes.length) {
    const prefix = prefixes.shift();
    if (visited.has(prefix)) continue;
    visited.add(prefix);
    for (let offset = 0; ; offset += limit) {
      const entries = await listPage(bucketName, prefix, limit, offset);
      if (!Array.isArray(entries)) throw new Error('Unexpected Storage page format');
      for (const entry of entries) {
        const name = safeStoragePath(entry.name);
        const relative = prefix + name;
        if (entry.id == null && entry.metadata == null) {
          prefixes.push(relative + '/');
          continue;
        }
        safeStoragePath(relative);
        if (seen.has(relative)) throw new Error('Duplicate Storage object: ' + relative);
        seen.add(relative);
        objects.push({ name: relative, size: entry.metadata?.size });
      }
      if (entries.length < limit) break;
    }
  }
  return objects.sort((a,b) => a.name.localeCompare(b.name));
}
async function downloadStorageFile(bucketName, filePath, localPath) {
  const encoded = safeStoragePath(filePath).split('/').map(encodeURIComponent).join('/');
  const url = new URL(SUPABASE_URL + '/storage/v1/object/authenticated/' + encodeURIComponent(bucketName) + '/' + encoded);
  const output = localPath + '.partial';
  try {
    await new Promise((resolve, reject) => {
      const req = https.request(url, { method:'GET', timeout:30000, headers:apiKeyHeaders(SUPABASE_SERVICE_ROLE_KEY) }, res => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error('Storage download HTTP ' + res.statusCode));
          return;
        }
        pipeline(res, fs.createWriteStream(output, { mode:0o600 })).then(resolve, reject);
      });
      req.on('timeout', () => req.destroy(new Error('Storage download timeout')));
      req.on('error', reject);
      req.end();
    });
    fs.renameSync(output, localPath);
    return fs.statSync(localPath).size;
  } catch(e) { fs.rmSync(output, { force:true }); throw e; }
}
async function exportStorageBucket(bucketName) {
  const bucketDir = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE, bucketName);
  setupSecureTempDir(bucketDir);
  const inventory = await enumerateStorageObjects(bucketName), files = [];
  for (const item of inventory) {
    const destination = path.join(bucketDir, item.name);
    setupSecureTempDir(path.dirname(destination));
    const size = await downloadStorageFile(bucketName, item.name, destination);
    if (item.size != null && Number(item.size) !== size) throw new Error('Storage size mismatch: ' + item.name);
    files.push({ name:item.name, size, sha256:hashFile(destination) });
  }
  const stats = getDirectoryStats(bucketDir);
  if (stats.count !== inventory.length) throw new Error('Storage inventory mismatch');
  return { path:bucketDir, count:inventory.length, expected:inventory.length, errors:0, size:stats.size, sha256:stats.sha256, files, remoteInventory:inventory };
}

async function runBackup() {
  const rawDir = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE);
  const encryptedDir = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE + '-encrypted');
  const rawDb = path.join(LOCAL_BACKUP_DIR, DB_DUMP_FILE);
  const gzDb = rawDb + '.gz';
  // Never reuse or overwrite another run's files.
  if ([rawDir, encryptedDir, rawDb, gzDb].some(p => fs.existsSync(p))) {
    throw new Error('Backup output already exists; inspect it before starting a new run');
  }
  let complete = false;
  try {
  const startTime = Date.now();
  let results = { db: null, auth: null, buckets: [] };
  let hasCriticalError = false;

  // Validate credentials first
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }

  // CORRECCIÓN 5: ENCRYPTION REQUIRED - Abort if no password
  if (ENCRYPTION_REQUIRED && !SUPABASE_PASSWORD) {
    throw new Error('Encryption password is required');
  }

  // CORRECCIÓN 12: Secure temp directories with proper permissions
  if (!PGHOST || !PGPASSWORD) throw new Error('Missing PostgreSQL credentials');
  setupSecureTempDir(LOCAL_BACKUP_DIR);
  setupSecureTempDir(TEMP_DIR);
  fs.mkdirSync(LOCAL_BACKUP_DIR, { recursive: true });

  // 1. Export PostgreSQL con pg_dump
  try {
    const dbPath = await exportPostgreSQL();
    const dbStats = getDirectoryStats(path.dirname(dbPath));
    results.db = { path: dbPath, ...dbStats };
    log('Database: ' + dbStats.count + ' objects, ' + dbStats.size + ' bytes');
  } catch (error) {
    log('Critical: PostgreSQL export failed - ' + error.message, 'error');
    hasCriticalError = true;
  }

  // 2. Export Auth usuarios con paginación correcta
  try {
    const authPath = await exportAuthUsers();
    const authStats = getDirectoryStats(authPath);
    results.auth = { path: authPath, ...authStats };
    log('Auth: ' + authStats.count + ' files, ' + authStats.size + ' bytes');
  } catch (error) {
    log('Critical: Auth export failed - ' + error.message, 'error');
    hasCriticalError = true;
  }

  // 3. Export Storage buckets vía API HTTP nativa
  for (const bucket of BUCKETS) {
    try {
      const bucketResult = await exportStorageBucket(bucket);
      results.buckets.push(bucketResult);
    } catch (error) {
      log('Critical: Bucket ' + bucket + ' export failed - ' + error.message, 'error');
      hasCriticalError = true;
    }
  }

  // CORRECCIÓN 6: Abort if any critical component failed
  if (hasCriticalError) {
    log('Aborting: Critical component failed', 'error');
    if (fs.existsSync(TEMP_DIR)) {
      fs.rmSync(TEMP_DIR, { recursive: true, force: true });
    }
    throw new Error('Critical backup component failed');
  }

  const dbPath = path.join(LOCAL_BACKUP_DIR, DB_DUMP_FILE);
  const dbGzPath = dbPath + '.gz';
  await pipeline(fs.createReadStream(dbPath), createGzip(), fs.createWriteStream(dbGzPath, { mode:0o600 }));
  fs.rmSync(dbPath);
  const dbHash = hashFile(dbGzPath);
  const backupDateDir = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE);
  setupSecureTempDir(backupDateDir);
  const encryptedBase = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE + '-encrypted');
  setupSecureTempDir(encryptedBase);

  log('Encrypting backup files...');

  // Cifrar base de datos
  const encryptedDb = path.join(encryptedBase, DB_DUMP_FILE + '.gz.enc');
  encryptFile(dbGzPath, encryptedDb, SUPABASE_PASSWORD);
  fs.rmSync(dbGzPath);

  // Cifrar archivos de Auth
  const encryptedAuthDir = path.join(encryptedBase, 'auth');
  fs.mkdirSync(encryptedAuthDir, { recursive: true });
  for (const file of fs.readdirSync(path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE, 'auth'))) {
    const srcFile = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE, 'auth', file);
    const encFile = path.join(encryptedAuthDir, file + '.enc');
    encryptFile(srcFile, encFile, SUPABASE_PASSWORD);
  }

  for (const bucketResult of results.buckets) {
    for (const file of bucketResult.files) {
      const src = path.join(bucketResult.path, file.name);
      const dst = path.join(encryptedBase, 'storage', path.basename(bucketResult.path), file.name + '.enc');
      setupSecureTempDir(path.dirname(dst));
      encryptFile(src, dst, SUPABASE_PASSWORD);
    }
  }

  // Eliminar archivos sin cifrar del directorio temporal
  fs.rmSync(path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE), { recursive: true });

  const manifest = { created_at:new Date().toISOString(), date:SUFFIX_DATE, encrypted:true, files:[] };
  function scan(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes:true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) scan(full);
      else if (entry.isFile() && entry.name.endsWith('.enc')) {
        manifest.files.push({ path:path.relative(encryptedBase,full).split(path.sep).join('/'), sha256:hashFile(full) });
      }
    }
  }
  scan(encryptedBase);
  manifest.files.sort((a,b) => a.path.localeCompare(b.path));
  manifest.db = { path: DB_DUMP_FILE + '.gz.enc', sha256:hashFile(encryptedDb), plaintext_sha256:dbHash };
  manifest.auth = { files:2 };
  manifest.buckets = results.buckets.map(b => ({ name:path.basename(b.path), count:b.count, expected:b.expected, errors:b.errors }));
  fs.writeFileSync(path.join(encryptedBase,'manifest.json'),JSON.stringify(manifest,null,2),{mode:0o600});
  if (!validateBackupDirectory(encryptedBase,SUPABASE_PASSWORD)) throw new Error('Encrypted backup validation failed');

  const duration = Math.round((Date.now() - startTime) / 1000);
  log('Backup completed in ' + duration + 's');

  // CORRECCIÓN 12: Cleanup temp dirs, preserve last valid
  if (fs.existsSync(TEMP_DIR)) {
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
  }

  complete = true;
  return { success: true, duration, dir: encryptedBase };
  } finally {
    // A failed export must never leave plaintext database, Auth or Storage files behind.
    fs.rmSync(rawDb, { force: true });
    fs.rmSync(gzDb, { force: true });
    fs.rmSync(rawDir, { recursive: true, force: true });
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
    if (!complete) fs.rmSync(encryptedDir, { recursive: true, force: true });
  }
}

function validateBackupDirectory(directory, password) {
  const mf = path.join(directory,'manifest.json');
  if (!fs.existsSync(mf)) return false;
  const manifest = JSON.parse(fs.readFileSync(mf,'utf8'));
  if (!manifest.encrypted || !Array.isArray(manifest.files) || manifest.files.length < 3) return false;
  const expected = new Set(manifest.files.map(e => e.path));
  if (expected.size !== manifest.files.length) return false;
  const found = [];
  function scan(dir) {
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      const full=path.join(dir,entry.name);
      if(entry.isDirectory())scan(full);
      else if(entry.name.endsWith('.enc'))found.push(path.relative(directory,full).split(path.sep).join('/'));
    }
  }
  scan(directory);
  if(found.length!==expected.size || found.some(p=>!expected.has(p)))return false;
  setupSecureTempDir(LOCAL_BACKUP_DIR);
  const tmp=fs.mkdtempSync(path.join(LOCAL_BACKUP_DIR,'restore-check-'));
  try {
    for (const item of manifest.files) {
      safeStoragePath(item.path);
      if(!item.path.endsWith('.enc'))return false;
      const src=path.join(directory,item.path);
      if(hashFile(src)!==item.sha256)return false;
      const dst=path.join(tmp,item.path.slice(0,-4));
      setupSecureTempDir(path.dirname(dst));
      decryptFile(src,dst,password);
    }
    return hashFile(path.join(tmp,DB_DUMP_FILE+'.gz'))===manifest.db.plaintext_sha256;
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
}
async function validateRestore(encryptedPath,password) {
  const dir=fs.statSync(encryptedPath).isDirectory()?encryptedPath:path.dirname(encryptedPath);
  return validateBackupDirectory(dir,password);
}
function copyToIcloud() {
  const src=path.join(LOCAL_BACKUP_DIR,SUFFIX_DATE+'-encrypted');
  if(!SUPABASE_PASSWORD || !fs.existsSync(src) || !validateBackupDirectory(src,SUPABASE_PASSWORD))throw new Error('Validated encrypted backup required');
  fs.mkdirSync(ICLOUD_BACKUP_DIR,{recursive:true,mode:0o700});
  const dst=path.join(ICLOUD_BACKUP_DIR,SUFFIX_DATE),staging=dst+'.partial';
  if(fs.existsSync(dst)||fs.existsSync(staging))throw new Error('Backup destination already exists; refusing overwrite');
  try {
    fs.cpSync(src,staging,{recursive:true});
    if(!validateBackupDirectory(staging,SUPABASE_PASSWORD))throw new Error('Copied backup verification failed');
    fs.renameSync(staging,dst);
    return true;
  } catch(e){fs.rmSync(staging,{recursive:true,force:true});throw e;}
}
function cleanupOldBackups(maxVersions=5) {
  // Retention disabled until a separately verified recovery procedure exists.
  log('Automatic deletion disabled to preserve existing valid backups','warn');
}

// Main entry point
if (import.meta.url === 'file://' + process.argv[1]) {
  const action = process.argv[2];

  if (action === 'validate') {
    if (!SUPABASE_PASSWORD) {
      console.error('ERROR: SUPABASE_PASSWORD required for validation');
      process.exit(1);
    }
    const dateDir = fs.readdirSync(LOCAL_BACKUP_DIR)
      .filter(f => f.match(/^\d{4}-\d{2}-\d{2}(-encrypted)?$/))
      .sort().reverse()[0];
    if (!dateDir) {
      console.error('No encrypted backup found');
      process.exit(1);
    }
    validateRestore(path.join(LOCAL_BACKUP_DIR, dateDir), SUPABASE_PASSWORD)
      .then(v => process.exit(v ? 0 : 1));
  } else if (action === 'cleanup') {
    cleanupOldBackups();
  } else if (action === 'icloud') {
    try { copyToIcloud(); } catch(e) { console.error(e.message); process.exitCode = 1; }
  } else {
    runBackup()
      .then(result => {
        log('Final backup location: ' + result.dir);
        process.exit(0);
      })
      .catch(error => {
        console.error(error);
        process.exit(1);
      });
  }
}

export {
  runBackup,
  cleanupOldBackups,
  validateRestore,
  validateBackupDirectory,
  enumerateStorageObjects,
  safeStoragePath,
  apiKeyHeaders,
  copyToIcloud,
  encryptFile,
  decryptFile,
  hashFile,
  exportPostgreSQL,
  exportAuthUsers,
  exportStorageBucket,
  getDirectoryStats,
  downloadStorageFile,
  listStorageFiles,
  httpsGet,
  httpsPost,
  setupSecureTempDir,
  SUFFIX_DATE,
  LOCAL_BACKUP_DIR,
  BUCKETS,
  DB_DUMP_FILE
};
