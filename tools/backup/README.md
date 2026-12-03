# Backup Script for QR Parking Comunidad

## Overview

Mac M1-compatible backup script that exports PostgreSQL, Auth and Storage buckets using native macOS tools without Docker or OrbStack dependencies.

## Requirements

- **Node.js**: v18+ (built into macOS Sonoma+)
- **PostgreSQL client tools**: `brew install postgresql` (for `pg_dump`)
- **rsync**: for iCloud synchronization
- **iCloud Drive**: synced at `~/Library/Mobile Documents/com~apple~CloudDocs/Parking-Comunidad/Backups`

## Setup

1. Create `.backup.env` in the project root (never commit to GitHub):
```bash
SUPABASE_URL="https://xxxx.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="xxxx"
PGHOST="db.supabase.co"
PGUSER="postgres"
PGDATABASE="postgres"
PGPASSWORD="xxxx"  # contraseña real de PostgreSQL, nunca service_role
SUPABASE_PASSWORD="mi-contraseña-de-cifrado"  # REQUIRED for encryption
```

2. Store the file securely - **never commit to GitHub**

## Usage

```bash
# Basic backup (encrypted by default)
./tools/backup/backup.mjs

# Validate encrypted backup
SUPABASE_PASSWORD="mi-contraseña-segura" ./tools/backup/backup.mjs validate

# Copy latest backup to iCloud
./tools/backup/backup.mjs icloud

# Cleanup old backups (keep last 5)
./tools/backup/backup.mjs cleanup
```

## Output Structure

```
.backups/
├── {date}-encrypted/
│   ├── parking-db.sql.gz.enc
│   ├── manifest.json
│   └── auth/
│       ├── auth-users.json.enc
│       └── auth-config.json.enc
│   └── storage/
│       ├── parking-private/
│       │   └── [files].enc
│       └── parking-private-reports/
│           └── [files].enc
```

## Buckets Backed Up

- `parking-private` - Private parking files
- `parking-private-reports` - Private reports

**NOT backed up**: `parking-public` (currently empty)

## Auth Export

Uses Supabase Admin API v1 with correct pagination (`page`/`per_page` parameters). Exports all users and configuration settings.

## Storage Export Method

Storage files are exported via native HTTPS Node.js API instead of curl, eliminating credential exposure in logs or process lists.

Files are enumerated by prefix recursively. Downloads use authenticated object URLs; failures abort. The encrypted manifest is verified for each file before copies are accepted.

## Manifest Schema

```json
{
  "created_at": "2026-12-03T10:00:00.000Z",
  "date": "2026-12-03",
  "encrypted": true,
  "db": { "path": "parking-db.sql.gz.enc", "hash": "full-sha256-hash" },
  "auth": { "count": 100, "files": 2 },
  "buckets": [
    { "name": "parking-private", "count": 50, "expected": 50, "errors": 0, "size": 12345, "sha256": "full-hash" }
  ]
}
```

## Restoration

### What CAN be fully restored:

1. **Database**: Requires `psql` to restore. Use `gzip -dc backup.sql.gz.enc | node decrypt.js | psql -h $PGHOST -U $PGUSER $PGDATABASE`
   - All data is restored with extensions and policies
   - Row-level security policies are preserved

2. **Auth Users**: API-only export. Can recreate users but:
   - Password hashes for local auth may need regeneration
   - OAuth provider links are lost (users must reconnect)
   - Email verification status is preserved in user metadata

3. **Storage Files**: Downloaded via API with full structure:
   - Bucket structure and file contents are preserved
   - Bucket metadata (CORS, public access) is NOT restored
   - Must recreate buckets manually with proper settings

## launchd Integration (Automatic Daily Backups)

### 1. Store password in Keychain:

```bash
security add-generic-password -a $USER -s "parking-backup" -w "mi-contraseña-segura"
```

### 2. Create wrapper script (backup-wrapper.sh):

The wrapper retrieves passwords from Keychain at runtime, never storing them in the plist.

### 3. Install launchd plist:

```bash
# Copy plist template
cp tools/backup/templates/com.parking.backup.plist ~/Library/LaunchAgents/

# Load (modify paths for your system first)
sed -i '' 's|/Users/username|/Users/'"$(whoami)"'|g' ~/Library/LaunchAgents/com.parking.backup.plist
launchctl load ~/Library/LaunchAgents/com.parking.backup.plist
```

## Encryption

**Encryption is mandatory.** Backups abort without the encryption password and separate PostgreSQL credentials. Automatic retention deletion is disabled pending a recovery drill.

- AES-256-GCM encryption
- scrypt key derivation with fixed salt
- SHA-256 integrity verification

## Testing a Restore

1. Copy encrypted backup to a test directory
2. Run: `SUPABASE_PASSWORD="mi-contraseña" ./tools/backup/backup.mjs validate`
3. The script decrypts a test file and verifies integrity against manifest

## Retention Policy

By default, keeps the last 5 backup versions. The last valid backup is **never deleted**.

## Files

- `tools/backup/backup.mjs` - Main backup script (~650 lines)
- `tools/backup/README.md` - This documentation
- `tools/backup/backup-wrapper.sh` - Secure wrapper for launchd
- `tools/backup/templates/com.parking.backup.plist` - launchd configuration template

## Known Limitations

- Supabase local mode not required for database dump (uses pg_dump directly)
- Auth export requires service role key with admin permissions
- Not suitable for production environments with strict compliance requirements
- Storage bucket CORS settings are not preserved
- OAuth provider configs and email templates are not exported
- JWT secret cannot be recovered (must regenerate in dashboard)
