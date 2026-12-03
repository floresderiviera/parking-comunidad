# Backup Script for QR Parking Comunidad

## Overview

Mac M1-compatible backup script that exports PostgreSQL, Auth and Storage buckets using native macOS tools without Docker or OrbStack dependencies.

## Requirements

- **Node.js**: v18+ (install via Homebrew; not included by default with macOS)
- **PostgreSQL client tools**: `brew install postgresql` (for `pg_dump`)
- **iCloud Drive**: enabled on the Mac; files are copied using native Node.js APIs
- **iCloud Drive**: synced at `~/Library/Mobile Documents/com~apple~CloudDocs/Parking-Comunidad/Backups`

## Setup

1. Create `.backup.env` in the project root (never commit to GitHub):
```bash
SUPABASE_URL="https://xxxx.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="xxxx"
PGHOST="HOST_FROM_SUPABASE_CONNECT_SETTINGS"
PGUSER="postgres"
PGDATABASE="postgres"
PGPASSWORD="xxxx"
SUPABASE_PASSWORD="mi-contraseña-de-cifrado"
```

2. Store the file securely (permissions 0600) - **never commit to GitHub**. For scheduled runs use Keychain instead of a plaintext `.backup.env`. Environment variables from Keychain take precedence over `.backup.env` values. `PGHOST`, `PGUSER`, and `PGDATABASE` must match the Supabase Connect dialog; a Session Pooler often needs a project-qualified database username.

## Usage

```bash
# Basic backup (encrypted by default)
node tools/backup/backup.mjs

# Validate encrypted backup
SUPABASE_PASSWORD="mi-contraseña-segura" ./tools/backup/backup.mjs validate

# Copy latest backup to iCloud
./tools/backup/backup.mjs icloud

# Retention is disabled until a complete recovery drill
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

1. **Database**: Requires a validated decrypt/decompress procedure and `psql` against an isolated database. Do not pipe encrypted backups directly into `psql`.
   - A restoration runbook and an isolated PostgreSQL restore are still required.
   - Roles, grants, managed Supabase services and platform settings may need separate recovery.

2. **Auth Users**: API-only export. Can recreate users but:
   - Password hashes for local auth may need regeneration
   - OAuth provider links are lost (users must reconnect)
   - Email verification status is preserved in user metadata

3. **Storage Files**: Downloaded via API with full structure:
   - Bucket structure and file contents are preserved
   - Bucket metadata (CORS, public access) is NOT restored
   - Must recreate buckets manually with proper settings

## Mac readiness check (no credentials disclosed)

Before enabling scheduled backups, execute `bash tools/backup/backup-preflight.sh` on the Mac. It checks Node.js, native `pg_dump`, local iCloud directory, plist syntax/placeholder configuration, and the presence of the three expected Keychain entries. It never prints secrets, contacts Supabase or starts a backup. Warnings are non-blocking; inspect them before activation. This does **not** prove that iCloud has synced or that remote exports can be restored.

## launchd Integration (Automatic Daily Backups)

### 1. Store three independent secrets in Keychain (interactive prompts, no passwords in command arguments):

```bash
security add-generic-password -a "$USER" -s parking-backup -w
security add-generic-password -a "$USER" -s parking-supabase-service-role -w
security add-generic-password -a "$USER" -s parking-postgres-password -w
```

### 2. Create wrapper script (backup-wrapper.sh):

The wrapper resolves native Homebrew Node.js and PostgreSQL binaries explicitly because launchd does not load the interactive shell PATH. It retrieves the encryption password, Supabase service role and PostgreSQL password from Keychain at runtime. It aborts on any export or iCloud copy failure. It requires the public SUPABASE_URL and PGHOST to be set in the installed plist. It does not run unless explicitly installed and enabled.

### 3. Install launchd plist:

```bash
# Copy plist template
cp tools/backup/templates/com.parking.backup.plist ~/Library/LaunchAgents/

# Load (modify paths for your system first)
sed -i '' 's|/Users/username|/Users/'"$(whoami)"'|g' ~/Library/LaunchAgents/com.parking.backup.plist
Do not run launchctl yet: first replace PROJECT_REF and POSTGRES_HOST_FROM_SUPABASE_DASHBOARD and verify a recovery rehearsal
```

## Encryption

**Encryption is mandatory.** Backups abort without the encryption password and separate PostgreSQL credentials. A failed export removes unencrypted temporary database, Auth and Storage files. A second run on the same UTC date is blocked instead of overwriting an existing copy. Automatic retention deletion is disabled pending a recovery drill.

- AES-256-GCM encryption
- scrypt key derivation with fixed salt
- SHA-256 integrity verification

## Testing a Restore

1. Copy encrypted backup to a test directory
2. Run: `SUPABASE_PASSWORD="mi-contraseña" ./tools/backup/backup.mjs validate`
3. The script decrypts all encrypted files into a temporary local directory and verifies the manifest hashes; it does not restore PostgreSQL or Supabase Auth.

## Retention Policy

Automatic deletion is disabled; no existing iCloud backup is removed until an isolated disaster recovery rehearsal is completed.

## Files

- `tools/backup/backup.mjs` - Main backup script (~650 lines)
- `tools/backup/README.md` - This documentation
- `tools/backup/backup-wrapper.sh` - Secure wrapper for launchd
- `tools/backup/templates/com.parking.backup.plist` - launchd configuration template

## Automated PostgreSQL restoration test

The `backup-offline-tests` GitHub Action installs native PostgreSQL on an ephemeral runner and performs `pg_dump` → gzip → the actual AES-GCM encrypt/decrypt functions → `psql` restore, comparing all fixture records. No Docker, Supabase credentials, production data or live network access to Supabase are used. You can run it on macOS with PostgreSQL tools on PATH: `bash tools/backup/tests/postgres-restore.sh`.

## Known Limitations

- Supabase local mode not required for database dump (uses pg_dump directly)
- Auth export requires service role key with admin permissions
- Not suitable for production environments with strict compliance requirements
- Storage bucket CORS settings are not preserved
- OAuth provider configs and email templates are not exported
- JWT secret cannot be recovered (must regenerate in dashboard)

## Review gate

Do not activate launchd or run with live credentials before a controlled dry-run and isolated database restore. Existing encrypted backups remain untouched. `.backup.env` and `.backups/` are excluded from Git.

## Supabase read-only connectivity check

After configuring the `parking-supabase-service-role` Keychain item, run `node tools/backup/supabase-readonly-check.mjs` on macOS. It performs a one-user Auth Admin permissions probe and recursively counts Storage objects across `parking-private` and `parking-private-reports`. It never displays credentials, user details, filenames or file contents. This is a read-only connectivity gate, not a backup or restore validation. Compare the counts with the contemporaneous Storage inventory before the first full export.

## API key formats

For administrative Auth/Storage exports use a server-side `sb_secret_...` key or legacy **service_role JWT** from the **same project**. A `sb_secret_` key belongs in the `apikey` header only; a legacy service_role JWT may also use `Authorization: Bearer`. Public `sb_publishable_` and `anon` keys are not permitted. Invalid Keychain entries fail before contacting the API. Never paste secrets into CI, the repository or a support chat.

## LaunchAgent execution smoke test (safe, no live backup)

After the real `com.parking.backup` LaunchAgent is installed, run `bash tools/backup/launchd-smoke.sh`. This creates a separate **one-shot** LaunchAgent with the same public environment variables, runs `launchd-diagnose.sh`, checks that `node`, `pg_dump`, SSL settings, API URL and the three Keychain items are accessible **from launchd**, then unloads the test job. It never invokes the backup script or contacts Supabase. It does not modify the existing 02:00 schedule, print secrets or overwrite backups. The log is `~/Library/Logs/parking-backup-smoke.log`; a run must end with `LAUNCHD_SMOKE_OK` before scheduled execution is considered ready. A successful smoke test does not guarantee completion of the next scheduled backup or final iCloud cloud sync.

## Check copied encrypted iCloud snapshot locally (no credentials)

After the full encrypted copy completes, run `node tools/backup/backup-inventory-check.mjs`. It locates the latest dated snapshot in the local iCloud Drive folder, independently hashes every ciphertext file, checks DB/Auth presence, verifies both bucket counts against the manifest and detects missing or altered files. No credentials, remote access or plaintext extraction are needed. This **cannot prove final cloud sync**; confirm synchronization in Finder/iCloud separately. You may pass an explicit snapshot directory as the first argument.
