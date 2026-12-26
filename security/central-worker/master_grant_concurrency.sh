#!/usr/bin/env bash
set -euo pipefail
: "${TEST_DB_URL:?synthetic database URL required}"
# The CI service is disposable and never receives credentials for production.
a='00000000-0000-4000-8000-000000000002'
b='00000000-0000-4000-8000-000000000006'
for isolation in 'READ COMMITTED' 'REPEATABLE READ'; do
  out=$(mktemp); err=$(mktemp)
  psql "$TEST_DB_URL" -X -v ON_ERROR_STOP=1 >"$out" 2>&1 <<SQL &
BEGIN;
SET ROLE anna_central_runtime;
DELETE FROM public.platform_admins WHERE user_id='$a';
\\echo FIRST_LOCKED
SELECT pg_sleep(4);
COMMIT;
SQL
  first=$!
  for i in $(seq 1 80); do
    if grep -q FIRST_LOCKED "$out"; then break; fi
    if ! kill -0 "$first" 2>/dev/null; then cat "$out"; exit 1; fi
    sleep .05
  done
  grep -q FIRST_LOCKED "$out"
  # The second transaction starts while the first holds the mutex.
  if psql "$TEST_DB_URL" -X -v ON_ERROR_STOP=1 >"$err" 2>&1 <<SQL
BEGIN ISOLATION LEVEL $isolation;
SET ROLE anna_central_runtime;
SELECT count(*) FROM public.platform_admins;
DELETE FROM public.platform_admins WHERE user_id='$b';
COMMIT;
SQL
  then cat "$err"; wait "$first"; exit 1; fi
  wait "$first"
  if [ "$isolation" = 'READ COMMITTED' ]; then
    grep -q 'At least one verified active Master grant must remain' "$err"
  else
    grep -q 'could not serialize access due to concurrent update' "$err"
  fi
  psql "$TEST_DB_URL" -X -v ON_ERROR_STOP=1 <<SQL
DO \$\$BEGIN
 IF (SELECT count(*) FROM public.platform_admins)<>2 THEN RAISE EXCEPTION 'concurrent removal corrupted grants'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id='$b') THEN RAISE EXCEPTION 'last verified grant lost'; END IF;
END\$\$;
SET ROLE anna_central_runtime;
INSERT INTO public.platform_admins VALUES ('$a');
SQL
  rm -f "$out" "$err"
  echo "Concurrent guard: $isolation passed"
done
