"""Export a reference-only packet from AnnA Commerce's fictitious local SQLite.
Never writes the source DB, exports only explicitly marked AUTO-DEMO test parts.
"""
import argparse
import json
import re
import sqlite3
import uuid
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

ORG, STORE = "anna-one-piloto", "loja-ficticia"
SKU = re.compile(r"AUTO-DEMO-[0-9]{4}\Z")
NAME = re.compile(r"Peça fictícia [0-9]{4}\Z")
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\Z")

def export_reference(path):
    source = Path(path).resolve(strict=True)
    if not source.is_file():
        raise ValueError("Selecione um arquivo SQLite de homologação.")
    with closing(sqlite3.connect(source.as_uri()+"?mode=ro", uri=True, timeout=5)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        marker = db.execute("SELECT value FROM meta WHERE key='format'").fetchone()
        if not marker or marker[0] not in ("anna-gc-pilot-v16","anna-gc-pilot-v17","anna-gc-pilot-v18"):
            raise ValueError("Somente a base-piloto Commerce compatível pode ser consultada.")
        rows = db.execute("""SELECT p.id,p.sku,p.name,p.price,p.revision,
            COALESCE(u.value,'un') unit, COALESCE(sum(m.delta),0) stock, count(m.id) stock_version
            FROM products p
            LEFT JOIN meta u ON u.key='product-unit:'||p.org||':'||p.store||':'||p.id
            LEFT JOIN movements m ON m.org=p.org AND m.store=p.store AND m.product=p.id
            WHERE p.org=? AND p.store=? AND p.active=1 AND p.sku GLOB 'AUTO-DEMO-[0-9][0-9][0-9][0-9]'
            GROUP BY p.id,p.sku,p.name,p.price,p.revision,u.value ORDER BY p.sku LIMIT 61""", (ORG, STORE)).fetchall()
        if not rows or len(rows)>60:
            raise ValueError("Use de 1 a 60 peças fictícias AUTO-DEMO-0000.")
        products=[]
        for r in rows:
            if not UUID.fullmatch(r["id"]) or not SKU.fullmatch(r["sku"]) or not NAME.fullmatch(r["name"]) or r["name"][-4:] != r["sku"][-4:] or r["unit"]!="un" or type(r["stock"]) is not int or r["stock"]%1000 or abs(r["stock"])>1_000_000_000 or not 0<=r["price"]<=100_000_000 or not 1<=r["revision"]<=2_147_483_647 or not 0<=r["stock_version"]<=9_000_000_000_000:
                raise ValueError("Registro fora do formato estritamente fictício. Nenhum arquivo foi gerado.")
            products.append(dict(productId=r["id"],sku=r["sku"],title=r["name"],unit="un",priceCents=r["price"],stockMillis=r["stock"],stockVersion=r["stock_version"],catalogRevision=r["revision"]))
        captured=datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")
    return dict(schema="anna.commerce.stock-reference.v1",source="anna-commerce",organizationId=ORG,unitId=STORE,snapshotId=str(uuid.uuid4()),capturedAt=captured,products=products,mode="reference_only")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("database",help="Base SQLite de homologação do Commerce")
    p.add_argument("output",help="Novo arquivo JSON; não sobrescreve")
    a=p.parse_args()
    packet=export_reference(a.database)
    with open(a.output,"x",encoding="utf-8") as f:
        json.dump(packet,f,ensure_ascii=False,indent=2)
    print(f"Referência de {len(packet['products'])} peças exportada. Nenhum estoque alterado.")
if __name__=="__main__":
    main()
