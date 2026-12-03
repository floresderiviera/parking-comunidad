#!/bin/bash
set -euo pipefail
umask 077
# launchd does not load ~/.zprofile; resolve native Homebrew binaries explicitly on Mac M1.
export PATH="/opt/homebrew/opt/postgresql@17/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKUP_SCRIPT="$SCRIPT_DIR/backup.mjs"
LOG_FILE="$HOME/Library/Logs/parking-backup.log"
NODE_BIN="$(command -v node || true)"
mkdir -p "$HOME/Library/Logs"
if [[ -z "$NODE_BIN" ]]; then echo "Node.js not found" >> "$LOG_FILE"; exit 1; fi
if [[ -z "${SUPABASE_URL:-}" || -z "${PGHOST:-}" ]]; then
  echo "Missing public Supabase/PGHOST configuration" >> "$LOG_FILE"
  exit 1
fi
read_secret() {
  security find-generic-password -a "$USER" -s "$1" -w 2>/dev/null
}
export SUPABASE_PASSWORD="$(read_secret parking-backup)"
export SUPABASE_SERVICE_ROLE_KEY="$(read_secret parking-supabase-service-role)"
export PGPASSWORD="$(read_secret parking-postgres-password)"
if [[ -z "$SUPABASE_PASSWORD" || -z "$SUPABASE_SERVICE_ROLE_KEY" || -z "$PGPASSWORD" ]]; then
  echo "Required Keychain secret is unavailable" >> "$LOG_FILE"
  exit 1
fi
echo "[$(date)] Starting encrypted parking backup" >> "$LOG_FILE"
if ! "$NODE_BIN" "$BACKUP_SCRIPT" >> "$LOG_FILE" 2>&1; then
  echo "[$(date)] Backup export or verification failed" >> "$LOG_FILE"
  exit 1
fi
if ! "$NODE_BIN" "$BACKUP_SCRIPT" icloud >> "$LOG_FILE" 2>&1; then
  echo "[$(date)] Backup not copied to iCloud" >> "$LOG_FILE"
  exit 1
fi
echo "[$(date)] Encrypted iCloud backup verified" >> "$LOG_FILE"
