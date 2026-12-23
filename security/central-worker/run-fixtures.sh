#!/usr/bin/env bash
set -euo pipefail
# Descartável exclusivamente. A suite upstream valida hostname, DB e usa fixtures sintéticas.
: "${AGENDA_TEST_DATABASE_URL:?use um PostgreSQL descartável em 127.0.0.1/agenda_test}"
export AGENDA_TEST_DATABASE_URL
DIR="$(cd "$(dirname "$0")" && pwd)"
REPO="$(git -C "$DIR" rev-parse --show-toplevel)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
git -C "$REPO" archive daa7f5c7b7ad4127eb3d0aa8d9aa8002be8941c2 worker-auditoria | tar -x -C "$WORK"
cd "$WORK/worker-auditoria"
cp "$DIR"/{fixture.mjs,provision.mjs,allowlist.json,commercial-probe.mjs,business-functions.fixture.sql} tests/
python3 - <<'PY'
from pathlib import Path
p=Path('tests/agenda-e2e.test.js')
s=p.read_text()
old='const adapter=()=>async(parts,...values)=>(await db.query(parts.reduce((s,p,i)=>s+(i?"$"+i:"")+p,""),values)).rows;'
assert old in s
p.write_text(s.replace(old,'const {restrictedFixture}=await import("./fixture.mjs"); const restricted=await restrictedFixture(db); const adapter=()=>restricted;'))
p=Path('tests/agenda-display.test.js');s=p.read_text()
old="const sql=async(strings,...params)=>(await db.query(strings.reduce((s,v,i)=>s+(i?'$'+i:'')+v,''),params)).rows;"
assert old in s
p.write_text(s.replace(old,'const {restrictedFixture}=await import("./fixture.mjs"); const sql=await restrictedFixture(db);'))
PY
npm install --no-save --no-package-lock @neondatabase/serverless pg
npm run check
npm test
node tests/commercial-probe.mjs
