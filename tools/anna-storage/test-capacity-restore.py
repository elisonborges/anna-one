"""Recover the synthetic capacity-test database and compare complete row fingerprints."""
import os, sys, subprocess, json, tempfile, time
from pathlib import Path
from backup import connection_env
root=Path(__file__).resolve().parent
src,p=connection_env("ANNA_BACKUP_DATABASE_URL")
dst,d=connection_env("ANNA_RESTORE_DATABASE_URL")
assert p.hostname==d.hostname=="127.0.0.1" and p.path=="/agenda_test" and d.path=="/anna_restore_capacity"
def sql(env,q):
    return subprocess.check_output(["psql","-X","-qAt","--no-password","-v","ON_ERROR_STOP=1","-c",q],env=env,text=True).strip()
def tool(*a):
    return subprocess.check_output([sys.executable,str(root/"backup.py"),*map(str,a)],text=True)
def fingerprints(env):
    names=sql(env,"SELECT quote_ident(schemaname)||'.'||quote_ident(tablename) FROM pg_tables WHERE schemaname IN ('public','neon_auth','business') ORDER BY 1").splitlines()
    return {t:sql(env,"SELECT count(*)||':'||md5(COALESCE(string_agg(md5(to_jsonb(t)::text),'' ORDER BY md5(to_jsonb(t)::text)),'')) FROM "+t+" t") for t in names}
sql(src,"CREATE DATABASE anna_restore_capacity")
with tempfile.TemporaryDirectory() as tmp:
    p=Path(tmp);key=p/"key";archive=p/"capacity.anna"
    tool("keygen","--key",key)
    before=fingerprints(src)
    t=time.monotonic();tool("backup","--key",key,"--output",archive);backup_s=time.monotonic()-t
    assert json.loads(tool("verify","--key",key,"--input",archive))["verified"]
    t=time.monotonic();tool("restore-local","--key",key,"--input",archive);restore_s=time.monotonic()-t
    after=fingerprints(dst)
    assert before==after,"Diferença de conteúdo após restauração"
    rows=sum(int(v.split(":")[0]) for v in before.values())
    print("CAPACITY_RESTORE "+json.dumps({"tables":len(before),"rows":rows,"encrypted_bytes":archive.stat().st_size,"backup_seconds":round(backup_s,2),"restore_seconds":round(restore_s,2),"integrity":True}))
