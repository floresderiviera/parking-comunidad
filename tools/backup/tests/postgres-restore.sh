#!/usr/bin/env bash
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
WORK="$(mktemp -d "${TMPDIR:-/tmp/}parking-pg-restore.XXXXXX")"
PORT=55439
STARTED=0
cleanup() {
  if [ "$STARTED" -eq 1 ]; then
    pg_ctl -D "$WORK/pgdata" -m immediate stop >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT
mkdir -m 700 "$WORK/socket"
initdb -D "$WORK/pgdata" -A trust --auth-host=reject --no-instructions >/dev/null
pg_ctl -D "$WORK/pgdata" -o "-c listen_addresses='' -k $WORK/socket -p $PORT" -l "$WORK/pg.log" -w start >/dev/null
STARTED=1
createdb -h "$WORK/socket" -p "$PORT" parking_origen
psql -X -v ON_ERROR_STOP=1 -h "$WORK/socket" -p "$PORT" -d parking_origen >/dev/null <<'SQL'
CREATE TABLE viviendas (id integer primary key, referencia text not null);
CREATE TABLE vehiculos (id integer primary key, vivienda_id integer not null references viviendas(id), matricula text not null);
CREATE TABLE incidencias (id integer primary key, vehiculo_id integer not null references vehiculos(id), tipo text not null);
INSERT INTO viviendas VALUES (1,'VIV-TEST-001'),(2,'VIV-TEST-002');
INSERT INTO vehiculos VALUES (1,1,'TEST0001'),(2,2,'TEST0002');
INSERT INTO incidencias VALUES (1,1,'QR no presentado'),(2,2,'Estacionamiento indebido');
SQL

pg_dump -h "$WORK/socket" -p "$PORT" --no-owner --no-privileges -d parking_origen -f "$WORK/parking-db.sql"
gzip -c "$WORK/parking-db.sql" > "$WORK/parking-db.sql.gz"
TEST_DIR="$WORK" node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { encryptFile, decryptFile } from './tools/backup/backup.mjs';
const dir = process.env.TEST_DIR;
const plain = dir + '/parking-db.sql.gz';
const encrypted = dir + '/parking-db.sql.gz.enc';
const decrypted = dir + '/parking-db-restored.sql.gz';
encryptFile(plain, encrypted, 'FIXTURE-ONLY-NOT-A-REAL-PASSWORD');
decryptFile(encrypted, decrypted, 'FIXTURE-ONLY-NOT-A-REAL-PASSWORD');
assert.deepEqual(fs.readFileSync(decrypted), fs.readFileSync(plain));
JS
gzip -t "$WORK/parking-db-restored.sql.gz"
createdb -h "$WORK/socket" -p "$PORT" parking_restaurada
gzip -dc "$WORK/parking-db-restored.sql.gz" | psql -X -v ON_ERROR_STOP=1 -h "$WORK/socket" -p "$PORT" -d parking_restaurada >/dev/null
QUERY="SELECT md5(string_agg(tabla || ':' || datos, '|' ORDER BY tabla, datos)) FROM (
 SELECT 'viviendas' AS tabla, row_to_json(v)::text AS datos FROM viviendas v
 UNION ALL SELECT 'vehiculos', row_to_json(v)::text FROM vehiculos v
 UNION ALL SELECT 'incidencias', row_to_json(i)::text FROM incidencias i
) t;"
ORIG="$(psql -X -At -h "$WORK/socket" -p "$PORT" -d parking_origen -c "$QUERY")"
RESTORED="$(psql -X -At -h "$WORK/socket" -p "$PORT" -d parking_restaurada -c "$QUERY")"
if [ -z "$ORIG" ] || [ "$ORIG" != "$RESTORED" ]; then
  echo "PostgreSQL restore contents differ" >&2
  exit 1
fi
echo "PostgreSQL encrypted dump + isolated restore passed; fixtures match: $ORIG"
