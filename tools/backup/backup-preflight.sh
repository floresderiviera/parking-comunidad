#!/bin/bash
set -euo pipefail

# Read-only local readiness check. Does not connect to Supabase or print secrets.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ICLOUD_DIR="$HOME/Library/Mobile Documents/com~apple~CloudDocs/Parking-Comunidad/Backups"
PLIST_TEMPLATE="$SCRIPT_DIR/templates/com.parking.backup.plist"
PLIST_INSTALLED="$HOME/Library/LaunchAgents/com.parking.backup.plist"
FAIL=0
WARN=0
ok()   { printf 'OK    %s\n' "$1"; }
warn() { printf 'WARN  %s\n' "$1"; WARN=$((WARN+1)); }
fail() { printf 'FAIL  %s\n' "$1"; FAIL=$((FAIL+1)); }

if [[ "$(uname -s)" != Darwin ]]; then
  fail 'This preflight requires macOS and Keychain.'
  exit 1
fi

if command -v node >/dev/null 2>&1; then
  if node --check "$SCRIPT_DIR/backup.mjs" >/dev/null 2>&1; then ok 'Node.js and backup.mjs syntax'; else fail 'backup.mjs syntax'; fi
else fail 'Node.js missing from PATH'; fi

if [[ -x /opt/homebrew/opt/postgresql@17/bin/pg_dump ]]; then
  ok 'Native PostgreSQL 17 pg_dump available'
elif command -v pg_dump >/dev/null 2>&1; then
  ok 'Native pg_dump available in PATH'
else
  fail 'Native pg_dump missing; install PostgreSQL client tools'
fi

if [[ -d "$ICLOUD_DIR" ]]; then
  if [[ -w "$ICLOUD_DIR" ]]; then
    ok 'iCloud backup directory exists and is writable'
  else fail 'iCloud backup directory not writable'; fi
else
  warn 'iCloud backup directory not found; configure iCloud Drive first'
fi

if [[ -f "$PLIST_TEMPLATE" ]]; then
  if plutil -lint "$PLIST_TEMPLATE" >/dev/null 2>&1; then ok 'launchd plist template syntax'; else fail 'launchd plist template invalid'; fi
else fail 'Missing launchd plist template'; fi

if [[ -f "$PLIST_INSTALLED" ]]; then
  if plutil -lint "$PLIST_INSTALLED" >/dev/null 2>&1; then
    ok 'Installed launchd plist syntax'
    if grep -Eq 'PROJECT_REF|POSTGRES_HOST_FROM_SUPABASE_DASHBOARD|POSTGRES_USER_FROM_SUPABASE_CONNECT|/Users/username/' "$PLIST_INSTALLED"; then
      fail 'Installed plist still contains example placeholders'
    else
      ok 'Installed plist has no known template placeholders'
    fi
  else fail 'Installed launchd plist invalid'; fi
else
  warn 'launchd plist not installed (expected before activation)'
fi

for service in parking-backup parking-supabase-service-role parking-postgres-password; do
  if security find-generic-password -a "$USER" -s "$service" -w >/dev/null 2>&1; then
    ok "Keychain entry available: $service"
  else
    warn "Missing or inaccessible Keychain entry: $service"
  fi
done

if [[ -e "$ROOT/.backup.env" ]]; then
  warn 'Plaintext .backup.env exists in repository root; prefer Keychain for scheduled runs'
fi
if [[ -e "$ROOT/.backups/parking-db.sql" || -e "$ROOT/.backups/parking-db.sql.gz" ]]; then
  warn 'Unencrypted PostgreSQL export exists in local .backups; review and protect it'
fi

printf '\nPreflight: %d blocking issue(s), %d warning(s). No backup or Supabase request performed.\n' "$FAIL" "$WARN"
if (( FAIL > 0 )); then exit 1; fi
exit 0
