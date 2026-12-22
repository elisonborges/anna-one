"""Preflight only: verify two independently kept copies and current annual snapshot.
Never removes source rows or writes to the provider."""
import argparse, gzip, json, tempfile, os
from pathlib import Path
from collections import Counter
from backup import unseal, key_bytes, digest

def evidence(first, second, current, key):
    paths=[Path(x).resolve(strict=True) for x in (first,second,current)]
    if any(os.path.samefile(paths[i],paths[j]) for i in range(3) for j in range(i)):
        raise ValueError("São necessários três arquivos distintos, inclusive snapshot atual.")
    if paths[0].parent==paths[1].parent:
        raise ValueError("Mantenha as duas cópias em destinos separados.")
    def inspect(src,root,name):
        payload=root/name
        meta=unseal(src,payload,key)
        if meta["kind"]!="agenda-year":raise ValueError("Formato incompatível.")
        with gzip.open(payload,"rt",encoding="utf-8") as f:
            first=json.loads(f.readline())
            scope=first["row"]
            if first["table"]!="_scope" or scope.get("export_version")!=2 or meta.get("scope",{}).get("institution_id")!=scope.get("institution_id") or meta.get("scope",{}).get("academic_year")!=scope.get("academic_year") or not scope["institution_exists"] or not scope["past_year"] or not scope["all_assignments_closed"] or scope["assignment_count"]<1 or scope["deletion_authorized"] is not False:
                raise ValueError("Ano encerrado não comprovado.")
            # Fingerprint all rows, not timestamps of snapshot creation.
            import hashlib
            h=hashlib.sha256();counts=Counter()
            for line in f:
                row=json.loads(line);counts[row["table"]]+=1
                h.update((json.dumps(row,sort_keys=True,ensure_ascii=False,separators=(",",":"))+"\n").encode())
            return (scope["institution_id"],scope["academic_year"],h.hexdigest(),dict(counts))
    with tempfile.TemporaryDirectory() as tmp:
        items=[inspect(p,Path(tmp),str(i)) for i,p in enumerate(paths)]
    if not items[0]==items[1]==items[2]:
        raise ValueError("Históricos divergentes; faça nova cópia e confira.")
    inst,year,sha,counts=items[0]
    return {"institution_id":inst,"academic_year":year,"sha256_rows":sha,"counts":counts,"matching_copies":2,"matches_current_snapshot":True,"independence_verified":False,"deletion_authorized":False,"next":"Revisão humana de custódia, retenção, dependências e acesso histórico antes de qualquer migração."}
def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("first","second","current","key"):p.add_argument("--"+name,required=True)
    a=p.parse_args();print(json.dumps(evidence(a.first,a.second,a.current,key_bytes(a.key)),ensure_ascii=False))
if __name__=="__main__":
    try:main()
    except Exception as e:raise SystemExit("Bloqueado: "+(str(e) if isinstance(e,ValueError) else type(e).__name__))
