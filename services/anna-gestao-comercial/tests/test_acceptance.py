"""Integrated synthetic technical journey, no external provider or device."""
import tempfile,pathlib,sys,unittest,uuid
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from core import Database,local_today
from test_recovery import encryption
from recovery_tool import recover_backup,prepare_demo_resume,review_recovery
rid=lambda:str(uuid.uuid4())
class Acceptance(unittest.TestCase):
    def test_complete_store_journey_and_recovery(self):
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder);db=Database(path/'pilot.sqlite');db.initialize(seed=True)
            db.save_store_segment(rid(),{'segment':'market'})
            p=db.catalog('7890003')[0];pid=p['id'];db.save_fiscal_profile(rid(),{'product':pid,'revision':0,'ncm':'12345678','cest':'','gtin':'','origin':'0'})
            self.assertFalse(db.fiscal_profile(pid)['canIssue'])
            db.purchase(rid(),{'supplier':'Fornecedor fictício','document':'','items':[{'id':pid,'qty':5000,'unitCost':125,'revision':p['revision'],'updateCost':True}]})
            p=db.catalog('7890003')[0];self.assertEqual(p['stock'],5000)
            shift=db.open(rid(),{'opening':10000})['shift']
            sale_id=rid();sale_data={'shift':shift,'items':[{'id':pid,'qty':1000,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':250}],'cashReceived':250}
            sale=db.sale(sale_id,sale_data);self.assertEqual(db.sale(sale_id,sale_data),sale)
            customer=db.save_customer(rid(),{'name':'Cliente de homologação'})['id']
            db.sale(rid(),{'shift':shift,'customer':customer,'dueOn':local_today().isoformat(),'items':[{'id':pid,'qty':1000,'revision':p['revision']}],'payments':[{'method':'fiado','amount':250}],'cashReceived':0})
            db.settle_credit(rid(),{'shift':shift,'customer':customer,'expectedBalance':250,'amount':100,'method':'dinheiro'})
            detail=db.sale_detail(sale['id'])
            db.return_sale(rid(),{'sale':sale['id'],'shift':shift,'returnVersion':detail['returnVersion'],'creditVersion':detail['creditVersion'],'expectedTotal':250,'reason':'Teste sintético de retorno','items':[{'line':1,'qty':1000,'restock':True}],'payments':[{'method':'dinheiro','amount':250}]})
            db.cash(rid(),{'shift':shift,'delta':-50,'reason':'Sangria fictícia'})
            self.assertEqual(db.state()['current']['expected'],10050)
            close=db.close(rid(),{'shift':shift,'counted':10050});self.assertEqual(close['difference'],0)
            self.assertEqual(db.credit_account(customer)['balance'],150);self.assertEqual(db.catalog('7890003')[0]['stock'],4000)
            original=db.state()['instance'];raw=db.backup_snapshot();container,keys=encryption(raw);source=path/'snapshot.annabackup';source.write_bytes(container)
            sealed=path/'sealed.sqlite';recover_backup(source,sealed,keys[1]);self.assertTrue(Database(sealed).pending_recovery());self.assertEqual(review_recovery(sealed)['openShifts'],0)
            recovered=path/'resumed.sqlite';prepare_demo_resume(sealed,recovered,original_isolated=True,operations_reconciled=True)
            revived=Database(recovered);revived.initialize(seed=True)
            self.assertNotEqual(revived.state()['instance'],original);self.assertEqual(db.state()['instance'],original)
            self.assertEqual(revived.credit_account(customer)['balance'],150);self.assertEqual(revived.catalog('7890003')[0]['stock'],4000)
            self.assertEqual(revived.store_segment(),{'segment':'market'});self.assertEqual(revived.fiscal_profile(pid)['ncm'],'12345678')
            self.assertEqual(revived.state()['last']['difference'],0);self.assertTrue(Database(sealed).pending_recovery())
if __name__=='__main__':unittest.main()
