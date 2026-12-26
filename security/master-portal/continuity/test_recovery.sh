#!/usr/bin/env bash
set -euo pipefail
umask 077
app=security/master-portal/continuity/backup.py
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/institutional" "$tmp/rotated" "$tmp/refused"
# Only synthetic CI credentials and identities, never production secrets.
printf '127.0.0.1:5432:*:master_test:master_test\n127.0.0.1:5433:*:master_test:master_test\n' > "$tmp/local.pgpass"
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=master_test PGPASSFILE="$tmp/local.pgpass"
psql -X -v ON_ERROR_STOP=1 -d source_db -f security/central-worker/master_grant_removal_fixture.sql
for key in master admin replacement outsider; do
  age-keygen -o "$tmp/$key.key"
  age-keygen -y "$tmp/$key.key" > "$tmp/$key.pub"
done
need_fail() { if "$@"; then echo 'Expected refusal did not occur'; exit 1; fi; }
backup() { python3 "$app" backup --database "$1" --destination "$2" --master-public "$3" --admin-public "$4"; }
backup source_db "$tmp/institutional" "$tmp/master.pub" "$tmp/admin.pub"
bundle=$(find "$tmp/institutional" -mindepth 1 -maxdepth 1 -type d)
test -f "$bundle/database.dump.age"
test -f "$bundle/manifest.json"
test "$(find "$bundle" -type f | wc -l)" -eq 2
test "$(head -c 21 "$bundle/database.dump.age")" = 'age-encryption.org/v1'
original_sha=$(sha256sum "$bundle/database.dump.age" | cut -d ' ' -f1)
verify() { python3 "$app" verify --bundle "$1" --identity "$2" --custodian "$3"; }
verify "$bundle" "$tmp/master.key" master
verify "$bundle" "$tmp/admin.key" admin
need_fail verify "$bundle" "$tmp/outsider.key" master
need_fail verify "$bundle" "$tmp/admin.key" master
need_fail backup source_db "$tmp/refused" "$tmp/master.pub" "$tmp/master.pub"
need_fail backup nonexistent_database "$tmp/refused" "$tmp/master.pub" "$tmp/admin.pub"
test -z "$(find "$tmp/refused" -mindepth 1 -print -quit)"
# Alter ciphertext, first fail checksum, then falsify manifest with new checksum
# and prove the age authentication fails independently.
cp -a "$bundle" "$tmp/tampered"
python3 - "$tmp/tampered" <<'PY'
import pathlib,sys
p=pathlib.Path(sys.argv[1])/"database.dump.age"
b=bytearray(p.read_bytes());b[-3]^=0x11;p.write_bytes(b)
PY
need_fail verify "$tmp/tampered" "$tmp/master.key" master
python3 - "$tmp/tampered" <<'PY'
import json,hashlib,pathlib,sys
d=pathlib.Path(sys.argv[1]);p=d/"manifest.json";m=json.loads(p.read_text());m["sha256"]=hashlib.sha256((d/"database.dump.age").read_bytes()).hexdigest();p.write_text(json.dumps(m))
PY
need_fail verify "$tmp/tampered" "$tmp/master.key" master
# Lost admin key: surviving Master independently creates a new encrypted copy.
python3 "$app" rewrap --bundle "$bundle" --identity "$tmp/master.key" --custodian master --destination "$tmp/rotated" --master-public "$tmp/master.pub" --admin-public "$tmp/replacement.pub"
rotated=$(find "$tmp/rotated" -mindepth 1 -maxdepth 1 -type d)
verify "$rotated" "$tmp/master.key" master
verify "$rotated" "$tmp/replacement.key" admin
need_fail age -d -i "$tmp/admin.key" "$rotated/database.dump.age" >/dev/null
test "$original_sha" = "$(sha256sum "$bundle/database.dump.age" | cut -d ' ' -f1)"
verify "$bundle" "$tmp/admin.key" admin
# Two completely separate logical database copies on a second PostgreSQL service.
psql -h 127.0.0.1 -p 5433 -U master_test -d postgres -v ON_ERROR_STOP=1 -c 'CREATE ROLE anna_central_runtime NOLOGIN'
psql -h 127.0.0.1 -p 5433 -U master_test -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE anna_restore_master TEMPLATE template0'
psql -h 127.0.0.1 -p 5433 -U master_test -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE anna_restore_admin TEMPLATE template0'
restore() { python3 "$app" restore --bundle "$1" --identity "$2" --custodian "$3" --database "$4" --confirm-database "$4" --local-user master_test --local-passfile "$tmp/local.pgpass" --port 5433; }
need_fail restore "$bundle" "$tmp/master.key" master postgres
need_fail restore "$tmp/tampered" "$tmp/master.key" master anna_restore_master
restore "$bundle" "$tmp/master.key" master anna_restore_master
restore "$rotated" "$tmp/replacement.key" admin anna_restore_admin
need_fail restore "$bundle" "$tmp/master.key" master anna_restore_master
for db in anna_restore_master anna_restore_admin; do
  psql -h 127.0.0.1 -p 5433 -U master_test -d "$db" -f security/master-portal/continuity/restore_verify.sql
done
# The source itself is also untouched by the backup/restore utility.
psql -X -v ON_ERROR_STOP=1 -d source_db -f security/master-portal/continuity/restore_verify.sql
echo 'Independent keys, key replacement, tamper and wrong-key rejection, non-empty target refusal, two isolated restores and preserved source: passed.'
