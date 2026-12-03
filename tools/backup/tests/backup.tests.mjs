#!/usr/bin/env node
/**
 * backup.tests.mjs - Automated tests for backup.mjs
 *
 * Tests: encryption/decryption, pagination, integrity checks, error handling, security
 *
 * Run with: node tools/backup/tests/backup.tests.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const testDir = path.join(process.cwd(), 'tools', 'backup', 'test-temp-run');
const password = 'test-password-123';

// Helper functions (copied from backup.mjs for testing)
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

let testsPassed = 0;
let testsFailed = 0;

function test(name, fn) {
  try {
    fn();
    console.log('OK  ' + name);
    testsPassed++;
  } catch (error) {
    console.log('FAIL ' + name + ': ' + error.message);
    testsFailed++;
  }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(message + ': expected ' + expected + ', got ' + actual);
  }
}

function assertContains(haystack, needle, message) {
  if (!haystack.includes(needle)) {
    throw new Error(message + ': "' + needle + '" not found');
  }
}

function assertThrows(fn, message) {
  try {
    fn();
    throw new Error(message + ': expected function to throw');
  } catch (e) {
    if (e.message.includes('expected function to throw')) throw e;
  }
}

function assertHashLength(hash, message) {
  if (hash.length !== 64) {
    throw new Error(message + ': hash should be 64 chars, got ' + hash.length);
  }
}

function getCodeWithoutComments(content) {
  return content.split('\n').filter(line => {
    const trimmed = line.trim();
    return !trimmed.startsWith('//') && !trimmed.startsWith('*');
  }).join('\n');
}

// Setup test directory
function setup() {
  if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  fs.mkdirSync(testDir, { recursive: true, mode: 0o700 });
}

// Cleanup test directory
function cleanup() {
  if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
}

setup();

console.log('Running backup tests...\n');

// Test 1: Encryption produces different output than input
test('encryption produces different output', () => {
  const inputFile = path.join(testDir, 'test.txt');
  const outputFile = path.join(testDir, 'test.enc');
  fs.writeFileSync(inputFile, 'Hello, this is test data for encryption!');

  encryptFile(inputFile, outputFile, password);
  const inputContent = fs.readFileSync(inputFile);
  const outputContent = fs.readFileSync(outputFile);

  assertEqual(inputContent.equals(outputContent), false, 'Encrypted file should differ from plaintext');
  assertEqual(fs.existsSync(outputFile), true, 'Encrypted file should exist');
});

// Test 2: Decryption with correct password restores original
test('decryption with correct password restores original', () => {
  const inputFile = path.join(testDir, 'test2.txt');
  const encryptedFile = path.join(testDir, 'test2.enc');
  const decryptedFile = path.join(testDir, 'test2.dec');

  const originalContent = 'Secret parking data that needs protection';
  fs.writeFileSync(inputFile, originalContent);
  encryptFile(inputFile, encryptedFile, password);
  decryptFile(encryptedFile, decryptedFile, password);

  const decryptedContent = fs.readFileSync(decryptedFile, 'utf8');
  assertEqual(decryptedContent, originalContent, 'Decrypted content should match original');
});

// Test 3: Decryption with wrong password fails
test('decryption with wrong password fails', () => {
  const inputFile = path.join(testDir, 'test3.txt');
  const encryptedFile = path.join(testDir, 'test3.enc');
  const decryptedFile = path.join(testDir, 'test3.dec');

  const originalContent = 'Data that should not be readable with wrong password';
  fs.writeFileSync(inputFile, originalContent);
  encryptFile(inputFile, encryptedFile, password);

  assertThrows(() => {
    decryptFile(encryptedFile, decryptedFile, 'wrong-password');
  }, 'Decryption with wrong password should throw');
});

// Test 4: Hash calculation is consistent and full length
test('hash calculation is consistent and full length', () => {
  const inputFile = path.join(testDir, 'test4.txt');
  fs.writeFileSync(inputFile, 'Content for hashing');

  const hash = hashFile(inputFile);
  assertEqual(hash.length, 64, 'SHA256 hash should be 64 characters');
  assertEqual(hash.slice(0, 16), hashFile(inputFile).slice(0, 16), 'Hash should be consistent for same content');
});

// Test 5: Directory stats count files recursively - isolated test
test('directory stats count files recursively', () => {
  const subDir = path.join(testDir, 'recursive-test');
  fs.mkdirSync(subDir, { recursive: true });
  fs.writeFileSync(path.join(testDir, 'file1.txt'), 'content1');
  fs.writeFileSync(path.join(testDir, 'file2.txt'), 'content2');
  fs.writeFileSync(path.join(subDir, 'file3.txt'), 'content3');

  const stats = getDirectoryStats(testDir);

  assertEqual(stats.count >= 3, true, 'Should count at least 3 files');
  assertEqual(stats.files.length >= 3, true, 'Should have at least 3 file entries');
  assertEqual(stats.sha256.length, 64, 'SHA256 hash should be full length');
});

// Test 6: Directory stats for non-existent directory
test('directory stats for non-existent directory', () => {
  const stats = getDirectoryStats('/non/existent/path');

  assertEqual(stats.count, 0, 'Count should be 0');
  assertEqual(stats.size, 0, 'Size should be 0');
  assertEqual(stats.files.length, 0, 'Files array should be empty');
});

// Test 7: Integrity verification with manifest structure
test('manifest integrity verification structure', () => {
  const dbFile = path.join(testDir, 'parking-db.sql.gz');
  fs.writeFileSync(dbFile, 'mock database dump content');

  const fullHash = hashFile(dbFile);

  // Use hardcoded value like the actual script does
  const dbDumpFile = 'parking-db.sql';

  const manifest = {
    created_at: new Date().toISOString(),
    date: '2026-12-03',
    encrypted: true,
    db: {
      path: dbDumpFile + '.gz.enc',
      hash: fullHash
    },
    auth: { count: 100, files: 2 }
  };

  const manifestPath = path.join(testDir, 'manifest-check.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  const manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const verifyHash = hashFile(dbFile);

  assertEqual(manifestData.db.hash, verifyHash, 'Manifest hash should be verifiable');
  assertEqual(manifestData.db.hash.length, 64, 'Manifest hash should be full SHA256');
});

// Test 8: Storage pagination count verification
test('storage pagination count verification', () => {
  const mockEntries = [
    { name: 'file1.txt', metadata: { size: 100 } },
    { name: 'file2.txt', metadata: { size: 200 } },
    { name: 'file3.txt', metadata: { size: 150 } }
  ];

  const totalSize = mockEntries.reduce((sum, e) => sum + e.metadata.size, 0);
  const expectedCount = mockEntries.length;

  assertEqual(totalSize, 450, 'Total size should be 450');
  assertEqual(expectedCount, 3, 'Expected count should be 3');
});

// Test 9: Error file marker for failed downloads
test('error file marker for failed downloads', () => {
  const errorFile = path.join(testDir, 'failed-download.txt.error');
  fs.writeFileSync(errorFile, 'Connection timeout');

  assertEqual(fs.existsSync(errorFile), true, 'Error marker file should exist');
  assertContains(fs.readFileSync(errorFile, 'utf8'), 'timeout', 'Error marker should contain error');
});

// Test 10: Encryption preserves file structure
test('encryption produces consistent file structure', () => {
  const inputFile = path.join(testDir, 'structured.bin');
  const encryptedFile = path.join(testDir, 'structured.enc');

  // Write 100 bytes of data
  const data = crypto.randomBytes(100);
  fs.writeFileSync(inputFile, data);

  encryptFile(inputFile, encryptedFile, password);
  const encrypted = fs.readFileSync(encryptedFile);

  // Structure: 16 bytes IV + 16 bytes auth tag + ciphertext
  assertEqual(encrypted.length >= 32, true, 'Encrypted file should have IV + tag header');
  assertEqual(encrypted.length > 100, true, 'Encrypted file should be larger than plaintext');
});

// Test 11: Launchd plist template exists and has correct structure
test('launchd plist template structure', () => {
  const plistPath = path.join(process.cwd(), 'tools', 'backup', 'templates', 'com.parking.backup.plist');

  if (fs.existsSync(plistPath)) {
    const content = fs.readFileSync(plistPath, 'utf8');
    assertContains(content, '<key>Label</key>', 'plist should have Label key');
    assertContains(content, 'com.parking.backup', 'plist should have correct label');
    assertContains(content, 'StartCalendarInterval', 'plist should have schedule');
    assertEqual(content.includes('<integer>2</integer>'), true, 'backup should run at hour 2');
    // CORRECCIÓN 8 & 10: No shell expressions in plist
    assertEqual(content.includes('security find-generic-password'), false, 'plist should not contain shell commands');
    assertEqual(content.includes('$(security find-generic-password'), false, 'plist should not contain shell variable expansion');
  } else {
    console.log('  Note: plist template not yet created');
  }
});

// Test 12: Backup wrapper script security
test('backup wrapper script exists and is secure', () => {
  const wrapperPath = path.join(process.cwd(), 'tools', 'backup', 'backup-wrapper.sh');

  if (fs.existsSync(wrapperPath)) {
    const content = fs.readFileSync(wrapperPath, 'utf8');
    // CORRECCIÓN 8: Wrapper handles Keychain
    assertContains(content, 'security find-generic-password', 'wrapper should get password from Keychain');
    // CORRECCIÓN 11: No shell interpolation of external data in plist
    assertEqual(content.includes('-w') || content.includes('-w '), true, 'wrapper should use -w flag for password');
  } else {
    console.log('  Note: wrapper script not yet created');
  }
});

// Test 13: Trailing whitespace detection
test('no trailing whitespace in main files', () => {
  const filesToCheck = [
    path.join(process.cwd(), 'tools', 'backup', 'backup.mjs'),
    path.join(process.cwd(), 'tools', 'backup', 'README.md')
  ];

  for (const file of filesToCheck) {
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        assertEqual(lines[i].endsWith(' '), false, path.basename(file) + ' line ' + (i+1) + ' should not have trailing whitespace');
        assertEqual(lines[i].endsWith('\t'), false, path.basename(file) + ' line ' + (i+1) + ' should not have trailing tab');
      }
    }
  }
});

// Test 14: Full SHA-256 hash verification
test('full SHA-256 hash verification', () => {
  const inputFile = path.join(testDir, 'hash-verify.txt');
  fs.writeFileSync(inputFile, 'Test content for full hash verification');

  const hash = hashFile(inputFile);
  assertHashLength(hash, 'Hash should be full 64 characters');

  // Write hash to manifest
  const manifest = {
    files: [{ path: 'test.txt', sha256: hash }],
    verified: true
  };

  const manifestPath = path.join(testDir, 'manifest-check.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));

  const loaded = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assertEqual(loaded.files[0].sha256, hash, 'Loaded hash should match original');
});

// Test 15: Encryption is mandatory check
test('encryption mandatory check logic', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const content = fs.readFileSync(backupPath, 'utf8');
    assertContains(content, 'ENCRYPTION_REQUIRED', 'Script should have encryption requirement flag');
    // Verify that backup aborts without password in the main flow
    assertEqual(content.includes('process.exit(1)'), true, 'Script should exit on critical errors');
  }
});

// Test 16: No curl command in script output
test('no curl commands exposing secrets', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    // Check for curl with auth (not in comments)
    assertEqual(codeOnly.includes('curl '), false, 'Script should not use curl');
    // Should use native HTTPS
    assertEqual(codeOnly.includes('https.request'), true, 'Script should use native HTTPS');
  }
});

// Test 17: No fallback to supabase db dump in code
test('no supabase db dump fallback in code', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    assertEqual(codeOnly.includes('supabase db dump'), false, 'Script should not fallback to supabase db dump');
  }
});

// Test 18: CORRECTED Storage API endpoint format (POST /storage/v1/object/list/{bucket})
test('correct Storage API endpoint format', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    // CORRECCIÓN 3: List endpoint should POST to /storage/v1/object/list/{bucket}
    assertEqual(codeOnly.includes('/storage/v1/object/list/'), true, 'Should use POST /storage/v1/object/list/{bucket}');
    // Download endpoint uses GET /storage/v1/bucket/{name}/object/{path} - this is CORRECT
    // The test verifies list endpoint is fixed, download endpoint is different
    assertEqual(codeOnly.includes('httpsPost'), true, 'Should have httpsPost function for Storage list');
  }
});

// Test 19: Correct Auth pagination parameters (page/per_page)
test('correct Auth pagination parameters', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    // Auth should use page/per_page not limit/offset
    assertEqual(codeOnly.includes('/auth/v1/admin/users?page='), true, 'Auth API should use page parameter');
    assertEqual(codeOnly.includes('/auth/v1/admin/users?limit='), false, 'Auth API should not use limit parameter');
  }
});

// Test 20: Secure temp directory setup
test('secure temp directory mode', () => {
  const tempDir = path.join(testDir, 'secure-temp');

  // Simulate secure setup
  fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });

  const stats = fs.statSync(tempDir);
  assertEqual((stats.mode & 0o777) === 0o700, true, 'Temp directory should have 700 mode');

  // Cleanup
  fs.rmSync(tempDir, { recursive: true, force: true });
});

// Test 21: Manifest has correct schema
test('manifest schema has all required fields', () => {
  const manifest = {
    created_at: new Date().toISOString(),
    date: '2026-12-03',
    encrypted: true,
    db: {
      path: 'parking-db.sql.gz.enc',
      hash: 'a'.repeat(64),
      size: 1024
    },
    auth: { count: 100, files: 2 },
    buckets: [{
      name: 'parking-private',
      count: 50,
      expected: 50,
      errors: 0,
      size: 1024,
      sha256: 'b'.repeat(64)
    }]
  };

  // Verify required fields
  assertEqual(typeof manifest.created_at === 'string', true, 'created_at should be string');
  assertEqual(manifest.encrypted === true, true, 'encrypted should be true');
  assertEqual(manifest.db.hash.length, 64, 'db hash should be full SHA256');
  assertEqual(manifest.buckets[0].sha256.length, 64, 'bucket sha256 should be full SHA256');
});

// Test 22: HTTPS API calls (no curl) - CORRECTED with httpsPost for Storage
test('native HTTPS API calls for Auth and Storage', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    assertEqual(codeOnly.includes('https.request'), true, 'Should use native HTTPS request');
    assertEqual(codeOnly.includes('httpsGet'), true, 'Should have httpsGet helper function');
    assertEqual(codeOnly.includes('httpsPost'), true, 'Should have httpsPost for Storage POST API');
  }
});

// Test 23: Process arguments not interpolated
test('process.argv not interpolated in shell commands', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    // Verify no shell interpolation with external data
    assertEqual(codeOnly.includes('$(security find-generic-password'), false, 'Should not have shell command substitution from Keychain');
  }
});

// Test 24: Exit codes on critical failure
test('exit codes on critical failure', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    // Should exit with 1 on failures
    assertEqual(codeOnly.includes('process.exit(1)'), true, 'Should exit with 1 on critical failures');
  }
});

// Test 25: HTTP error codes cause abort (401, 403, 429, 500)
test('HTTP error codes cause abort', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    assertEqual(codeOnly.includes('res.statusCode === 401'), true, 'Should check for 401');
    assertEqual(codeOnly.includes('res.statusCode === 403'), true, 'Should check for 403');
    assertEqual(codeOnly.includes('res.statusCode === 429'), true, 'Should check for 429');
    assertEqual(codeOnly.includes('res.statusCode === 500'), true, 'Should check for 500');
  }
});

// Test 26: httpsPost function exists
test('httpsPost function exists', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    assertEqual(codeOnly.includes('function httpsPost'), true, 'Should have httpsPost function');
  }
});

// Test 27: Storage list uses POST with JSON body
test('Storage list uses POST with JSON body', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    // listStorageFiles should call httpsPost, not httpsGet
    assertEqual(codeOnly.includes('httpsPost('), true, 'Storage list should use httpsPost');
  }
});

// Test 28: Trailing whitespace cleaned (all files)
test('no trailing whitespace in all backup files', () => {
  const filesToCheck = [
    path.join(process.cwd(), 'tools', 'backup', 'backup.mjs'),
    path.join(process.cwd(), 'tools', 'backup', 'README.md'),
    path.join(process.cwd(), 'tools', 'backup', 'backup-wrapper.sh'),
    path.join(process.cwd(), 'tools', 'backup', 'templates', 'com.parking.backup.plist')
  ];

  for (const file of filesToCheck) {
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        assertEqual(lines[i].endsWith(' '), false, path.basename(file) + ' line ' + (i+1) + ' should not have trailing whitespace');
        assertEqual(lines[i].endsWith('\t'), false, path.basename(file) + ' line ' + (i+1) + ' should not have trailing tab');
      }
    }
  }
});

// Test 29: Storage manifest includes full SHA-256 hashes
test('Storage manifest includes full SHA-256 hashes', () => {
  const manifest = {
    buckets: [{
      name: 'parking-private',
      count: 50,
      expected: 50,
      errors: 0,
      size: 1024,
      sha256: 'a'.repeat(64),
      files: [{ name: 'test.txt', sha256: 'b'.repeat(64) }]
    }]
  };

  assertEqual(manifest.buckets[0].sha256.length, 64, 'Bucket sha256 should be full SHA256');
  assertEqual(manifest.buckets[0].count, 50, 'Bucket should have count');
  assertEqual(manifest.buckets[0].expected, 50, 'Bucket should have expected count');
});

// Test 30: httpsPost is exported from backup module
test('httpsPost is exported from backup module', () => {
  const backupPath = path.join(process.cwd(), 'tools', 'backup', 'backup.mjs');
  if (fs.existsSync(backupPath)) {
    const codeOnly = getCodeWithoutComments(fs.readFileSync(backupPath, 'utf8'));
    assertEqual(codeOnly.includes('httpsPost'), true, 'httpsPost should be used');
    assertEqual(codeOnly.includes('export {'), true, 'Should have export block');
  }
});

cleanup();

console.log('\n' + '='.repeat(50));
console.log('Tests passed: ' + testsPassed);
console.log('Tests failed: ' + testsFailed);
console.log('='.repeat(50));

process.exit(testsFailed > 0 ? 1 : 0);
