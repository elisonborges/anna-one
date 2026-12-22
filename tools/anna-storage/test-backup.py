import os, sys, json, subprocess, tempfile
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
from collections import Counter

ROOT=Path(__file__).resolve().parent
SRC=os.environ["AGENDA_TEST_DATABASE_URL"]
p=urlsplit(SRC)
assert p.hostname=="127.0.0.1" and p.path=="/agenda_test" and not p.query
DST=urlunsplit((p.scheme,p.netloc,"/anna_restore_p10","",""))
ENV={**os.environ,"ANNA_BACKUP_DATABASE_URL":SRC,"ANNA_RESTORE_DATABASE_URL":DST}
A="10000000-0000-4000-8000-000000000001"
B="10000000-0000-4000-8000-000000000002"
U="10000000-0000-4000-8000-000000000003"
X="10000000-0000-4000-8000-000000000004"
Y="10000000-0000-4000-8000-000000000005"
def sql(url,query):
    from backup import connection_env
    os.environ["ANNA_TEST_LOCAL_URL"]=url
    env,_=connection_env("ANNA_TEST_LOCAL_URL")
    return subprocess.check_output(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-c",query],env=env,text=True).strip()
def tool(*args, ok=True, env=ENV):
    r=subprocess.run([sys.executable,str(ROOT/"backup.py"),*map(str,args)],env=env,text=True,capture_output=True)
    assert (r.returncode==0)==ok,(args[0],r.stdout,r.stderr)
    return r.stdout
sql(SRC,f"""INSERT INTO public.institutions(id,name,slug) VALUES('{A}','Arquivo A','archive-a'),('{B}','Arquivo B','archive-b');
INSERT INTO public.app_users(id,email,display_name) VALUES('{U}','archive@example.invalid','Docente teste');
INSERT INTO public.memberships(institution_id,user_id,role) VALUES('{A}','{U}','teacher'),('{B}','{U}','teacher');
INSERT INTO public.agenda_teaching_assignments(id,institution_id,teacher_user_id,academic_year,grade,classroom,subject) VALUES('{X}','{A}','{U}',2027,'5','A','Ciências'),('{Y}','{B}','{U}',2027,'5','B','Ciências');
INSERT INTO public.agenda_daily_entries(assignment_id,author_id,agenda_date,content) VALUES('{X}','{U}','2027-02-01','{{"classContent":"EXCLUSIVO_A"}}'),('{Y}','{U}','2027-02-01','{{"classContent":"EXCLUSIVO_B"}}');
INSERT INTO public.agenda_daily_entry_history(entry_id,actor_id,snapshot) SELECT id,'{U}',content FROM public.agenda_daily_entries WHERE assignment_id='{X}';""")
sql(SRC,"""DO $$ DECLARE t record; BEGIN FOR t IN SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname LIKE 'agenda_%' LOOP EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t.relname); END LOOP; END $$""")
sql(SRC,"CREATE DATABASE anna_restore_p10")
with tempfile.TemporaryDirectory() as tmp:
    p=Path(tmp); key=p/"key"; wrong=p/"wrong"; pack=p/"backup.anna"; year=p/"2027.anna"; extracted=p/"2027.jsonl"
    tool("keygen","--key",key);tool("keygen","--key",wrong)
    tool("backup","--key",key,"--output",pack)
    assert json.loads(tool("verify","--key",key,"--input",pack))["verified"]
    tool("verify","--key",wrong,"--input",pack,ok=False)
    tool("backup","--key",key,"--output",pack,ok=False)
    corrupted=p/"corrupt.anna"; data=bytearray(pack.read_bytes());data[len(data)//2]^=1;corrupted.write_bytes(data)
    tool("verify","--key",key,"--input",corrupted,ok=False)
    # The same actual pg_dump must be independently recoverable by two custodians.
    import backup,recovery
    pub1,priv1,pub2,priv2=p/"master.pub",p/"master.priv",p/"recovery.pub",p/"recovery.priv"
    recovery.create_pair("synthetic master key password",pub1,priv1)
    recovery.create_pair("synthetic independent password",pub2,priv2)
    double=p/"backup.anna2";recovery.wrap(pack,double,backup.key_bytes(key),"database",[pub1,pub2])
    recovered1,recovered2=p/"recovered1.anna",p/"recovered2.anna"
    dek1,kind1=recovery.unwrap(double,recovered1,priv1,"synthetic master key password","database")
    dek2,kind2=recovery.unwrap(double,recovered2,priv2,"synthetic independent password","database")
    assert kind1==kind2=="database" and dek1==dek2==backup.key_bytes(key)
    assert backup.digest(recovered1)==backup.digest(recovered2)==backup.digest(pack)
    try:recovery.unwrap(double,p/"wrong.anna",priv1,"wrong recovery password","database")
    except ValueError:pass
    else:raise AssertionError("wrong independent recovery password accepted")
    altered=p/"corrupt.anna2";bad=bytearray(double.read_bytes());bad[-1]^=1;altered.write_bytes(bad)
    try:recovery.unwrap(altered,p/"altered.anna",priv2,"synthetic independent password","database")
    except ValueError:pass
    else:raise AssertionError("corrupted envelope accepted")
    tool("restore-local","--key",key,"--input",recovered2)
    print("DUAL_RECOVERY_RESULT "+json.dumps({"two_independent_keys":True,"payload_digest_matched":True,"wrong_password_blocked":True,"envelope_corruption_blocked":True,"restored_from_second_key":True}))
    assert sql(DST,"SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname LIKE 'agenda_%' AND NOT c.relrowsecurity")=="0"
    assert sql(DST,"SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'agenda_%' AND EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')")=="0"
    tables=sql(SRC,"SELECT quote_ident(schemaname)||'.'||quote_ident(tablename) FROM pg_tables WHERE schemaname IN ('public','neon_auth','business') ORDER BY 1").splitlines()
    total=0
    for table in tables:
        query=f"SELECT count(*)||':'||md5(COALESCE(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),'')) FROM {table} t"
        before=sql(SRC,query);after=sql(DST,query)
        assert before==after,(table,before,after)
        total+=int(before.split(":")[0])
    tool("restore-local","--key",key,"--input",pack,ok=False)
    tool("restore-local","--key",key,"--input",pack,ok=False,env={**ENV,"ANNA_RESTORE_DATABASE_URL":SRC})
    sql(SRC,"CREATE DATABASE anna_restore_nonempty")
    occupied=urlunsplit((urlsplit(SRC).scheme,urlsplit(SRC).netloc,"/anna_restore_nonempty","",""))
    sql(occupied,"CREATE FUNCTION public.fixture_existing() RETURNS integer LANGUAGE sql AS 'SELECT 1'")
    tool("restore-local","--key",key,"--input",pack,ok=False,env={**ENV,"ANNA_RESTORE_DATABASE_URL":occupied})
    assert sql(occupied,"SELECT public.fixture_existing()")=="1"

    tool("archive-year","--key",key,"--institution",A,"--year","2027","--output",year)
    assert json.loads(tool("verify","--key",key,"--input",year))["kind"]=="agenda-year"
    tool("extract-year","--key",key,"--input",year,"--output",extracted)
    entries=[json.loads(line) for line in extracted.read_text().splitlines()]
    assert entries[0]["table"]=="_scope" and entries[0]["row"]["assignment_count"]==1
    assert entries[0]["row"]["deletion_authorized"] is False
    assert entries[0]["row"]["export_version"]==2
    assert entries[0]["row"]["all_assignments_closed"] is False
    assert "EXCLUSIVO_A" in extracted.read_text() and "EXCLUSIVO_B" not in extracted.read_text()
    counts=Counter(x["table"] for x in entries)
    assert counts["agenda_teaching_assignments"]==1 and counts["agenda_daily_entries"]==1 and counts["agenda_daily_entry_history"]==1
    assert sql(SRC,f"SELECT count(*) FROM public.agenda_daily_entries WHERE assignment_id='{X}'")=="1"
    print("BACKUP_RESULT "+json.dumps({"tables":len(tables),"rows":total,"encrypted_bytes":pack.stat().st_size,"historical_bytes":year.stat().st_size,"historical_rows":len(entries)-1,"integrity":True,"wrong_key_blocked":True,"corruption_blocked":True,"overwrite_blocked":True,"unsafe_restore_blocked":True,"institution_isolation":True,"original_preserved":True}))
