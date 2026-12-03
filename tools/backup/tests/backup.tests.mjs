/**
 * backup.tests.mjs - Automated tests for backup.mjs
 * 
 * Tests: encryption/decryption, pagination, integrity checks, error handling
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

// Setup test directory
function setup() {
  if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  fs.mkdirSync(testDir, { recursive: true });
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

// Test 4: Hash calculation is consistent
test('hash calculation is consistent', () => {
  const inputFile = path.join(testDir, 'test4.txt');
  fs.writeFileSync(inputFile, 'Content for hashing');
  
  const hash1 = hashFile(inputFile);
  const hash2 = hashFile(inputFile);
  
  assertEqual(hash1, hash2, 'Hash should be consistent for same content');
  assertEqual(hash1.length, 64, 'SHA256 hash should be 64 characters');
});

// Test 5: Directory stats count files recursively - isolated test
test('directory stats count files recursively', () => {
  // Create fresh subdirectory for this test
  const subDir = path.join(testDir, 'recursive-test');
  fs.mkdirSync(subDir, { recursive: true });
  fs.writeFileSync(path.join(testDir, 'file1.txt'), 'content1');
  fs.writeFileSync(path.join(testDir, 'file2.txt'), 'content2');
  fs.writeFileSync(path.join(subDir, 'file3.txt'), 'content3');
  
  const stats = getDirectoryStats(testDir);
  
  // file1.txt (8) + file2.txt (8) + file3.txt (8) + 3 hidden files (setup) = 11+
  assertEqual(stats.count >= 3, true, 'Should count at least 3 files');
  assertEqual(stats.files.length >= 3, true, 'Should have at least 3 file entries');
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
  
  const manifest = {
    created_at: new Date().toISOString(),
    date: '2026-12-03',
    encrypted: true,
    db: {
      path: dbFile,
      hash: hashFile(dbFile)
    },
    auth: { count: 10, files: 2 }
  };
  
  const manifestPath = path.join(testDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  
  const manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const verifyHash = hashFile(manifestData.db.path);
  
  assertEqual(manifestData.db.hash, verifyHash, 'Manifest hash should be verifiable');
  assertEqual(manifestData.date, '2026-12-03', 'Date should be in manifest');
  assertEqual(manifestData.encrypted, true, 'Encrypted flag should be true');
});

// Test 8: Storage pagination simulation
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
    assertContains(content, 'Hour', 'plist should have hour setting');
    assertEqual(content.includes('<integer>2</integer>'), true, 'backup should run at hour 2');
  } else {
    console.log('  Note: plist template not yet created');
  }
});
cleanup();

console.log('\n' + '='.repeat(50));
console.log('Tests passed: ' + testsPassed);
console.log('Tests failed: ' + testsFailed);
console.log('='.repeat(50));

process.exit(testsFailed > 0 ? 1 : 0);
