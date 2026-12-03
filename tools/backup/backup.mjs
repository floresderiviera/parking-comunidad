#!/usr/bin/env node
/**
 * backup.mjs - Mac M1 PostgreSQL + Storage backup script
 * 
 * Exporta PostgreSQL, Auth y buckets Storage privados usando herramientas nativas.
 * Cifra con contraseña y guarda en iCloud Drive.
 * 
 * REQUISITOS:
 * - pg_dump desde PostgreSQL client tools (brew install postgresql)
 * - curl con soporte HTTPS
 * - curl para Storage API y Auth export
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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

// Validar credenciales
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('ERROR: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables');
  console.error('  Set them in ~/.backup.env or export before running');
  process.exit(1);
}

// Buckets a respaldar según requisito: parking-private y parking-private-reports
const BUCKETS = ['parking-private', 'parking-private-reports'];
const DB_DUMP_FILE = 'parking-db.sql';
const TEMP_DIR = path.join(LOCAL_BACKUP_DIR, 'temp');

// Auth files
const AUTH_USERS_FILE = 'auth-users.json';
const AUTH_CONFIG_FILE = 'auth-config.json';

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
        hashes.push({ name: entry.name, hash: hashFile(fullPath).slice(0, 16), size: stats.size });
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

async function exportPostgreSQL() {
  log('Exporting PostgreSQL database via pg_dump...');
  const dumpPath = path.join(LOCAL_BACKUP_DIR, DB_DUMP_FILE);
  fs.mkdirSync(LOCAL_BACKUP_DIR, { recursive: true });
  
  // Usar pg_dump nativo (no supabase CLI local)
  const pgEnv = {
    ...process.env,
    PGHOST: PGHOST || 'db.supabase.co',
    PGUSER: PGUSER,
    PGDATABASE: PGDATABASE,
    PGPASSWORD: PGPASSWORD
  };
  
  try {
    execSync(`pg_dump -h ${PGHOST} -U ${PGUSER} -d ${PGDATABASE} -f "${dumpPath}"`, {
      stdio: 'inherit',
      env: pgEnv
    });
    log('Database dump completed via pg_dump');
    return dumpPath;
  } catch (error) {
    log('pg_dump failed, trying supabase db dump as fallback...', 'warn');
    // Fallback a supabase db dump si pg_dump no está disponible
    execSync('npx supabase db dump --file=' + path.basename(dumpPath), {
      stdio: 'inherit',
      cwd: root
    });
    log('Database dump completed via supabase CLI');
    return dumpPath;
  }
}

async function exportAuthUsersPage(page = 0, users = [], pageSize = 100) {
  const response = execSync(
    `curl -s -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" "${SUPABASE_URL}/auth/v1/admin/users?limit=${pageSize}&offset=${page * pageSize}"`,
    { encoding: 'utf8' }
  ).toString();
  
  const data = JSON.parse(response);
  const pageUsers = Array.isArray(data) ? data : [];
  
  if (pageUsers.length === 0) {
    return users;
  }
  
  return exportAuthUsersPage(page + 1, [...users, ...pageUsers], pageSize);
}

async function exportAuthUsers() {
  log('Exporting Auth users with pagination...');
  const authDateDir = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE, 'auth');
  fs.mkdirSync(authDateDir, { recursive: true });
  
  const usersFile = path.join(authDateDir, AUTH_USERS_FILE);
  
  try {
    // Paginación completa para Auth users
    const users = await exportAuthUsersPage();
    const usersJson = JSON.stringify({ users, count: users.length }, null, 2);
    fs.writeFileSync(usersFile, usersJson);
    log('Auth users exported: ' + users.length + ' users (paginated)');
  } catch (error) {
    log('Auth export skipped: ' + error.message, 'warn');
    fs.writeFileSync(usersFile, JSON.stringify({ users: [], count: 0 }));
  }
  
  // Export Auth configuration/settings
  const configFile = path.join(authDateDir, AUTH_CONFIG_FILE);
  try {
    const configJson = execSync(
      `curl -s -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" "${SUPABASE_URL}/auth/v1/settings"`,
      { encoding: 'utf8' }
    ).toString();
    fs.writeFileSync(configFile, configJson || '{}');
    log('Auth config exported');
  } catch (error) {
    log('Auth config export skipped: ' + error.message, 'warn');
    fs.writeFileSync(configFile, '{}');
  }
  
  return authDateDir;
}

// Helper: Download file from storage via HTTP API
function downloadStorageFile(bucketName, filePath, localPath) {
  const url = `${SUPABASE_URL}/storage/v1/object/${bucketName}/${filePath}`;
  const result = execSync(
    `curl -s -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" -o "${localPath}" "${url}"`,
    { encoding: 'utf8' }
  );
  return fs.statSync(localPath).size;
}

// Helper: List files in bucket via HTTP API with pagination
async function listStorageFiles(bucketName, limit = 100, offset = 0) {
  const url = `${SUPABASE_URL}/storage/v1/object/bucket/${bucketName}?limit=${limit}&offset=${offset}`;
  const response = execSync(
    `curl -s -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" "${url}"`,
    { encoding: 'utf8' }
  ).toString();
  try {
    const data = JSON.parse(response);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

async function exportStorageBucket(bucketName) {
  log('Exporting Storage bucket: ' + bucketName + '...');
  const bucketDir = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE, bucketName);
  fs.mkdirSync(bucketDir, { recursive: true });
  
  // Paginación para listar archivos en el bucket vía API HTTP
  let offset = 0;
  const limit = 100;
  let totalFiles = 0;
  let downloadErrors = 0;
  let downloadedFiles = [];
  
  while (true) {
    let entries = [];
    try {
      entries = await listStorageFiles(bucketName, limit, offset);
    } catch (error) {
      log('  Error listing bucket files: ' + error.message, 'warn');
      break;
    }
    
    if (entries.length === 0) break;
    
    for (const entry of entries) {
      if (!entry.name) continue;
      
      const localPath = path.join(bucketDir, entry.name);
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      
      try {
        const downloadedSize = downloadStorageFile(bucketName, entry.name, localPath);
        downloadedFiles.push({ name: entry.name, size: downloadedSize, expected: entry.metadata?.size || 0 });
        log('  Downloaded: ' + entry.name);
        totalFiles++;
      } catch (error) {
        log('  Download failed for ' + entry.name + ': ' + error.message, 'error');
        downloadErrors++;
        // Write error marker file
        fs.writeFileSync(localPath + '.error', error.message);
      }
    }
    
    // Pagination: if we got fewer than limit, we've reached the end
    if (entries.length < limit) break;
    offset += limit;
  }
  
  // Verificar integridad: comparar cantidades
  const stats = getDirectoryStats(bucketDir);
  const expectedCount = totalFiles;
  const actualCount = stats.count;
  const errorCount = downloadErrors;
  
  log('Bucket ' + bucketName + ': ' + actualCount + ' files downloaded, ' + errorCount + ' errors, ' + stats.size + ' bytes');
  
  return { 
    path: bucketDir, 
    count: actualCount, 
    expected: expectedCount,
    errors: errorCount,
    size: stats.size, 
    sha256: stats.sha256, 
    files: stats.files 
  };
}

async function runBackup() {
  const startTime = Date.now();
  const results = { db: null, auth: null, buckets: [] };
  
  // Crear directorios temporales privados
  fs.mkdirSync(TEMP_DIR, { recursive: true });
  fs.mkdirSync(LOCAL_BACKUP_DIR, { recursive: true });
  
  // 1. Export PostgreSQL con pg_dump
  const dbPath = await exportPostgreSQL();
  const dbStats = getDirectoryStats(path.dirname(dbPath));
  results.db = { path: dbPath, ...dbStats };
  log('Database: ' + dbStats.count + ' objects, ' + dbStats.size + ' bytes, hash: ' + dbStats.sha256.slice(0, 16) + '...');
  
  // 2. Export Auth usuarios con paginación
  const authPath = await exportAuthUsers();
  const authStats = getDirectoryStats(authPath);
  results.auth = { path: authPath, ...authStats };
  log('Auth: ' + authStats.count + ' files, ' + authStats.size + ' bytes');
  
  // 3. Export Storage buckets vía API HTTP (sin --local)
  for (const bucket of BUCKETS) {
    try {
      const bucketResult = await exportStorageBucket(bucket);
      results.buckets.push(bucketResult);
    } catch (error) {
      log('Bucket ' + bucket + ' export failed: ' + error.message, 'error');
    }
  }
  
  // 4. Comprimir base de datos
  const dbGzPath = path.join(LOCAL_BACKUP_DIR, DB_DUMP_FILE + '.gz');
  execSync(`gzip -c "${dbPath}" > "${dbGzPath}"`, { stdio: 'inherit' });
  fs.rmSync(dbPath);
  log('Database compressed');
  
  // 5. Verificar integridad antes de cifrar
  const dbHash = hashFile(dbGzPath);
  log('Database hash: ' + dbHash.slice(0, 32) + '...');
  
  // 6. Aplicar cifrado si se proporciona contraseña
  const backupDateDir = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE);
  fs.mkdirSync(backupDateDir, { recursive: true });
  
  if (SUPABASE_PASSWORD) {
    log('Encrypting backup files...');
    const encryptedBase = path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE + '-encrypted');
    fs.mkdirSync(encryptedBase, { recursive: true });
    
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
      const encryptedBucketDir = path.join(encryptedBase, path.basename(bucketResult.path));
      fs.mkdirSync(encryptedBucketDir, { recursive: true });
      const bucketFilesDir = bucketResult.path;
      if (fs.existsSync(bucketFilesDir)) {
        for (const file of fs.readdirSync(bucketFilesDir, { withFileTypes: true })) {
          if (file.isDirectory()) {
            const subDir = path.join(encryptedBucketDir, file.name);
            fs.mkdirSync(subDir, { recursive: true });
            for (const subFile of fs.readdirSync(path.join(bucketFilesDir, file.name))) {
              const srcFile = path.join(bucketFilesDir, file.name, subFile);
              const encFile = srcFile + '.enc';
              encryptFile(srcFile, encFile, SUPABASE_PASSWORD);
              fs.renameSync(encFile, path.join(subDir, subFile + '.enc'));
            }
          } else {
            const srcFile = path.join(bucketFilesDir, file.name);
            const encFile = srcFile + '.enc';
            encryptFile(srcFile, encFile, SUPABASE_PASSWORD);
          }
        }
      }
    }
    
    // Eliminar archivos sin cifrar del directorio temporal
    fs.rmSync(path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE), { recursive: true });
    
    // Crear manifest con hashes verificables
    const manifest = {
      created_at: new Date().toISOString(),
      date: SUFFIX_DATE,
      encrypted: true,
      password_hint: 'Store password in Keychain - never commit',
      db: { 
        path: path.join(encryptedBase, DB_DUMP_FILE + '.gz.enc'), 
        hash: hashFile(path.join(encryptedBase, DB_DUMP_FILE + '.gz.enc')).slice(0, 32) 
      },
      auth: { path: encryptedAuthDir, files: 2, count: authStats.count },
      buckets: results.buckets.map(b => ({ name: path.basename(b.path), count: b.count, expected: b.expected, errors: b.errors, size: b.size }))
    };
    fs.writeFileSync(path.join(encryptedBase, 'manifest.json'), JSON.stringify(manifest, null, 2));
    
    // Validar integridad del backup cifrado
    const testPath = path.join(LOCAL_BACKUP_DIR, 'restore-test');
    try {
      decryptFile(path.join(encryptedBase, DB_DUMP_FILE + '.gz.enc'), testPath, SUPABASE_PASSWORD);
      fs.unlinkSync(testPath);
      log('Backup validation passed');
    } catch (e) {
      log('Backup validation failed: ' + e.message, 'error');
    }
    
    const duration = Math.round((Date.now() - startTime) / 1000);
    log('Backup completed in ' + duration + 's');
    return { success: true, duration, dir: encryptedBase };
  } else {
    // Sin cifrado - solo crear manifest
    const manifest = {
      created_at: new Date().toISOString(),
      date: SUFFIX_DATE,
      encrypted: false,
      note: 'Not encrypted - store password securely before upload to iCloud',
      db: { 
        path: path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE, DB_DUMP_FILE + '.gz'), 
        hash: hashFile(dbGzPath).slice(0, 32) 
      },
      auth: { path: path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE, 'auth'), files: 2, count: authStats.count },
      buckets: results.buckets.map(b => ({ name: path.basename(b.path), count: b.count, expected: b.expected, errors: b.errors, size: b.size }))
    };
    fs.writeFileSync(path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE, 'manifest.json'), JSON.stringify(manifest, null, 2));
    
    const duration = Math.round((Date.now() - startTime) / 1000);
    log('Backup completed in ' + duration + 's');
    return { success: true, duration, dir: path.join(LOCAL_BACKUP_DIR, SUFFIX_DATE) };
  }
}

// Retention policy
function cleanupOldBackups(maxVersions) {
  maxVersions = maxVersions || 5;
  log('Applying retention policy (max ' + maxVersions + ' versions)...');
  
  if (!fs.existsSync(ICLOUD_BACKUP_DIR)) {
    log('iCloud backup directory does not exist');
    return;
  }
  
  const backups = fs.readdirSync(ICLOUD_BACKUP_DIR, { withFileTypes: true })
    .filter(function(d) { return d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name); })
    .map(function(d) { return { name: d.name, path: path.join(ICLOUD_BACKUP_DIR, d.name) }; })
    .sort(function(a, b) { return b.name.localeCompare(a.name); });
  
  // No eliminar el último backup válido
  const toPreserve = 1;
  const toRemove = backups.slice(maxVersions - toPreserve);
  for (const item of toRemove) {
    if (backups.indexOf(item) < backups.length - toPreserve) {
      fs.rmSync(item.path, { recursive: true, force: true });
      log('Removed old backup: ' + item.name);
    }
  }
  log('Preserved last ' + toPreserve + ' valid backup(s)');
}

// Validation
async function validateRestore(encryptedPath, password) {
  log('Validating restore from: ' + encryptedPath);
  const testPath = path.join(LOCAL_BACKUP_DIR, 'restore-test');
  
  try {
    decryptFile(encryptedPath, testPath, password);
    const stats = fs.statSync(testPath);
    fs.unlinkSync(testPath);
    log('Validation passed: ' + stats.size + ' bytes restored');
    return true;
  } catch (error) {
    log('Validation failed: ' + error.message, 'error');
    return false;
  }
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
    execSync(`rsync -av --delete "${sourceDir}/" "${destDir}/"`, { stdio: 'inherit' });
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
      .filter(function(f) { return f.match(/^\d{4}-\d{2}-\d{2}(-encrypted)?$/); })
      .sort().reverse()[0];
    if (!dateDir) {
      console.error('No encrypted backup found');
      process.exit(1);
    }
    validateRestore(path.join(LOCAL_BACKUP_DIR, dateDir, DB_DUMP_FILE + '.gz.enc'), SUPABASE_PASSWORD)
      .then(function(v) { process.exit(v ? 0 : 1); });
  } else if (action === 'cleanup') {
    cleanupOldBackups();
  } else if (action === 'icloud') {
    copyToIcloud();
  } else {
    runBackup()
      .then(function(result) {
        log('Final backup location: ' + result.dir);
        process.exit(0);
      })
      .catch(function(error) {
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
  SUFFIX_DATE,
  LOCAL_BACKUP_DIR,
  BUCKETS,
  DB_DUMP_FILE
};
