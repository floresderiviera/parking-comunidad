# Backup Script for QR Parking Comunidad

## Overview

Mac M1-compatible backup script that exports PostgreSQL, Auth and Storage buckets using native macOS tools without Docker or OrbStack dependencies.

## Requirements

- **Node.js**: v18+ (built into macOS Sonoma+)
- **PostgreSQL client tools**: `brew install postgresql` (for `pg_dump`)
- **curl**: for Auth API exports and Storage downloads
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
PGPASSWORD="xxxx"  # o usar SUPABASE_SERVICE_ROLE_KEY
```

2. Store the file securely - **never commit to GitHub**

## Usage

```bash
# Basic backup (unencrypted)
./tools/backup/backup.mjs

# Encrypted backup
SUPABASE_PASSWORD="mi-contraseña-segura" ./tools/backup/backup.mjs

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
├── {date}/
│   ├── parking-db.sql.gz
│   ├── manifest.json
│   └── auth/
│       ├── auth-users.json
│       └── auth-config.json
└── {date}-encrypted/
    ├── parking-db.sql.gz.enc
    ├── manifest.json
    └── auth/
        ├── auth-users.json.enc
        └── auth-config.json.enc
```

For Storage buckets, files are stored in their respective bucket directories with preserved paths.

## Buckets Backed Up

- `parking-private` - Private parking files
- `parking-private-reports` - Private reports

**NOT backed up**: `parking-public` (currently empty)

## Auth Export Limitations

The script exports:
- User list via Admin API (paginated, all users)
- Auth configuration/settings

**NOT backed up**:
- Email templates
- OAuth provider configurations  
- SMS settings
- JWT secret (inaccessible via API)
- Database triggers for auth
- Supabase URL and API keys (must be stored manually)

## Storage Export Method

Storage files are exported via HTTP API (`curl`) instead of using `supabase storage --local`. This eliminates the need for Supabase CLI local mode and allows backup against remote Supabase projects.

Files are downloaded with pagination support, and integrity is verified by comparing expected vs actual file counts.

## Manifest Schema

```json
{
  "created_at": "2026-12-03T10:00:00.000Z",
  "date": "2026-12-03",
  "encrypted": true,
  "password_hint": "Store password in Keychain",
  "db": { "path": "...", "hash": "sha256" },
  "auth": { "path": "...", "files": 2, "count": 100 },
  "buckets": [
    { "name": "parking-private", "count": 50, "expected": 50, "errors": 0, "size": 12345 }
  ]
}
```

## Restoration Limitations

### What CANNOT be fully restored:

1. **Database**: Requires `psql` to restore. Use `gzip -dc backup.sql.gz | psql -h $PGHOST -U $PGUSER $PGDATABASE`
   - All data is restored, but extensions need manual reinstallation
   - Row-level security policies are preserved

2. **Auth Users**: API-only export. Can recreate users but:
   - Password hashes for local auth may need regeneration
   - OAuth provider links are lost (users must reconnect)
   - Email verification status is preserved in user metadata
   - No way to restore JWT secret (must regenerate in Supabase dashboard)

3. **Storage Files**: Downloaded via API but:
   - Bucket metadata (CORS, public access) is NOT restored
   - Must recreate buckets manually with proper settings
   - Custom storage policies are restored only if exported separately

### Critical Security Notes for Restoration:

- **JWT Secret**: After restoring database, generate new JWT secret in Supabase dashboard
- **API Keys**: Service role key must be reconfigured - never store in backup
- **OAuth Providers**: Reconfigure each provider in Authentication settings
- **Storage CORS**: Bucket CORS settings must be reconfigured in Storage settings
- **Row-Level Security**: Policies are in database dump but test after restore

## Features

- **PostgreSQL export**: `pg_dump` nativo (no Docker/Local Supabase requerido)
- **Auth export**: Usuarios y configuración vía Admin API con paginación completa
- **Storage export**: Todos los archivos de buckets con estructura preservada
- **AES-256-GCM encryption**: File-level encryption with scrypt key derivation
- **SHA256 hashing**: Integrity verification for all files
- **Retention policy**: Configurable (default: 5 versions, preserves last valid)
- **iCloud sync**: Uses rsync for incremental backup to iCloud Drive
- **Validation**: Test restore capability before trusting backup
- **No credentials in code**: All secrets from environment variables

## macOS Keychain Integration

Store your backup password in Keychain:

```bash
# Store password securely
security add-generic-password -a $USER -s "parking-backup" -w "mi-contraseña-segura"

# Retrieve password
security find-generic-password -a $USER -s "parking-backup" -w
```

## launchd Integration (Automatic Daily Backups)

Create `~/Library/LaunchAgents/com.parking.backup.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.parking.backup</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/path/to/parking-comunidad/tools/backup/backup.mjs</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>SUPABASE_PASSWORD</key>
    <string>$(security find-generic-password -a $USER -s parking-backup -w)</string>
  </key>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>2</integer>
    <key>Minute</key>
    <integer>0</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>/Users/username/Library/Logs/parking-backup.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/username/Library/Logs/parking-backup.log</string>
</dict>
</plist>
```

Load with: `launchctl load ~/Library/LaunchAgents/com.parking.backup.plist`

## Testing a Restore

1. Copy encrypted backup to a test directory
2. Run: `SUPABASE_PASSWORD="mi-contraseña" ./tools/backup/backup.mjs validate`
3. The script decrypts a test file and verifies integrity

## Retention Policy

By default, keeps the last 5 backup versions. The last valid backup is **never deleted**.

Override with: `./tools/backup/backup.mjs cleanup` (uses default of 5)

## Known Limitations

- Supabase local mode not required for database dump (uses pg_dump directly)
- Auth export requires service role key with admin permissions
- Not suitable for production environments with strict compliance requirements
- Encryption requires password to be provided at runtime
- Storage export uses curl HTTP API (no Supabase CLI required after initial setup)
- OAuth provider configs and email templates are not exported (must be reconfigured manually)
- JWT secret cannot be recovered (must regenerate in dashboard)
- Storage bucket CORS settings are not preserved

## Files

- `tools/backup/backup.mjs` - Main backup script (~500 lines)
- `tools/backup/README.md` - This documentation
- `tools/backup/setup-env.sh` - Quick setup script
- `tools/backup/CREATE_PR.sh` - PR creation helper

## What is NOT Recovered

Supabase configurations that cannot be recovered via this backup procedure:
- Auth JWT secret (regenerate in Supabase dashboard)
- Email/OAuth provider settings (reconfigure manually)
- API keys (regenerate in project settings)
- Database extensions (reinstall manually)
- Function secrets (reconfigure in Edge Functions)
- Storage bucket CORS settings (reconfigure in storage settings)
- Storage bucket access policies (recreate manually)
