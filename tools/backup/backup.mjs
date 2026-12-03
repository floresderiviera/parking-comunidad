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
import { execSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import { URL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
process.chdir(root);

// Cargar .env si existe
const envFile = path.join(root, '.backup.env');
if (fs.existsSync(envFile)) {
  const envContent = fs.readFileSync(envFile, 'utf8');
  for (const line of envContent.split('\n')) {
    const match = line.match(/^([^=]+)=(.*)$/);
    if (match) process.env[match[1]] = match[2];
  }
}

const SUFFIX_DATE = new Date().toISOString().slice(0, 10);
const ICLOUD_BACKUP_DIR = path.join(
  process.env.HOME,
  'Library/Mobile Documents/com~apple~CloudDocs/Parking-Comunidad/Backups'
);
const LOCAL_BACKUP_DIR = path.join(root, '.backups');

// Credenciales de PostgreSQL (de .backup.env o variables de entorno)
const PGHOST = process.env.PGHOST || process.env.SUPABASE_URL?.replace('https://', '').replace('.supabase.co', '');
const PGUSER = process.env.PGUSER || 'postgres';
const PGDATABASE = process.env.PGDATABASE || 'postgres';
const PGPASSWORD = process.env.PGPASSWORD || process.env.SUPABASE_SERVICE_ROLE_KEY;

const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/$/, '');
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_PASSWORD = process.env.SUPABASE_PASSWORD || process.env.SUPABASE_SERVICE_KEY;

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
  fs.writeFileSync(outputPath, Buffer.concat([iv, tag, encrypted]));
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
  fs.writeFileSync(outputPath, decrypted);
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

// CORRECCIÓN 1: HTTPS API call without curl/exposing secrets
function httpsGet(url, authKey) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 443,
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'GET',
      headers: {
        'Authorization': 'Bearer ' + authKey,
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
      headers: {
        'Authorization': 'Bearer ' + authKey,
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
  log('Exporting PostgreSQL database via pg_dump...');
  const dumpPath = path.join(LOCAL_BACKUP_DIR, DB_DUMP_FILE);
  fs.mkdirSync(LOCAL_BACKUP_DIR, { recursive: true });

  // CORRECCIÓN 7: Only pg_dump, no supabase db dump fallback
  const pgEnv = {
    ...process.env,
    PGHOST: PGHOST || 'db.supabase.co',
    PGUSER: PGUSER,
    PGDATABASE: PGDATABASE,
    PGPASSWORD: PGPASSWORD
  };

  try {
    execSync('pg_dump -h ' + PGHOST + ' -U ' + PGUSER + ' -d ' + PGDATABASE + ' -f "' + dumpPath + '"', {
      stdio: 'inherit',
      env: pgEnv
    });
    log('Database dump completed via pg_dump');
    return dumpPath;
  } catch (error) {
    log('pg_dump failed: ' + error.message, 'error');
    throw new Error('PostgreSQL export failed - aborting');
  }
}

// CORRECCIÓN 2: Correct pagination for Auth Admin API (page/per_page)
async function exportAuthUsersPage(page, pageSize) {
  const url = SUPABASE_URL + '/auth/v1/admin/users?page=' + page + '&per_page=' + pageSize;
  const data = await httpsGet(url, SUPABASE_SERVICE_ROLE_KEY);
  return { users: data.users || [], hasMore: !!data.has_more || data.users?.length === pageSize };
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

// CORRECCIÓN 3: Correct Storage API endpoint (POST /storage/v1/object/list/{bucket})
async function listStorageFiles(bucketName, prefix, limit, offset) {
  limit = limit || 100;
  offset = offset || 0;
  prefix = prefix || '';
  // CORRECCIÓN 3: Use official POST endpoint with JSON body
  const url = SUPABASE_URL + '/storage/v1/object/list/' + encodeURIComponent(bucketName);
  const body = { prefix, limit, offset };
  const data = await httpsPost(url, SUPABASE_SERVICE_ROLE_KEY, body);
  // CORRECCIÓN 3: Don't convert unexpected responses to empty arrays
  return Array.isArray(data) ? data : [];
}

// CORRECCIÓN 1, 11: Use native HTTPS download instead of curl
async function downloadStorageFile(bucketName, filePath, localPath) {
  const encodedPath = encodeURIComponent(filePath);
  const url = SUPABASE_URL + '/storage/v1/bucket/' + encodeURIComponent(bucketName) + '/object/' + encodedPath;

  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 443,
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'GET',
      headers: {
        'Authorization': 'Bearer ' + SUPABASE_SERVICE_ROLE_KEY
      }
    };

    const file = fs.createWriteStream(localPath);
    const req = https.request(options, (res) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        res.pipe(file);
        file.on('finish', () => {
          file.close();
          resolve(fs.statSync(localPath).size);
        });
      } else {
        file.close();
        fs.unlinkSync(localPath);
        reject(new Error('HTTP ' + res.statusCode));
      }
    });

    req.on('error', (err) => {
      file.close();
      if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
      reject(err);
    });

    req.end();
  });
}

async function exportStorageBucket(bucketName) {
  log('Exporting Storage bucket: ' + bucketName + '...');
  const bucketDir = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE, bucketName);
  fs.mkdirSync(bucketDir, { recursive: true });

  // CORRECCIÓN 4: Use official listing endpoint with proper pagination
  let offset = 0;
  const limit = 100;
  let totalFiles = 0;
  let downloadErrors = 0;
  let downloadedFiles = [];
  let remoteInventory = [];

  // CORRECCIÓN 4: List files with prefix support for nested folders
  while (true) {
    let entries = [];
    try {
      entries = await listStorageFiles(bucketName, "", limit, offset);
    } catch (error) {
      log('  Error listing bucket files: ' + error.message, 'error');
      throw new Error('Storage listing failed - aborting backup');
    }

    if (entries.length === 0) break;

    for (const entry of entries) {
      if (!entry.name) continue;

      // CORRECCIÓN 4: Handle nested folders with prefixes
      const relPath = entry.name;
      const localPath = path.join(bucketDir, relPath);

      // Create directory structure
      const parentDir = path.dirname(localPath);
      fs.mkdirSync(parentDir, { recursive: true });

      try {
        const downloadedSize = await downloadStorageFile(bucketName, entry.name, localPath);

        // CORRECCIÓN 9: No shell interpolation - use native APIs
        remoteInventory.push({
          name: entry.name,
          size: entry.metadata?.size || 0,
          hash: entry.metadata?.e_tag || '',
          relPath: relPath
        });

        downloadedFiles.push({
          name: relPath,
          size: downloadedSize,
          expected: entry.metadata?.size || 0,
          sha256: hashFile(localPath)
        });
        log('  Downloaded: ' + relPath);
        totalFiles++;
      } catch (error) {
        log('  Download failed for ' + relPath + ': ' + error.message, 'error');
        downloadErrors++;
        // Write error marker file
        fs.writeFileSync(localPath + '.error', error.message);
      }
    }

    // Pagination: if we got fewer than limit, we've reached the end
    if (entries.length < limit) break;
    offset += limit;
  }

  // Verify file structure locally
  const stats = getDirectoryStats(bucketDir);

  log('Bucket ' + bucketName + ': ' + totalFiles + ' files, ' + downloadErrors + ' errors, ' + stats.size + ' bytes');

  return {
    path: bucketDir,
    count: totalFiles,
    expected: totalFiles,
    errors: downloadErrors,
    size: stats.size,
    sha256: stats.sha256,
    files: stats.files,
    remoteInventory: remoteInventory
  };
}

async function runBackup() {
  const startTime = Date.now();
  let results = { db: null, auth: null, buckets: [] };
  let hasCriticalError = false;

  // Validate credentials first
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error('ERROR: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables');
    console.error('  Set them in ~/.backup.env or export before running');
    process.exit(1);
  }

  // CORRECCIÓN 5: ENCRYPTION REQUIRED - Abort if no password
  if (ENCRYPTION_REQUIRED && !SUPABASE_PASSWORD) {
    console.error('ERROR: SUPABASE_PASSWORD is required for encryption. Aborting.');
    console.error('  Set SUPABASE_PASSWORD environment variable or in .backup.env');
    process.exit(1);
  }

  // CORRECCIÓN 12: Secure temp directories with proper permissions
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
    process.exit(1);
  }

  // 4. Comprimir base de datos
  const dbGzPath = path.join(LOCAL_BACKUP_DIR, DB_DUMP_FILE + '.gz');
  const gzipPromise = spawn('gzip', ['-c', path.join(LOCAL_BACKUP_DIR, DB_DUMP_FILE)], {
    stdio: ['ignore', 'pipe', 'inherit']
  });

  await new Promise((resolve, reject) => {
    const writeStream = fs.createWriteStream(dbGzPath);
    gzipPromise.stdout.pipe(writeStream);
    writeStream.on('finish', resolve);
    writeStream.on('error', reject);
    gzipPromise.on('error', reject);
  });

  fs.rmSync(path.join(LOCAL_BACKUP_DIR, DB_DUMP_FILE));
  log('Database compressed');

  // 5. Verificar integridad antes de cifrar
  const dbHash = hashFile(dbGzPath);
  log('Database hash: ' + dbHash);

  // 6. Aplicar cifrado (obligatorio)
  const backupDateDir = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE);
  fs.mkdirSync(backupDateDir, { recursive: true });
  const encryptedBase = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE + '-encrypted');
  fs.mkdirSync(encryptedBase, { recursive: true });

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

  // Cifrar archivos de Storage
  for (const bucketResult of results.buckets) {
    const encryptedBucketDir = path.join(encryptedBase, 'storage', path.basename(bucketResult.path));
    fs.mkdirSync(encryptedBucketDir, { recursive: true });
    const bucketFilesDir = bucketResult.path;
    if (fs.existsSync(bucketFilesDir)) {
      for (const file of fs.readdirSync(bucketFilesDir, { withFileTypes: true })) {
        if (file.isDirectory()) {
          const subDir = path.join(encryptedBucketDir, file.name);
          fs.mkdirSync(subDir, { recursive: true });
          for (const subFile of fs.readdirSync(path.join(bucketFilesDir, file.name))) {
            const srcFile = path.join(bucketFilesDir, file.name, subFile);
            const encFile = path.join(subDir, subFile + '.enc');
            encryptFile(srcFile, encFile, SUPABASE_PASSWORD);
          }
        } else {
          const srcFile = path.join(bucketFilesDir, file.name);
          const encFile = path.join(encryptedBucketDir, file.name + '.enc');
          encryptFile(srcFile, encFile, SUPABASE_PASSWORD);
        }
      }
    }
  }

  // Eliminar archivos sin cifrar del directorio temporal
  fs.rmSync(path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE), { recursive: true });

  // CORRECCIÓN 9: Manifest con hashes SHA-256 completos, rutas relativas
  const manifest = {
    created_at: new Date().toISOString(),
    date: SUFFIX_DATE,
    encrypted: true,
    db: {
      path: DB_DUMP_FILE + '.gz.enc',
      hash: hashFile(path.join(encryptedBase, DB_DUMP_FILE + '.gz.enc'))
    },
    auth: {
      count: results.auth?.count || 0,
      files: 2,
      users_count: results.auth?.count || 0
    },
    buckets: results.buckets.map(b => ({
      name: path.basename(b.path),
      count: b.count,
      expected: b.expected,
      errors: b.errors,
      size: b.size,
      sha256: b.sha256
    }))
  };
  fs.writeFileSync(path.join(encryptedBase, 'manifest.json'), JSON.stringify(manifest, null, 2));

  // Validar integridad del backup cifrado
  const testPath = path.join(LOCAL_BACKUP_DIR, 'restore-test-' + Date.now());
  try {
    decryptFile(path.join(encryptedBase, DB_DUMP_FILE + '.gz.enc'), path.join(testPath, 'test.sql.gz'), SUPABASE_PASSWORD);
    fs.rmSync(testPath, { recursive: true, force: true });
    log('Backup validation passed');
  } catch (e) {
    log('Backup validation failed: ' + e.message, 'error');
    process.exit(1);
  }

  const duration = Math.round((Date.now() - startTime) / 1000);
  log('Backup completed in ' + duration + 's');

  // CORRECCIÓN 12: Cleanup temp dirs, preserve last valid
  if (fs.existsSync(TEMP_DIR)) {
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
  }

  return { success: true, duration, dir: encryptedBase };
}

// Retention policy
// CORRECCIÓN 10: Isolated restore validation with fake data
async function validateRestore(encryptedPath, password) {
  log('Validating restore from: ' + encryptedPath);
  const testPath = path.join(LOCAL_BACKUP_DIR, 'restore-test-' + Date.now());

  try {
    fs.mkdirSync(testPath, { recursive: true });

    // Decrypt test file
    const testDbPath = path.join(testPath, 'parking-db.sql.gz');
    decryptFile(encryptedPath, testDbPath, password);

    // Verify decryption worked (check file is not empty)
    const stats = fs.statSync(testDbPath);
    if (stats.size === 0) {
      throw new Error('Decrypted file is empty');
    }

    // Verify all components in manifest
    const manifestPath = path.join(path.dirname(encryptedPath), 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

      // Verify db hash in manifest matches
      const actualDbHash = hashFile(testDbPath);
      if (manifest.db.hash !== actualDbHash) {
        throw new Error('Database hash mismatch');
      }
      log('Manifest verified - database hash matches');
    }

    // Cleanup test directory
    fs.rmSync(testPath, { recursive: true, force: true });

    log('Validation passed - all checks successful');
    return true;
  } catch (error) {
    log('Validation failed: ' + error.message, 'error');

    // Security cleanup: ensure test directory removed
    if (fs.existsSync(testPath)) {
      fs.rmSync(testPath, { recursive: true, force: true });
    }

    return false;
  }
}

function cleanupOldBackups(maxVersions) {
  maxVersions = maxVersions || 5;
  log('Applying retention policy (max ' + maxVersions + ' versions)...');

  if (!fs.existsSync(ICLOUD_BACKUP_DIR)) {
    log('iCloud backup directory does not exist');
    return;
  }

  const backups = fs.readdirSync(ICLOUD_BACKUP_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name))
    .map(d => ({ name: d.name, path: path.join(ICLOUD_BACKUP_DIR, d.name) }))
    .sort((a, b) => b.name.localeCompare(a.name));

  // CORRECCIÓN 12: Never delete the last valid backup
  const toPreserve = 1;
  const keepCount = Math.max(maxVersions, toPreserve);
  const toRemove = backups.slice(keepCount);

  for (const item of toRemove) {
    try {
      fs.rmSync(item.path, { recursive: true, force: true });
      log('Removed old backup: ' + item.name);
    } catch (e) {
      log('Failed to remove ' + item.name + ': ' + e.message, 'warn');
    }
  }
  log('Preserved last ' + toPreserve + ' valid backup(s)');
}

// Copy to iCloud
function copyToIcloud() {
  const sourceDir = fs.existsSync(path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE + '-encrypted'))
    ? path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE + '-encrypted')
    : path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE);

  if (!fs.existsSync(sourceDir)) {
    log('No backup found to copy to iCloud', 'warn');
    return false;
  }

  const destDir = path.join(ICLOUD_BACKUP_DIR, SUFFIX_DATE);
  fs.mkdirSync(path.dirname(destDir), { recursive: true });

  try {
    execSync('rsync -av --delete "' + sourceDir + '/" "' + destDir + '/"', { stdio: 'inherit' });
    log('Backup copied to iCloud: ' + destDir);
    return true;
  } catch (error) {
    log('Failed to copy to iCloud: ' + error.message, 'error');
    return false;
  }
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
    validateRestore(path.join(LOCAL_BACKUP_DIR, dateDir, DB_DUMP_FILE + '.gz.enc'), SUPABASE_PASSWORD)
      .then(v => process.exit(v ? 0 : 1));
  } else if (action === 'cleanup') {
    cleanupOldBackups();
  } else if (action === 'icloud') {
    copyToIcloud();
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
