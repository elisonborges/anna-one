import importlib.util
import sqlite3
import tempfile
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT=Path(__file__).resolve().parents[3]
spec=importlib.util.spec_from_file_location("reservation_lab",ROOT/"services/anna-auto/tools/reservation_lab.py")
lab=importlib.util.module_from_spec(spec);spec.loader.exec_module(lab)
rid=lambda:str(uuid.uuid4())

class ReservationLab(unittest.TestCase):
    def test_last_piece_concurrent_and_real_pos_atomic(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"new-lab.sqlite";db=lab.create_lab(path)
            with self.assertRaises(ValueError):lab.create_lab(path)
            p=db.save_product(rid(),dict(sku="AUTO-DEMO-0001",name="Peça fictícia 0001",cost=2500,price=4500,unit="un"));pid=p['id']
            db.adjust(rid(),dict(id=pid,delta=1000,reason="Última peça de teste"))
            data1=dict(product=pid,qtyMillis=1000,orderCode="OS-AABBCC01");data2={**data1,"orderCode":"OS-AABBCC02"}
            def attempt(pair):
                d=lab.core.Database(path)
                try:return lab.reserve(d,pair[0],pair[1])
                except lab.core.RuleError:return None
            first=(rid(),data1);second=(rid(),data2)
            with ThreadPoolExecutor(max_workers=2) as ex: results=list(ex.map(attempt,[first,second]))
            self.assertEqual(sum(r is not None for r in results),1);winner=first if results[0] else second;res_id=winner[0]
            self.assertEqual(lab.reserve(db,*winner)['reservation'],res_id)
            self.assertEqual(lab.snapshot(db,pid),dict(physicalMillis=1000,reservedMillis=1000,availableMillis=0))
            shift=db.open(rid(),dict(opening=0))['shift'];sale=dict(shift=shift,items=[dict(id=pid,qty=1000,revision=p['revision'])],payments=[dict(method="dinheiro",amount=4500)],cashReceived=4500)
            failed=rid()
            with self.assertRaises(sqlite3.IntegrityError):db.sale(failed,sale)
            with db.connect() as c:self.assertEqual(c.execute("SELECT count(*) FROM sales").fetchone()[0],0)
            self.assertEqual(lab.snapshot(db,pid)['physicalMillis'],1000)
            release=rid();self.assertEqual(lab.close_reservation(db,release,dict(reservation=res_id,action="released"))['physicalMillis'],1000)
            self.assertEqual(lab.close_reservation(db,release,dict(reservation=res_id,action="released"))['reservedMillis'],0)
            next_id=rid();lab.reserve(db,next_id,data2);consume=rid()
            self.assertEqual(lab.close_reservation(db,consume,dict(reservation=next_id,action="consumed"))['physicalMillis'],0)
            self.assertEqual(lab.close_reservation(db,consume,dict(reservation=next_id,action="consumed"))['physicalMillis'],0)
            with self.assertRaises(lab.core.RuleError):lab.close_reservation(db,rid(),dict(reservation=next_id,action="consumed"))
            # Race a new OS against an actual PDV sale for one remaining piece.
            db.adjust(rid(),dict(id=pid,delta=1000,reason="Nova última peça fictícia"))
            race_reserve=(rid(),dict(product=pid,qtyMillis=1000,orderCode="OS-AABBCC03"))
            race_sale=rid()
            def sell():
                try:return lab.core.Database(path).sale(race_sale,sale)
                except sqlite3.IntegrityError:return None
            with ThreadPoolExecutor(max_workers=2) as ex:
                reserve_future=ex.submit(attempt,race_reserve);sale_future=ex.submit(sell)
                rr,ss=reserve_future.result(),sale_future.result()
            self.assertEqual(sum(x is not None for x in (rr,ss)),1)
            if rr:lab.close_reservation(db,rid(),dict(reservation=race_reserve[0],action="released"))
            self.assertEqual(lab.snapshot(db,pid)['physicalMillis'],1000 if rr else 0)
            expected_sales=0 if rr else 1
            # User's zero-stock policy: a separate confirmed physical item, not reserved,
            # remains sellable by the genuine PDV; normal negative warning is retained.
            z=db.save_product(rid(),dict(sku="AUTO-DEMO-0002",name="Peça fictícia 0002",cost=500,price=1000,unit="un"))
            sale_id=rid();zero_sale=dict(shift=shift,items=[dict(id=z['id'],qty=1000,revision=1)],payments=[dict(method="dinheiro",amount=1000)],cashReceived=1000,physicalConfirmed=True)
            done=db.sale(sale_id,zero_sale);self.assertEqual(done['warnings'][0]['stock'],-1000)
            self.assertEqual(db.sale(sale_id,zero_sale)['id'],sale_id)
            # Separate store has independent stock, even for same SKU.
            other=lab.core.Database(path,store="outra-loja-ficticia");other.initialize()
            other_p=other.save_product(rid(),dict(sku="AUTO-DEMO-0001",name="Peça fictícia 0001",cost=200,price=400,unit="un"))
            other.adjust(rid(),dict(id=other_p['id'],delta=3000,reason="Outra loja"))
            self.assertEqual(lab.snapshot(other,other_p['id'])['physicalMillis'],3000)
            with self.assertRaises(lab.core.RuleError):lab.close_reservation(other,rid(),dict(reservation=next_id,action="consumed"))
            with db.connect() as c:
                self.assertEqual(c.execute("SELECT count(*) FROM movements WHERE source='auto_os_consumption'").fetchone()[0],1)
                self.assertEqual(c.execute("SELECT count(*) FROM sales").fetchone()[0],expected_sales+1)
                self.assertEqual(c.execute("SELECT count(*) FROM auto_lab_active").fetchone()[0],0)

if __name__=="__main__":unittest.main()
