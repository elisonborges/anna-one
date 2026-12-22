import importlib.util, io, tempfile, hashlib, gzip, json, shutil
from pathlib import Path
from backup import seal, unseal
def load(name):
    spec=importlib.util.spec_from_file_location(name,Path(__file__).with_name(name+".py"))
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
objects=load("backup-objects");preflight=load("archive-preflight")
key=bytes(range(32))
inst="10000000-0000-4000-8000-000000000001";id="10000000-0000-4000-8000-000000000002"
blob=b"%PDF-1.4\nexample\n%%EOF"
row={"id":id,"institution_id":inst,"module_code":"agenda","status":"ready","size_bytes":len(blob),"sha256":hashlib.sha256(blob).hexdigest()}
class Provider:
    def __init__(self,data):self.data=data
    def get_object(self,**kwargs):assert kwargs["Key"]==f"agenda/{inst}/{id}.pdf";return {"Body":io.BytesIO(self.data)}
def blocked(f):
    try:f()
    except Exception:return
    raise AssertionError("Operacao indevida aceita")
with tempfile.TemporaryDirectory() as tmp:
    p=Path(tmp);out=p/"backup"
    assert objects.copy_objects(Provider(blob),"mock",[row],out,key)==1
    assert objects.verify_objects(out,key)==1
    blocked(lambda:objects.copy_objects(Provider(b"bad"),"mock",[row],p/"bad",key))
    assert not (p/"bad"/"manifest.anna").exists()
    blocked(lambda:objects.copy_objects(Provider(blob),"mock",[{**row,"status":"pending"}],p/"pending",key))
    blocked(lambda:objects.verify_objects(out,b"x"*32))
    data=bytearray((out/(id+".anna")).read_bytes());data[-1]^=1;(out/(id+".anna")).write_bytes(data)
    blocked(lambda:objects.verify_objects(out,key))
    def annual(dest,closed=True,value="A",version=2):
        raw=p/"raw.gz"
        with gzip.open(raw,"wt",encoding="utf-8") as f:
            for line in [{"table":"_scope","row":{"institution_exists":True,"institution_id":inst,"academic_year":2027,"export_version":version,"past_year":True,"all_assignments_closed":closed,"assignment_count":1,"deletion_authorized":False}},{"table":"agenda_daily_entries","row":{"id":id,"value":value}}]:f.write(json.dumps(line)+"\n")
        seal(raw,dest,key,"agenda-year",{"institution_id":inst,"academic_year":2027})
    for name in ["one","two","now"]:(p/name).mkdir()
    first=p/"one"/"year.anna";second=p/"two"/"year.anna";current=p/"now"/"year.anna"
    annual(first);shutil.copyfile(first,second);annual(current)
    d=preflight.evidence(first,second,current,key);assert d["matches_current_snapshot"] and not d["deletion_authorized"] and not d["independence_verified"]
    blocked(lambda:preflight.evidence(first,first,current,key))
    changed=p/"changed.anna";annual(changed,value="B")
    blocked(lambda:preflight.evidence(first,second,changed,key))
    opened=p/"open.anna";annual(opened,closed=False)
    blocked(lambda:preflight.evidence(first,second,opened,key))
    old=p/"old.anna";annual(old,version=1);blocked(lambda:preflight.evidence(first,second,old,key))
print("OBJECT_ARCHIVE_RESULT: backup de objetos, hash, manifesto, falha de provedor e preflight aprovados")
