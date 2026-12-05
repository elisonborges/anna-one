"""Back up ready R2 objects into a separate encrypted local directory. No writes to R2."""
import argparse, json, os, tempfile, uuid
from pathlib import Path
from datetime import datetime, timezone
from backup import seal, unseal, key_bytes, digest, private_file, CHUNK, connection_env, run

def catalog():
    env,_=connection_env("ANNA_BACKUP_DATABASE_URL")
    with tempfile.TemporaryDirectory() as tmp:
        out=Path(tmp)/"catalog.jsonl"
        with private_file(out) as f:
            run(["psql","-X","-qAt","--no-password","-v","ON_ERROR_STOP=1","-c",
                 "SELECT jsonb_build_object('id',id,'institution_id',institution_id,'module_code',module_code,'sha256',sha256,'size_bytes',size_bytes,'status',status)::text FROM public.anna_storage_files ORDER BY id"],env,f)
        return [json.loads(x) for x in out.read_text().splitlines() if x]

def checked(row):
    i=str(uuid.UUID(row["id"])); org=str(uuid.UUID(row["institution_id"]))
    if row["module_code"]!="agenda" or row["status"]!="ready" or not 1<=row["size_bytes"]<=5000000:
        raise ValueError("Catálogo contém reserva pendente ou objeto incompatível; reconcilie antes.")
    if len(row["sha256"])!=64 or any(c not in "0123456789abcdef" for c in row["sha256"]):
        raise ValueError("Hash inválido.")
    return i,org,f"agenda/{org}/{i}.pdf"

def copy_objects(client,bucket,rows,output,key):
    output=Path(output)
    output.mkdir(mode=0o700,parents=False,exist_ok=False)
    manifest=[]
    # Never treat an incomplete run as a successful backup: manifest written last.
    for row in rows:
        i,org,object_key=checked(row)
        with tempfile.TemporaryDirectory(dir=output) as tmp:
            raw=Path(tmp)/"object.pdf"
            response=client.get_object(Bucket=bucket,Key=object_key)
            body=response["Body"]
            size=0
            try:
                with private_file(raw) as f:
                    while data:=body.read(CHUNK):
                        size+=len(data)
                        if size>row["size_bytes"]:raise ValueError("Tamanho divergente.")
                        f.write(data)
            finally:body.close()
            if size!=row["size_bytes"] or digest(raw)!=row["sha256"]:
                raise ValueError("Objeto divergente; backup incompleto.")
            dest=output/(i+".anna")
            seal(raw,dest,key,"storage-object",{"id":i,"institution_id":org,"sha256":row["sha256"]})
            restored=Path(tmp)/"verified"
            unseal(dest,restored,key)
            if digest(restored)!=row["sha256"]:raise ValueError("Falha de verificação.")
            manifest.append({**row,"package":dest.name})
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        raw=Path(tmp)/"manifest.json"
        with private_file(raw) as f:f.write(json.dumps({"format":1,"created_at":datetime.now(timezone.utc).isoformat(),"objects":manifest},separators=(",",":")).encode())
        seal(raw,output/"manifest.anna",key,"storage-manifest")
    return len(manifest)

def verify_objects(output,key):
    output=Path(output)
    with tempfile.TemporaryDirectory() as tmp:
        raw=Path(tmp)/"manifest"
        m=unseal(output/"manifest.anna",raw,key)
        if m["kind"]!="storage-manifest":raise ValueError("Manifesto incompatível.")
        data=json.loads(raw.read_bytes());seen=set()
        for row in data["objects"]:
            i,org,_=checked(row)
            if i in seen or row["package"]!=i+".anna":raise ValueError("Manifesto inconsistente.")
            seen.add(i);dest=Path(tmp)/i
            meta=unseal(output/row["package"],dest,key)
            if meta["kind"]!="storage-object" or meta["scope"]["id"]!=i or meta["scope"]["institution_id"]!=org or dest.stat().st_size!=row["size_bytes"] or digest(dest)!=row["sha256"]:raise ValueError("Objeto divergente.")
            dest.unlink()
        return len(seen)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=["copy","verify"]);p.add_argument("--directory",required=True);p.add_argument("--key",required=True)
    a=p.parse_args();key=key_bytes(a.key)
    if a.action=="verify":n=verify_objects(a.directory,key)
    else:
        import boto3
        from urllib.parse import urlparse
        endpoint=os.environ["ANNA_R2_ENDPOINT"];u=urlparse(endpoint)
        if u.scheme!="https" or not u.hostname or not u.hostname.endswith(".r2.cloudflarestorage.com") or u.username or u.password or u.query or u.path not in ("","/"):raise ValueError("Endpoint R2 inválido.")
        client=boto3.client("s3",endpoint_url=endpoint,region_name="auto")
        n=copy_objects(client,os.environ["ANNA_R2_BUCKET"],catalog(),a.directory,key)
    print(f"{n} objetos verificados.")
if __name__=="__main__":
    try:main()
    except Exception as e:
        raise SystemExit("Falha: "+type(e).__name__+". Nenhum objeto de origem foi alterado.")
