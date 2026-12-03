#!/bin/bash
set -euo pipefail
umask 077
export PATH="/opt/homebrew/opt/postgresql@17/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

check() {
  if "$@" >/dev/null 2>&1; then return 0; else return 1; fi
}
bad=0
ok() { printf 'OK: %s\n' "$1"; }
fail() { printf 'FAIL: %s\n' "$1"; bad=1; }

if check command -v node; then ok 'Node available under launchd'; else fail 'Node missing under launchd'; fi
if check command -v pg_dump; then ok 'pg_dump available under launchd'; else fail 'pg_dump missing under launchd'; fi
if [[ "${PGSSLMODE:-}" == require || "${PGSSLMODE:-}" == verify-full ]]; then
  ok 'PostgreSQL SSL required'
else fail 'PGSSLMODE is not require/verify-full'; fi
if [[ "${PGPORT:-}" == 5432 && "${PGHOST:-}" == aws-0-eu-west-1.pooler.supabase.com && "${PGUSER:-}" == postgres.tefnzjvylcvffnorgzls && "${PGDATABASE:-}" == postgres ]]; then
  ok 'PostgreSQL connection settings loaded'
else fail 'PostgreSQL connection settings not loaded correctly'; fi

expected="https:$(printf '\057\057')tefnzjvylcvffnorgzls.supabase.co"
if [[ "${SUPABASE_URL:-}" == "$expected" ]]; then
  ok 'Supabase URL loaded correctly'
else fail 'Supabase URL invalid or missing'; fi

account="$(id -un)"
for name in parking-backup parking-supabase-service-role parking-postgres-password; do
  if /usr/bin/security find-generic-password -a "$account" -s "$name" -w >/dev/null 2>&1; then
    ok "Keychain item accessible under launchd: $name"
  else
    fail "Keychain item unavailable under launchd: $name"
  fi
done

if (( bad )); then
  printf 'LAUNCHD_SMOKE_FAILED (no backup was run)\n'
  exit 1
fi
printf 'LAUNCHD_SMOKE_OK (no backup was run)\n'
