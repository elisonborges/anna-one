import importlib.util
import json
import sqlite3
import subprocess
import tempfile
import unittest
import uuid
from pathlib import Path

ROOT=Path(__file__).resolve().parents[3]
def load(path,name):
    spec=importlib.util.spec_from_file_location(name,path)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod
core=load(ROOT/"services/anna-gestao-comercial/core.py","commerce_core")
exporter=load(ROOT/"services/anna-auto/tools/export_commerce_reference.py","auto_exporter")
rid=lambda: str(uuid.uuid4())

class ExportReference(unittest.TestCase):
    def test_real_commerce_sqlite_reference_only(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)/"pilot.sqlite"
            db=core.Database(p);db.initialize()
            one=db.save_product(rid(),dict(sku="AUTO-DEMO-0001",name="Peça fictícia 0001",cost=2500,price=4500,unit="un"))
            zero=db.save_product(rid(),dict(sku="AUTO-DEMO-0002",name="Peça fictícia 0002",cost=500,price=1000,unit="un"))
            db.adjust(rid(),dict(id=one['id'],delta=1000,reason="Uma unidade fictícia"))
            db.adjust(rid(),dict(id=zero['id'],delta=-1000,reason="Divergência fictícia"))
            db.save_product(rid(),dict(sku="OTHER",name="Cadastro que não será exportado",cost=100,price=200,unit="un"))
            other=core.Database(p,store="outra-loja-ficticia");other.initialize()
            alien=other.save_product(rid(),dict(sku="AUTO-DEMO-0001",name="Peça fictícia 0001",cost=100,price=300,unit="un"))
            other.adjust(rid(),dict(id=alien['id'],delta=9000,reason="Outro estabelecimento"))
            before=[db.stock_snapshot(one["id"]),db.stock_snapshot(zero["id"]),other.stock_snapshot(alien["id"])]
            with sqlite3.connect(p) as c: counts=c.execute("SELECT (SELECT count(*) FROM commands),(SELECT count(*) FROM movements),(SELECT count(*) FROM sales)").fetchone()
            data=exporter.export_reference(p)
            self.assertEqual(data["mode"],"reference_only")
            self.assertEqual([(x["sku"],x["stockMillis"],x["priceCents"]) for x in data["products"]],[("AUTO-DEMO-0001",1000,4500),("AUTO-DEMO-0002",-1000,1000)])
            self.assertEqual([db.stock_snapshot(one["id"]),db.stock_snapshot(zero["id"]),other.stock_snapshot(alien["id"])],before)
            with sqlite3.connect(p) as c:self.assertEqual(c.execute("SELECT (SELECT count(*) FROM commands),(SELECT count(*) FROM movements),(SELECT count(*) FROM sales)").fetchone(),counts)
            self.assertNotIn(alien["id"],json.dumps(data))
            # Validate the exact Python-produced wire packet with the server's JS contract.
            script="import {validatePacket} from './services/anna-auto/src/parts.mjs';let s='';for await(const c of process.stdin)s+=c;validatePacket(JSON.parse(s));"
            check=subprocess.run(["node","--input-type=module","-e",script],input=json.dumps(data),text=True,cwd=ROOT,capture_output=True)
            self.assertEqual(check.returncode,0,check.stderr)
            db.save_product(rid(),dict(sku="AUTO-DEMO-0003",name="Cadastro não fictício",cost=100,price=200,unit="un"))
            with self.assertRaises(ValueError):exporter.export_reference(p)

if __name__=="__main__":unittest.main()
