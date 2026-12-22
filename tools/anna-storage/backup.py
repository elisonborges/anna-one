#!/usr/bin/env python3
"""Local operator tool. No production restore, no automatic deletion, no cloud upload."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import struct
import subprocess
import tempfile
from datetime import datetime, timezone
from urllib.parse import urlparse, unquote, parse_qsl
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

MAGIC = b"ANNA-BACKUP-1\n"
CHUNK = 1024 * 1024

def key_bytes(path):
    p = Path(path)
    if os.name == "posix" and p.stat().st_mode & 0o077:
        raise ValueError("A chave deve ter permissões 0600.")
    k = p.read_bytes()
    if len(k) != 32:
        raise ValueError("Chave AES-256 inválida.")
    return k

def private_file(path):
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb")

def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while block := f.read(CHUNK):
            h.update(block)
    return h.hexdigest()

def seal(source, destination, key, kind, scope=None):
    source, destination = Path(source), Path(destination)
    meta = {"format": 1, "kind": kind, "created_at": datetime.now(timezone.utc).isoformat(),
            "sha256": digest(source), "bytes": source.stat().st_size, "scope": scope or {}}
    # Keep sensitive manifest fields encrypted too. Public header: magic and random nonce only.
    payload = json.dumps(meta, ensure_ascii=False, separators=(",", ":")).encode()
    nonce = secrets.token_bytes(12)
    enc = Cipher(algorithms.AES(key), modes.GCM(nonce)).encryptor()
    enc.authenticate_additional_data(MAGIC + nonce)
    with tempfile.TemporaryDirectory(dir=destination.resolve().parent) as tmp:
        candidate = Path(tmp) / "sealed"
        with private_file(candidate) as out, source.open("rb") as f:
            out.write(MAGIC + nonce)
            out.write(enc.update(struct.pack(">I", len(payload)) + payload))
            while block := f.read(CHUNK):
                out.write(enc.update(block))
            out.write(enc.finalize() + enc.tag)
            out.flush()
            os.fsync(out.fileno())
        # Atomic publication, never overwrite another archive.
        os.link(candidate, destination)
    return meta

def unseal(source, target, key):
    source, target = Path(source), Path(target)
    total = source.stat().st_size
    with source.open("rb") as f:
        header = f.read(len(MAGIC) + 12)
        if not header.startswith(MAGIC) or total < len(header) + 20:
            raise ValueError("Formato de arquivo inválido.")
        f.seek(-16, 2)
        tag = f.read(16)
        f.seek(len(header))
        dec = Cipher(algorithms.AES(key), modes.GCM(header[len(MAGIC):], tag)).decryptor()
        dec.authenticate_additional_data(header)
        remaining = total - len(header) - 16
        with tempfile.TemporaryDirectory(dir=target.resolve().parent) as tmp:
            raw = Path(tmp) / "raw"
            with private_file(raw) as out:
                while remaining:
                    block = f.read(min(CHUNK, remaining))
                    if not block:
                        raise ValueError("Arquivo truncado.")
                    remaining -= len(block)
                    out.write(dec.update(block))
                out.write(dec.finalize())  # authenticate before any plaintext is published
            with raw.open("rb") as src:
                size = struct.unpack(">I", src.read(4))[0]
                if not 1 <= size <= 65536:
                    raise ValueError("Manifesto inválido.")
                meta = json.loads(src.read(size))
                if meta.get("format") != 1 or meta.get("kind") not in ("database", "agenda-year", "storage-object", "storage-manifest"):
                    raise ValueError("Versão de pacote não suportada.")
                candidate = Path(tmp) / "payload"
                with private_file(candidate) as out:
                    shutil.copyfileobj(src, out, CHUNK)
                if candidate.stat().st_size != meta["bytes"] or digest(candidate) != meta["sha256"]:
                    raise ValueError("Integridade do conteúdo inválida.")
                os.link(candidate, target)
    return meta

def run(args, env, stdout=None):
    # Do not print connection strings, credentials, SQL results, or subprocess stderr.
    result = subprocess.run(args, env=env, stdout=stdout or subprocess.DEVNULL, stderr=subprocess.PIPE)
    if result.returncode:
        raise RuntimeError(f"{args[0]} falhou (código {result.returncode}). Verifique configuração local.")

def connection_env(name):
    url = os.environ.get(name)
    if not url:
        raise ValueError(f"Defina {name} em ambiente protegido.")
    # libpq reads PGDATABASE as a connection string; avoid secrets in argv.
    parsed = urlparse(url)
    if parsed.scheme not in ("postgres", "postgresql") or not parsed.hostname:
        raise ValueError("Conexão PostgreSQL inválida.")
    env = {k:v for k,v in os.environ.items() if not k.startswith("PG")}
    if not parsed.path or parsed.path == "/" or not parsed.username or parsed.fragment:
        raise ValueError("Informe usuário e banco na conexão.")
    env.update(PGHOST=parsed.hostname, PGPORT=str(parsed.port or 5432),
               PGDATABASE=unquote(parsed.path[1:]), PGUSER=unquote(parsed.username),
               PGPASSWORD=unquote(parsed.password or ""), PGCONNECT_TIMEOUT="10")
    if parsed.hostname != "127.0.0.1":
        env["PGSSLMODE"] = "verify-full"
        env["PGSSLROOTCERT"] = "system"
    for name, value in parse_qsl(parsed.query, strict_parsing=True):
        if name == "sslmode" and value in ("require", "verify-ca", "verify-full"):
            env["PGSSLMODE"] = "verify-full" if parsed.hostname != "127.0.0.1" else value
        elif name == "channel_binding" and value in ("require", "prefer"):
            env["PGCHANNELBINDING"] = value
        else:
            raise ValueError("Parâmetro de conexão não suportado.")
    return env, parsed

def backup(args, key):
    env, _ = connection_env("ANNA_BACKUP_DATABASE_URL")
    with tempfile.TemporaryDirectory() as tmp:
        dump = Path(tmp) / "database.dump"
        with private_file(dump) as out:
            run(["pg_dump", "--format=custom", "--compress=6", "--no-password"], env, out)
        run(["pg_restore", "--list", str(dump)], env)
        seal(dump, args.output, key, "database")
    print("Backup criptografado criado. Execute verify e teste restore-local.")

def archive(args, key):
    import uuid
    inst = str(uuid.UUID(args.institution))
    if not 2027 <= args.year <= 2100:
        raise ValueError("Ano permitido: 2027 a 2100.")
    env, _ = connection_env("ANNA_BACKUP_DATABASE_URL")
    sql = Path(__file__).with_name("agenda-year-export.sql")
    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "year.jsonl"
        with private_file(raw) as out:
            run(["psql", "-X", "-qAt", "--no-password", "-v", "ON_ERROR_STOP=1",
                 "-v", f"institution={inst}", "-v", f"year={args.year}", "-f", str(sql)], env, out)
        with raw.open(encoding="utf-8") as f:
            first = json.loads(f.readline())
            if first.get("table") != "_scope" or not first["row"]["institution_exists"]:
                raise ValueError("Instituição não localizada.")
        # Compression is lossless and encrypted; original rows remain unchanged.
        import gzip
        compressed = Path(tmp) / "year.jsonl.gz"
        with raw.open("rb") as src, gzip.open(compressed, "wb", compresslevel=6) as dst:
            shutil.copyfileobj(src, dst, CHUNK)
        seal(compressed, args.output, key, "agenda-year",
             {"institution_id": inst, "academic_year": args.year, "snapshot": first["row"]})
    print("Pacote histórico criado. Nenhum registro foi removido do banco.")

def restore(args, key):
    env, p = connection_env("ANNA_RESTORE_DATABASE_URL")
    # Strict local-only target; disallow URI options capable of redirecting libpq.
    if p.hostname != "127.0.0.1" or not __import__("re").fullmatch(r"/anna_restore_[a-z0-9_]+", p.path) or p.query or p.fragment:
        raise ValueError("Restauração permitida somente em banco local anna_restore_*, sem parâmetros URI.")
    with tempfile.TemporaryDirectory() as tmp:
        dump = Path(tmp) / "database.dump"
        meta = unseal(args.input, dump, key)
        if meta["kind"] != "database":
            raise ValueError("Pacote histórico não é um dump integral.")
        result = subprocess.check_output(["psql", "-X", "-qAt", "--no-password", "-v", "ON_ERROR_STOP=1", "-c",
            "SELECT (SELECT count(*) FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema','pg_toast') AND nspname NOT LIKE 'pg_temp_%' AND nspname NOT LIKE 'pg_toast_temp_%')+(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public')+(SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public')"], env=env, stderr=subprocess.DEVNULL)
        if result.strip() != b"0":
            raise ValueError("Banco de restauração não está vazio.")
        run(["pg_restore", "--exit-on-error", "--single-transaction", "--no-owner", "--no-privileges",
             "--no-password", "--dbname=" + env["PGDATABASE"], str(dump)], env)
        # pg_restore omits original ACLs. Restore default deny on the local
        # Agenda copy; no source privileges are ever changed by this command.
        run(["psql","-X","-q","--no-password","-v","ON_ERROR_STOP=1","-c", """
        DO $$ DECLARE t record; f record;
        BEGIN
          FOR t IN SELECT c.relname,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                   WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname LIKE 'agenda_%' LOOP
            IF NOT t.relrowsecurity THEN RAISE EXCEPTION 'RLS ausente em tabela Agenda restaurada'; END IF;
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC',t.relname);
          END LOOP;
          FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                   WHERE n.nspname='public' AND p.proname LIKE 'agenda_%' LOOP
            EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC',f.signature);
          END LOOP;
        END $$;
        """],env)
    print("Restauração local concluída. Proteção da Agenda conferida; revise as demais ACLs antes de qualquer uso.")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    k = sub.add_parser("keygen"); k.add_argument("--key", required=True)
    for action in ("backup","archive-year","verify","extract-year","restore-local"):
        p = sub.add_parser(action); p.add_argument("--key", required=True)
        if action in ("backup","archive-year","extract-year"): p.add_argument("--output", required=True)
        if action in ("verify","extract-year","restore-local"): p.add_argument("--input", required=True)
        if action == "archive-year": p.add_argument("--institution", required=True);p.add_argument("--year",type=int,required=True)
    args = parser.parse_args()
    if args.action == "keygen":
        with private_file(args.key) as f: f.write(secrets.token_bytes(32))
        print("Chave criada. Guarde cópia segura separada dos backups.");return
    key = key_bytes(args.key)
    if args.action == "backup": backup(args,key)
    elif args.action == "archive-year": archive(args,key)
    elif args.action == "restore-local": restore(args,key)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            target=Path(tmp)/"payload"
            meta=unseal(args.input,target,key)
            if args.action == "extract-year":
                if meta["kind"]!="agenda-year": raise ValueError("Tipo de pacote incompatível.")
                import gzip
                # Explicit local export. Never overwrites.
                with gzip.open(target,"rb") as src,private_file(args.output) as dst: shutil.copyfileobj(src,dst,CHUNK)
                print("Histórico extraído localmente em JSONL; proteja o arquivo.")
            else:
                print(json.dumps({"verified":True,"kind":meta["kind"],"bytes":meta["bytes"],"sha256":meta["sha256"]}))
if __name__=="__main__":
    try: main()
    except Exception as e:
        import sys
        # Crypto exceptions may have empty text; never print connection strings.
        print("Falha: "+(str(e) if isinstance(e,(ValueError,RuntimeError)) else type(e).__name__),file=sys.stderr)
        sys.exit(1)
