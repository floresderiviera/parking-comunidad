#!/bin/bash
# Quick setup script for backup environment
# Run this after copying to your machine

set -e

echo "=== QR Parking Backup Setup ==="

# Check for required tools
command -v node >/dev/null 2>&1 || { echo "ERROR: node is required but not installed"; exit 1; }
command -v npx >/dev/null 2>&1 || { echo "ERROR: npx is required but not installed"; exit 1; }

# Check for pg_dump (optional but recommended)
if ! command -v pg_dump >/dev/null 2>&1; then
  echo "Installing PostgreSQL client tools..."
  brew install postgresql
fi

# Check for Supabase CLI (optional but recommended)
if ! command -v supabase >/dev/null 2>&1; then
  echo "Installing Supabase CLI..."
  npm install -g supabase
fi

echo ""
echo "=== Next Steps ==="
echo "1. Create .backup.env in project root with:"
echo '   SUPABASE_URL="https://xxxx.supabase.co"'
echo '   SUPABASE_SERVICE_ROLE_KEY="xxxx"'
echo "2. Store .backup.env securely - NEVER commit to GitHub"
echo ""
echo "3. Test backup:"
echo '   SUPABASE_PASSWORD="..." ./tools/backup/backup.mjs'
echo ""
echo "4. Check output in .backups/ directory"
echo "5. Copy to iCloud: ./tools/backup/backup.mjs icloud"
echo ""
echo "For launchd setup, see README.md"
