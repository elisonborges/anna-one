#!/usr/bin/env python3
"""AnnA Inventory: local, one authorized private target, SNMPv3 GET only.
Requires existing Net-SNMP snmpget and local read-only authPriv configuration.
No secrets, network sweep, writes, installation, or upload are implemented.
"""
import argparse
import datetime
import ipaddress
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import uuid

PRIVATE = tuple(ipaddress.ip_network(s) for s in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
KINDS = {"printer", "switch", "router", "access_point", "firewall", "other"}
OIDS = {"object_id": ".1.3.6.1.2.1.1.2.0", "uptime_ticks": ".1.3.6.1.2.1.1.3.0", "interfaces": ".1.3.6.1.2.1.2.1.0"}
KEYS = {"schema", "organization_id", "asset_id", "kind", "revision", "target_ip", "expected_oid", "expires_at"}
OID = re.compile(r"^[0-9]+(?:\.[0-9]+){1,30}$")

def validated_target(obj):
    if not isinstance(obj, dict) or set(obj) != KEYS or obj["schema"] != "anna-network-target-v1":
        raise ValueError("Arquivo de autorização inválido.")
    for key in ("organization_id", "asset_id"):
        if not isinstance(obj[key], str) or str(uuid.UUID(obj[key])) != obj[key]:
            raise ValueError("Identificador inválido.")
    if obj["kind"] not in KINDS or type(obj["revision"]) is not int or not 1 <= obj["revision"] <= 2147483646:
        raise ValueError("Perfil inválido.")
    ip = ipaddress.IPv4Address(obj["target_ip"])
    if str(ip) != obj["target_ip"] or ip.packed[-1] in (0, 255) or not any(ip in n for n in PRIVATE):
        raise ValueError("Somente um IPv4 privado literal autorizado é permitido.")
    if not isinstance(obj["expires_at"], str) or len(obj["expires_at"])>40:
        raise ValueError("Validade local inválida.")
    expiry = datetime.datetime.fromisoformat(obj["expires_at"].replace("Z", "+00:00"))
    now = datetime.datetime.now(datetime.timezone.utc)
    if expiry.tzinfo is None or not now < expiry <= now + datetime.timedelta(hours=24, minutes=5):
        raise ValueError("Autorização local expirada. Exporte o alvo novamente no Portal.")
    expected = obj["expected_oid"]
    if not isinstance(expected, str) or len(expected) > 128 or (expected and not OID.fullmatch(expected)):
        raise ValueError("OID esperado inválido.")
    return obj

def read_values(config, executable, runner=subprocess.run):
    """Runner injectable only for offline tests; production calls fixed OIDs."""
    values = {}
    for key, oid in OIDS.items():
        command = [executable, "-v3", "-l", "authPriv", "-r", "0", "-t", "2", "-On", "-Oqv", "-Ot", "udp:" + config["target_ip"] + ":161", oid]
        try:
            result = runner(command, shell=False, capture_output=True, text=True, timeout=8, check=False)
        except (OSError, subprocess.TimeoutExpired):
            result = None
        raw = result.stdout.strip() if result and result.returncode == 0 else ""
        if key == "object_id":
            value = raw.removeprefix(".")
            if not OID.fullmatch(value) or len(value) > 128:
                raise ValueError("Dispositivo não retornou identificação SNMPv3 válida; verifique autorização e configuração local.")
            if config["expected_oid"] and value != config["expected_oid"]:
                raise ValueError("Identificador de produto diferente do autorizado. Coleta interrompida.")
            values[key] = value
        elif re.fullmatch(r"[0-9]{1,12}", raw):
            value = int(raw)
            maximum = 4294967295 if key == "uptime_ticks" else 100000
            if value <= maximum:
                values[key] = value
    return values

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", help="JSON do alvo exportado da ficha autorizada no Portal")
    parser.add_argument("--output", default="anna-network-report.json", help="Novo arquivo de resultado local; nunca sobrescreve")
    args = parser.parse_args()
    try:
        path = pathlib.Path(args.target)
        with path.open("rb") as f:
            payload = f.read(8193)
        if len(payload) > 8192:
            raise ValueError("Arquivo de autorização acima do limite.")
        config = validated_target(json.loads(payload))
        executable = shutil.which("snmpget")
        if not executable:
            raise ValueError("Net-SNMP snmpget não encontrado. Use registro manual ou peça configuração à TI autorizada.")
        if pathlib.Path(args.output).exists():
            raise ValueError("O arquivo de saída já existe; escolha outro.")
        print("Alvo único:", config["target_ip"], "|", config["kind"])
        print("Apenas leitura SNMPv3 authPriv; nenhuma varredura ou alteração. Confirme autorização local vigente.")
        if input("Digite COLETAR para prosseguir: ").strip() != "COLETAR":
            print("Cancelado; nenhuma consulta executada.")
            return 1
        data = read_values(config, executable)
        result = {k: config[k] for k in ("organization_id", "asset_id", "kind", "revision", "target_ip")}
        result.update(schema="anna-network-report-v1", observed_at=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"), data=data)
        fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        print("Relatório local criado. Revise e importe manualmente pela ficha do dispositivo. Nenhum envio automático.")
        return 0
    except (ValueError, TypeError, KeyError, OSError, EOFError):
        print("Não foi possível concluir. Confira o arquivo, a autorização, a configuração local SNMPv3 e o caminho de saída. Nenhum erro bruto ou segredo é exibido.", file=sys.stderr)
        return 1

if __name__ == "__main__":
    sys.exit(main())
