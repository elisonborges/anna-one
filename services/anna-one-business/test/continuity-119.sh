#!/usr/bin/env bash
# Full native PostgreSQL backup/restore + independent-session race; CI fixture only.
set -euo pipefail
container="${ANNA_CONTINUITY_CONTAINER:-}"
[[ "$container" =~ ^[a-f0-9]{64}$ && "${GITHUB_ACTIONS:-}" == true && "${CI:-}" == true ]] || { echo 'Refusing non-CI fixture'; exit 1; }
[[ "$(docker inspect --format '{{.Config.Image}}' "$container")" == 'postgres:16' ]] || { echo 'Unexpected fixture image'; exit 1; }
repo=$(cd "$(dirname "$0")/../../.." && pwd)
src=anna_business_continuity_fixture
dst=anna_business_continuity_restored
tmp=$(mktemp -d); chmod 700 "$tmp"; trap 'rm -rf "$tmp"' EXIT
sql(){ local db=$1; shift; docker exec -i "$container" psql -h /var/run/postgresql -U postgres -d "$db" -X -v ON_ERROR_STOP=1 "$@"; }
check(){ local db=$1 statement=$2 expected=$3 actual; actual=$(sql "$db" -Atq -c "$statement"); [[ "$actual" == "$expected" ]] || { printf 'Expected %s, got %s\n' "$expected" "$actual"; exit 1; }; }
check "$src" "SELECT current_database()||':'||COUNT(*) FROM pg_namespace WHERE nspname IN ('business','core')" "$src:0"
check "$src" "SELECT count(*) FROM pg_roles WHERE rolname='anna_business_runtime'" 0
check "$src" "SELECT count(*) FROM pg_database WHERE datname='$dst'" 0
count=0
sql "$src" -q < "$repo/services/anna-one-business/test/fixtures/continuity-bootstrap.sql" > "$tmp/bootstrap.log"
for f in "$repo"/app/business/db/[0-9][0-9][0-9]-*.sql; do
 sql "$src" -q < "$f" >> "$tmp/migrations.log" 2>&1 || { tail -35 "$tmp/migrations.log"; exit 1; }
 count=$((count+1))
 if [[ "$(basename "$f")" == 002-registry-write.sql ]]; then sql "$src" -q < "$repo/services/anna-one-business/provisioning.example.sql" >> "$tmp/migrations.log"; fi
done
[[ "$count" == 99 ]] || { echo "Unexpected migration count: $count"; exit 1; }
sql "$src" -q < "$repo/services/anna-one-business/test/fixtures/continuity-seed.sql" > "$tmp/seed.log"
check "$src" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('business','core') AND c.relkind IN ('r','p')" 161
check "$src" "SELECT amount||':'||remaining||':'||revision FROM business.financial_installments" '100.01:100.01:1'
tenant='21000000-0000-4000-8000-000000000005'
owner='21000000-0000-4000-8000-000000000001'
editor='21000000-0000-4000-8000-000000000002'
viewer='21000000-0000-4000-8000-000000000003'
other='21000000-0000-4000-8000-000000000004'
otherTenant='21000000-0000-4000-8000-000000000006'
inst=$(sql "$src" -Atq -c 'SELECT id FROM business.financial_installments')
[[ "$inst" =~ ^[a-f0-9-]{36}$ ]]
ctx="SET LOCAL ROLE anna_business_runtime; SELECT set_config('anna.tenant_id','$tenant',true),set_config('anna.actor_id','$owner',true);"
settle(){ local rev=$1 amount=$2 request=$3; printf "SELECT * FROM business.run_financial_command('settlement_create','%s',jsonb_build_object('id','%s','revision',%s,'principal','%s','discount','0','interest','0','fine','0','settled_on','2026-01-01','method','pix','reference','FIX-CONTINUIDADE'))" "$request" "$inst" "$rev" "$amount"; }
race(){
 local label=$1 first=$2 second=$3 a b overlap=0 rc
 docker exec -i -e "PGAPPNAME=anna21_${label}_a" "$container" psql -h /var/run/postgresql -U postgres -d "$src" -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose > "$tmp/$label.a" 2>&1 <<SQL &
BEGIN ISOLATION LEVEL SERIALIZABLE;
$ctx
$first;
SELECT pg_sleep(7);
COMMIT;
SQL
 a=$!
 for n in $(seq 1 60); do
  [[ "$(sql "$src" -Atq -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='anna21_${label}_a' AND wait_event='PgSleep'")" == 1 ]] && break
  sleep .08
 done
 check "$src" "SELECT count(*) FROM pg_stat_activity WHERE application_name='anna21_${label}_a' AND wait_event='PgSleep'" 1
 docker exec -i -e "PGAPPNAME=anna21_${label}_b" "$container" psql -h /var/run/postgresql -U postgres -d "$src" -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose > "$tmp/$label.b" 2>&1 <<SQL &
BEGIN ISOLATION LEVEL SERIALIZABLE;
$ctx
$second;
COMMIT;
SQL
 b=$!
 for n in $(seq 1 50); do
  if [[ "$(sql "$src" -Atq -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='anna21_${label}_b' AND wait_event_type='Lock' AND cardinality(pg_blocking_pids(pid))>0")" == 1 ]]; then overlap=1; break; fi
  sleep .08
 done
 wait "$a"
 set +e; wait "$b"; rc=$?; set -e
 [[ "$overlap" == 1 && "$rc" != 0 ]] && grep -q '40001' "$tmp/$label.b" || { cat "$tmp/$label.a" "$tmp/$label.b"; exit 1; }
 printf 'PASS: %s — overlapping independent sessions, second rejected with 40001.\n' "$label"
}
request1='21000000-0000-4000-8000-000000000014'
request2='21000000-0000-4000-8000-000000000015'
request3='21000000-0000-4000-8000-000000000016'
cmd1=$(settle 1 70.00 "$request1")
race same_request "$cmd1" "$cmd1"
check "$src" 'SELECT count(*) FROM business.financial_settlements' 1
check "$src" "SELECT remaining||':'||revision FROM business.financial_installments" '30.01:2'
cmd2=$(settle 2 20.00 "$request2");cmd3=$(settle 2 20.00 "$request3")
race competing_revision "$cmd2" "$cmd3"
check "$src" 'SELECT count(*) FROM business.financial_settlements' 2
check "$src" "SELECT remaining||':'||revision FROM business.financial_installments" '10.01:3'
check "$src" "SELECT count(*) FROM business.financial_command_receipts WHERE result IS NULL" 0
check "$src" "SELECT count(*) FROM business.financial_command_receipts WHERE operation='settlement_create'" 2
check "$src" "SELECT count(*) FROM business.audit_events WHERE entity_type='financial_settlement'" 2
replay(){ local db=$1; sql "$db" -Atq <<SQL | tail -1
BEGIN ISOLATION LEVEL SERIALIZABLE;
$ctx
SELECT (item->>'settlement_id')||':'||reused::text FROM business.run_financial_command('settlement_create','$request1',jsonb_build_object('id','$inst','revision',1,'principal','70.00','discount','0','interest','0','fine','0','settled_on','2026-01-01','method','pix','reference','FIX-CONTINUIDADE'));
COMMIT;
SQL
}
receipt="$(replay "$src")"; [[ "$receipt" =~ ^[a-f0-9-]{36}:true$ ]]
roles(){ local db=$1 actor=$2 scope=$3
 sql "$db" -q <<SQL
BEGIN ISOLATION LEVEL SERIALIZABLE;
SET LOCAL ROLE anna_business_runtime;
SELECT set_config('anna.tenant_id','$scope',true),set_config('anna.actor_id','$actor',true);
DO \$\$ BEGIN
 IF EXISTS(SELECT 1 FROM business.financial_installments) OR EXISTS(SELECT 1 FROM business.document_versions) OR EXISTS(SELECT 1 FROM business.financial_command_receipts) THEN RAISE EXCEPTION 'Unexpected private record'; END IF;
 BEGIN PERFORM business.run_financial_command('settlement_create','$request1','{}'::jsonb); RAISE EXCEPTION 'Unauthorized financial write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM 1 FROM business.master_commercial_decisions; RAISE EXCEPTION 'Unexpected private master table'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END \$\$;
ROLLBACK;
SQL
}
for db in "$src"; do roles "$db" "$editor" "$tenant"; roles "$db" "$viewer" "$tenant"; roles "$db" "$other" "$otherTenant"; roles "$db" "$other" "$tenant"; done > "$tmp/roles.log"
# Deterministic per-table row digest for every Business/core table + six central fixture tables.
manifest(){ local db=$1; sql "$db" -Atq <<'SQL'
SELECT format('SELECT %L||''|''||count(*)||''|''||encode(sha256(convert_to(COALESCE(string_agg(to_jsonb(t)::text,chr(10) ORDER BY to_jsonb(t)::text),''''),''UTF8'')),''hex'') FROM %I.%I t',n.nspname||'.'||c.relname,n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE (n.nspname IN ('business','core') OR (n.nspname='public' AND c.relname IN ('app_users','platform_admins','institution_groups','institutions','modules','institution_modules'))) AND c.relkind IN ('r','p') ORDER BY n.nspname,c.relname
\gexec
SELECT 'policy|'||schemaname||'.'||tablename||'|'||policyname||'|'||permissive||'|'||roles::text||'|'||cmd||'|'||COALESCE(qual,'')||'|'||COALESCE(with_check,'') FROM pg_policies WHERE schemaname IN ('business','core') ORDER BY schemaname,tablename,policyname;
SELECT 'acl|'||n.nspname||'.'||c.relname||'|'||c.relrowsecurity||'|'||c.relforcerowsecurity||'|'||COALESCE((SELECT string_agg(a.grantor::text||':'||a.grantee::text||':'||a.privilege_type||':'||a.is_grantable::text,',' ORDER BY a.grantor,a.grantee,a.privilege_type,a.is_grantable) FROM aclexplode(COALESCE(c.relacl,acldefault(CASE WHEN c.relkind='S' THEN 'S'::"char" ELSE 'r'::"char" END,c.relowner))) a),'') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('business','core') AND c.relkind IN ('r','p','v','S') ORDER BY n.nspname,c.relname;
SELECT 'column_acl|'||n.nspname||'.'||c.relname||'.'||att.attname||'|'||x.grantor||':'||x.grantee||':'||x.privilege_type||':'||x.is_grantable FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(att.attacl) x WHERE n.nspname IN ('business','core') AND att.attnum>0 AND NOT att.attisdropped ORDER BY n.nspname,c.relname,att.attname,x.grantor,x.grantee,x.privilege_type,x.is_grantable;
SELECT 'constraint|'||n.nspname||'.'||c.relname||'|'||con.conname||'|'||pg_get_constraintdef(con.oid,true)||'|'||con.convalidated||'|'||con.condeferrable||'|'||con.condeferred FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('business','core') ORDER BY n.nspname,c.relname,con.conname;
SELECT format('SELECT %L||''|''||last_value||''|''||is_called FROM %I.%I','sequence|'||n.nspname||'.'||c.relname,n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('business','core') AND c.relkind='S' ORDER BY n.nspname,c.relname
\gexec
SQL
}
manifest "$src" > "$tmp/before.manifest"
docker exec "$container" pg_dump -h /var/run/postgresql -U postgres --format=custom --dbname="$src" > "$tmp/fixture.dump"
sha256sum "$tmp/fixture.dump" > "$tmp/fixture.sha256";sha256sum -c "$tmp/fixture.sha256"
docker exec "$container" createdb -h /var/run/postgresql -U postgres "$dst"
docker exec -i "$container" pg_restore -h /var/run/postgresql -U postgres --exit-on-error --single-transaction --dbname="$dst" < "$tmp/fixture.dump" > "$tmp/restore.log" 2>&1 || { tail -35 "$tmp/restore.log"; exit 1; }
manifest "$dst" > "$tmp/restored.manifest";cmp "$tmp/before.manifest" "$tmp/restored.manifest" || { diff -u "$tmp/before.manifest" "$tmp/restored.manifest" | head -80 || true; exit 1; }
[[ "$(replay "$dst")" == "$receipt" ]]
for db in "$dst"; do roles "$db" "$editor" "$tenant"; roles "$db" "$viewer" "$tenant"; roles "$db" "$other" "$otherTenant"; roles "$db" "$other" "$tenant"; done >> "$tmp/roles.log"
check "$dst" "SELECT remaining||':'||revision FROM business.financial_installments" '10.01:3'
check "$dst" 'SELECT count(*) FROM business.financial_settlements' 2
check "$dst" "SELECT count(*) FROM business.document_versions WHERE sha256_hex=encode(sha256(content),'hex')" 1
check "$dst" 'SELECT count(*) FROM public.institution_modules' 1
manifest "$dst" > "$tmp/after-replay.manifest";cmp "$tmp/before.manifest" "$tmp/after-replay.manifest"
manifest "$src" > "$tmp/source-after.manifest";cmp "$tmp/before.manifest" "$tmp/source-after.manifest"
echo "PASS: native PostgreSQL pg_dump/pg_restore, 99 migrations, 161 Business/core tables plus 6 central fixture tables; data digests, RLS policies and ACLs match. PDF hash, financial receipt replay, 4 denied role/scope checks before and after; original fixture intact."
