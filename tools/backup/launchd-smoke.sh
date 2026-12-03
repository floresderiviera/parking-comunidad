#!/bin/bash
set -euo pipefail
umask 077

if [[ "$(uname -s)" != Darwin ]]; then
  echo 'macOS is required' >&2
  exit 1
fi
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/com.parking.backup.plist"
DIAGNOSTIC="$ROOT/tools/backup/launchd-diagnose.sh"
LOG="$HOME/Library/Logs/parking-backup-smoke.log"
TEMP_DIR="$(mktemp -d "$HOME/Library/LaunchAgents/com.parking.backup.smoke.XXXXXX")"
TEMP_PLIST="$TEMP_DIR/run.plist"
LABEL="com.parking.backup.smoke"
TARGET="gui/$(id -u)/$LABEL"
loaded=0
cleanup() {
  if (( loaded )); then launchctl bootout "$TARGET" >/dev/null 2>&1 || true; fi
  rm -f "$TEMP_PLIST"
  rmdir "$TEMP_DIR" >/dev/null 2>&1 || true
}
trap cleanup EXIT
if [[ ! -f "$PLIST" ]]; then echo "Missing installed backup launchd plist" >&2; exit 1; fi

python3 - "$PLIST" "$TEMP_PLIST" "$DIAGNOSTIC" "$ROOT" "$LOG" <<'PY'
import plistlib
import sys
from pathlib import Path
src, target, diagnostic, workdir, log = map(Path, sys.argv[1:])
with src.open("rb") as f:
    data = plistlib.load(f)
data["Label"] = "com.parking.backup.smoke"
data["ProgramArguments"] = ["/bin/bash", str(diagnostic)]
data["WorkingDirectory"] = str(workdir)
data["StandardOutPath"] = str(log)
data["StandardErrorPath"] = str(log)
data.pop("StartCalendarInterval", None)
data.pop("StartInterval", None)
data["RunAtLoad"] = False
with target.open("wb") as f:
    plistlib.dump(data, f)
target.chmod(0o600)
PY
plutil -lint "$TEMP_PLIST" >/dev/null
mkdir -p "$HOME/Library/Logs"
: > "$LOG"
chmod 600 "$LOG"
launchctl bootstrap "gui/$(id -u)" "$TEMP_PLIST"
loaded=1
launchctl kickstart "$TARGET"

for attempt in $(seq 1 30); do
  if grep -q '^LAUNCHD_SMOKE_OK' "$LOG"; then
    echo 'OK: launchd can read its configuration and all 3 Keychain entries.'
    echo 'No backup, Supabase request or remote write was performed.'
    exit 0
  fi
  if grep -q '^LAUNCHD_SMOKE_FAILED' "$LOG"; then
    cat "$LOG"
    exit 1
  fi
  sleep 1
done
echo 'Launchd diagnostic did not finish. Safe diagnostic log:' >&2
cat "$LOG" >&2
exit 1
