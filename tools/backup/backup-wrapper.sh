#!/bin/bash
# backup-wrapper.sh - Secure wrapper for launchd scheduled backups
# Retrieves secrets from Keychain at runtime, never stores them in plist

set -euo pipefail

# Configuration
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKUP_SCRIPT="$SCRIPT_DIR/backup.mjs"
KEYCHAIN_SERVICE="parking-backup"
LOG_FILE="${HOME}/Library/Logs/parking-backup.log"

# Retrieve password from Keychain
get_password() {
    security find-generic-password -a "$USER" -s "$KEYCHAIN_SERVICE" -w 2>/dev/null || {
        echo "ERROR: Could not retrieve password from Keychain for service '$KEYCHAIN_SERVICE'" >> "$LOG_FILE"
        exit 1
    }
}

# Main execution
main() {
    local password
    password=$(get_password)

    # Log start
    echo "[$(date -Iseconds)] Starting backup run" >> "$LOG_FILE"

    # Execute backup with password
    # CORRECCIÓN 11: Use env var, not interpolated in command
    SUPABASE_PASSWORD="$password" node "$BACKUP_SCRIPT" >> "$LOG_FILE" 2>&1
    local exit_code=$?

    # Log completion
    if [ $exit_code -eq 0 ]; then
        echo "[$(date -Iseconds)] Backup completed successfully" >> "$LOG_FILE"
    else
        echo "[$(date -Iseconds)] Backup FAILED with exit code $exit_code" >> "$LOG_FILE"
    fi

    exit $exit_code
}

# Cleanup on exit
cleanup() {
    # CORRECCIÓN 12: Secure cleanup - remove any temp files
    local temp_dir="$HOME/Documents/parking-comunidad-backup-pr/.backups/temp"
    if [ -d "$temp_dir" ]; then
        rm -rf "$temp_dir"
    fi
}

trap cleanup EXIT

main "$@"
