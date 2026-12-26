#!/usr/bin/env python3
"""AnnA One: offline encrypted logical backup and isolated recovery rehearsal.
No secrets in command arguments; no clear-text dump on disk; no production restore.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import uuid
from datetime import datetime, timezone

FORMAT = "anna-one-pgdump-age-v1"
ARCHIVE = "database.dump.age"
MANIFEST = "manifest.json"
DB = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")
RESTORE_DB = re.compile(r"^anna_restore_[a-z0-9_]{1,49}$")
PUBLIC = re.compile(r"^age1[a-z0-9]{20,4096}$")
HEX = re.compile(r"^[0-9a-f]{64}$")

class BackupError(Exception):
    pass

def ensure(condition, message):
    if not condition:
        raise BackupError(message)

def public_key(path):
    raw = Path(path).read_text(encoding="utf-8-sig")
    keys = [x.strip() for x in raw.splitlines() if x.strip() and not x.strip().startswith("#")]
    ensure(len(keys) == 1 and PUBLIC.fullmatch(keys[0]), "Use um arquivo com uma única chave pública age válida; nunca uma chave privada.")
    return keys[0]

def fingerprint(key):
    return hashlib.sha256(key.encode("ascii")).hexdigest()

def tool(name):
    path = shutil.which(name)
    ensure(path is not None, "Ferramenta necessária ausente no PATH: " + name)
    return path

def digest(handle):
    handle.seek(0)
    h = hashlib.sha256()
    size = 0
    for chunk in iter(lambda: handle.read(1024 * 1024), b""):
        h.update(chunk)
        size += len(chunk)
    handle.seek(0)
    return h.hexdigest(), size

def clean_pg_env():
    return {k: v for k, v in os.environ.items() if not k.upper().startswith("PG")}

def source_env():
    env = dict(os.environ)
    host = env.get("PGHOST", "")
    ensure(host and "," not in host and "-pooler" not in host.lower(), "Informe PGHOST direto, único e não pooled.")
    ensure(not env.get("PGHOSTADDR") and not env.get("PGSERVICE"), "Não use PGHOSTADDR/PGSERVICE neste procedimento.")
    # Always constrain the logical export to read-only transactions.
    env["PGOPTIONS"] = "-c default_transaction_read_only=on"
    env["PGCONNECT_TIMEOUT"] = "10"
    if host not in ("localhost", "127.0.0.1", "::1"):
        ensure(env.get("PGSSLMODE") in ("require", "verify-ca", "verify-full"), "Para origem remota, configure PGSSLMODE=require ou verify-full.")
    return env

def pipe_process(first, second, *, source=None, output=None, first_env=None, second_env=None):
    p = subprocess.Popen(first, stdin=source, stdout=subprocess.PIPE, env=first_env)
    q = None
    try:
        q = subprocess.Popen(second, stdin=p.stdout, stdout=output, env=second_env)
        p.stdout.close()
        second_status = q.wait()
        first_status = p.wait()
        ensure(first_status == 0 and second_status == 0,
               f"Operação não confirmada (etapa origem={first_status}, destino={second_status}).")
    finally:
        if p.stdout and not p.stdout.closed:
            p.stdout.close()
        for proc in (q, p):
            if proc is not None and proc.poll() is None:
                proc.kill()
                proc.wait()

def write_bundle(destination, master, admin, writer, previous=None):
    ensure(master != admin, "Master e administrador precisam de duas chaves públicas distintas.")
    dest = Path(destination)
    ensure(dest.is_dir(), "A pasta de destino institucional ou HD externo precisa existir.")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    bundle = dest / ("anna-backup-" + stamp + "-" + uuid.uuid4().hex[:10])
    bundle.mkdir(mode=0o700, exist_ok=False)
    part, archive, manifest = bundle / (ARCHIVE + ".part"), bundle / ARCHIVE, bundle / MANIFEST
    try:
        with part.open("xb") as stream:
            writer(stream)
            stream.flush()
            os.fsync(stream.fileno())
        with part.open("rb") as stream:
            sha, size = digest(stream)
        ensure(size > 0, "Arquivo criptografado vazio.")
        part.rename(archive)
        info = {"format": FORMAT, "created_utc": datetime.now(timezone.utc).isoformat(),
                "archive": ARCHIVE, "sha256": sha, "bytes": size,
                "recipients": {"master_sha256": fingerprint(master), "admin_sha256": fingerprint(admin)}}
        if previous:
            info["rewrapped_from_sha256"] = previous
        with manifest.open("x", encoding="utf-8") as stream:
            json.dump(info, stream, ensure_ascii=True, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        print("Backup criptografado concluído: " + str(bundle))
        print("SHA-256: " + sha)
        print("Ainda é necessário verificar cada chave separadamente e realizar restauração isolada.")
    except BaseException:
        # Remove only the incomplete files newly created by this invocation.
        for path in (manifest, archive, part):
            if path.is_file():
                path.unlink()
        if bundle.is_dir():
            bundle.rmdir()
        raise

def backup(args):
    ensure(DB.fullmatch(args.database), "Informe somente o nome do banco PostgreSQL, sem URI.")
    master, admin = public_key(args.master_public), public_key(args.admin_public)
    ensure(master != admin, "Master e administrador precisam de duas chaves públicas distintas.")
    env = source_env()
    pg_dump, age = tool("pg_dump"), tool("age")
    write_bundle(args.destination, master, admin, lambda stream: pipe_process(
        [pg_dump, "--no-password", "--format=custom", "--dbname", args.database],
        [age, "--encrypt", "-r", master, "-r", admin],
        output=stream, first_env=env, second_env=clean_pg_env()))

def read_manifest(bundle):
    manifest, archive = bundle / MANIFEST, bundle / ARCHIVE
    ensure(manifest.is_file() and archive.is_file() and not manifest.is_symlink() and not archive.is_symlink(),
           "Pacote incompleto: são necessários manifest.json e database.dump.age.")
    ensure(manifest.stat().st_size <= 16384 and archive.stat().st_size > 0, "Manifesto ou arquivo inválido.")
    with manifest.open(encoding="utf-8") as f:
        data = json.load(f)
    ensure(isinstance(data, dict) and data.get("format") == FORMAT and data.get("archive") == ARCHIVE and
           isinstance(data.get("sha256"), str) and HEX.fullmatch(data["sha256"]) and
           type(data.get("bytes")) is int and data["bytes"] > 0, "Formato do manifesto inválido.")
    recipients = data.get("recipients")
    ensure(isinstance(recipients, dict) and set(recipients) == {"master_sha256", "admin_sha256"} and
           all(isinstance(x, str) and HEX.fullmatch(x) for x in recipients.values()) and
           len(set(recipients.values())) == 2, "As duas impressões digitais não foram confirmadas.")
    return archive, data

def validate_cipher(handle, data):
    sha, size = digest(handle)
    ensure(sha == data["sha256"] and size == data["bytes"], "Integridade do pacote não confirmada: hash/tamanho divergente.")

def decrypt_command(identity, data, custodian):
    identity = Path(identity)
    ensure(identity.is_file(), "Arquivo da chave privada não localizado.")
    # Confirm this is the intended independent custodian, not just any key that can decrypt.
    result = subprocess.run([tool("age-keygen"), "-y", str(identity)], check=False,
                            stdout=subprocess.PIPE, env=clean_pg_env(), text=True)
    public = result.stdout.strip()
    ensure(result.returncode == 0 and PUBLIC.fullmatch(public) is not None,
           "A identidade deve conter uma única chave age nativa.")
    ensure(fingerprint(public) == data["recipients"][custodian + "_sha256"],
           "A chave não corresponde ao responsável selecionado no manifesto.")
    return [tool("age"), "--decrypt", "-i", str(identity)]

def authenticate(handle, cmd, data):
    validate_cipher(handle, data)
    result = subprocess.run(cmd, stdin=handle, stdout=subprocess.DEVNULL,
                            env=clean_pg_env(), check=False)
    ensure(result.returncode == 0, "Falha na autenticação criptográfica. Nenhuma restauração autorizada.")
    validate_cipher(handle, data)

def verify(args):
    archive, data = read_manifest(Path(args.bundle))
    cmd = decrypt_command(args.identity, data, args.custodian)
    with archive.open("rb") as stream:
        authenticate(stream, cmd, data)
    print("Integridade e descriptografia integral confirmadas para " + args.custodian + ". Nenhum dado foi exposto.")

def rewrap(args):
    archive, data = read_manifest(Path(args.bundle))
    master, admin = public_key(args.master_public), public_key(args.admin_public)
    ensure(master != admin, "Master e administrador precisam de duas chaves públicas distintas.")
    cmd = decrypt_command(args.identity, data, args.custodian)
    age = tool("age")
    with archive.open("rb") as source:
        authenticate(source, cmd, data)
        def writer(output):
            pipe_process(cmd, [age, "--encrypt", "-r", master, "-r", admin],
                         source=source, output=output, first_env=clean_pg_env(), second_env=clean_pg_env())
            validate_cipher(source, data)
        write_bundle(args.destination, master, admin, writer, previous=data["sha256"])
    print("Nova cópia recuperável com os novos destinatários; o pacote original foi preservado.")

def local_target(args):
    ensure(RESTORE_DB.fullmatch(args.database) and args.confirm_database == args.database,
           "Restauração só em banco descartável anna_restore_* com confirmação exata.")
    ensure(1 <= args.port <= 65535, "Porta local inválida.")
    ensure(DB.fullmatch(args.local_user), "Usuário local inválido; não informe URI.")
    env = clean_pg_env()
    env.update({"PGCONNECT_TIMEOUT": "5", "PGSSLMODE": "disable"})
    if args.local_passfile:
        passfile = Path(args.local_passfile).resolve()
        ensure(passfile.is_file(), "Arquivo de senha local não encontrado.")
        env["PGPASSFILE"] = str(passfile)
    flags = ["--host", "127.0.0.1", "--port", str(args.port),
             "--username", args.local_user, "--dbname", args.database, "--no-password"]
    # Explicit loopback flags plus clean libpq environment: no inherited production host/service.
    cmd = [tool("psql"), "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", *flags, "-c"]
    return env, flags, cmd

def check_target(args, env, cmd):
    # Fresh, empty template0 database with no other user relations, routines, types or schemas.
    sql = """SELECT current_database() || '|' ||
      coalesce((inet_server_addr() <<= '127.0.0.0/8'::inet OR
        inet_server_addr() <<= '10.0.0.0/8'::inet OR
        inet_server_addr() <<= '172.16.0.0/12'::inet OR
        inet_server_addr() <<= '192.168.0.0/16'::inet)::text,'false') || '|' ||
      (NOT EXISTS(SELECT 1 FROM pg_namespace
        WHERE nspname NOT IN ('pg_catalog','information_schema','pg_toast','public')
          AND nspname !~ '^pg_(temp|toast_temp)_[0-9]+$')
       AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public')
       AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public')
       AND NOT EXISTS(SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public')
       AND NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname<>'plpgsql'))::text"""
    r = subprocess.run([*cmd, sql], env=env, stdout=subprocess.PIPE, check=False, text=True)
    ensure(r.returncode == 0 and r.stdout.strip() == args.database + "|true|true",
           "Destino não confirmado como banco local vazio. Nada foi restaurado.")

def restore(args):
    env, flags, check = local_target(args)
    archive, data = read_manifest(Path(args.bundle))
    cmd = decrypt_command(args.identity, data, args.custodian)
    with archive.open("rb") as stream:
        authenticate(stream, cmd, data)
        check_target(args, env, check)
        # Full DDL and ACL restoration. Required source roles/extensions must exist locally.
        # No --clean, --create, --no-acl, --disable-triggers, or remote recovery.
        pipe_process(cmd, [tool("pg_restore"), *flags, "--single-transaction", "--exit-on-error"],
                     source=stream, first_env=clean_pg_env(), second_env=env)
        validate_cipher(stream, data)
    print("Restauração lógica isolada confirmada: " + args.database)
    print("Valide contagens, regras de segurança, permissões e invariantes antes de qualquer recuperação real.")

def cli(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    p = sub.add_parser("backup", help="Gerar arquivo criptografado para dois responsáveis")
    p.add_argument("--database", required=True)
    p.add_argument("--destination", required=True)
    p.add_argument("--master-public", required=True)
    p.add_argument("--admin-public", required=True)
    p = sub.add_parser("verify", help="Autenticar integralmente o arquivo com uma chave")
    p.add_argument("--bundle", required=True)
    p.add_argument("--identity", required=True)
    p.add_argument("--custodian", choices=["master", "admin"], required=True)
    p = sub.add_parser("rewrap", help="Criar uma nova cópia com chaves substituídas, sem sobrescrever")
    p.add_argument("--bundle", required=True)
    p.add_argument("--identity", required=True)
    p.add_argument("--custodian", choices=["master", "admin"], required=True)
    p.add_argument("--destination", required=True)
    p.add_argument("--master-public", required=True)
    p.add_argument("--admin-public", required=True)
    p = sub.add_parser("restore", help="Ensaio apenas em banco local vazio e descartável")
    p.add_argument("--bundle", required=True)
    p.add_argument("--identity", required=True)
    p.add_argument("--custodian", choices=["master", "admin"], required=True)
    p.add_argument("--database", required=True)
    p.add_argument("--confirm-database", required=True)
    p.add_argument("--local-user", required=True)
    p.add_argument("--local-passfile")
    p.add_argument("--port", type=int, default=5432)
    args = parser.parse_args(argv)
    try:
        {"backup": backup, "verify": verify, "rewrap": rewrap, "restore": restore}[args.action](args)
    except (BackupError, OSError, ValueError, subprocess.SubprocessError) as exc:
        # No credentials or data are copied into a log file by the utility.
        print("FALHA: " + str(exc), file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Operação interrompida; não considere o pacote ou destino confirmado.", file=sys.stderr)
        return 130
    return 0

if __name__ == "__main__":
    sys.exit(cli())
