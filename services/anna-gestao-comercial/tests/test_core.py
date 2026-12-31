import concurrent.futures, json, sqlite3, tempfile, unittest, uuid, pathlib, sys
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from contextlib import closing
from core import Database,RuleError,price_by_percent,amount,ORG,STORE
rid=lambda:str(uuid.uuid4())
class GC(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.path=pathlib.Path(self.tmp.name)/'test.db';self.db=Database(self.path);self.db.initialize(seed=True)
        self.p=self.db.catalog('7890003')[0]
    def tearDown(self):self.tmp.cleanup()
    def test_commercial_draft_preview_three_origins_no_persistence(self):
        before=self.db.state()
        with closing(sqlite3.connect(self.path)) as c:commands=c.execute('SELECT count(*) FROM commands').fetchone()[0]
        for source in ('anna-barber','anna-food','anna-auto'):
            beauty=source=='anna-barber';d={'schema':'anna.commercial.attendance-draft.v1' if beauty else 'anna.commercial.order-draft.v1','source':source,'organizationId':ORG,'unitId':STORE,'status':'draft_only','currency':'BRL','paymentStatus':'not_registered','fiscalStatus':'not_issued','idempotencyKey':source+':fixture','items':[{'title':'Fictício','unitPriceCents':2500,'quantity':1} if beauty else {'title':'Fictício','unitPriceCents':1250,'quantityMillis':2000}],'totalCents':2500}
            r=self.db.commercial_draft_preview(d);self.assertEqual(r['totalCents'],2500);self.assertFalse(r['canPost']);self.assertEqual(r['status'],'preview_only')
            self.assertEqual(self.db.commercial_draft_preview(d),r);self.assertNotIn('idempotencyKey',r)
            for bad in ({'organizationId':'other'},{'totalCents':2501},{'paymentStatus':'paid'},{'fiscalStatus':'issued'},{'idempotencyKey':'other:fixture'}):
                with self.assertRaises(RuleError):self.db.commercial_draft_preview({**d,**bad})
        self.assertEqual(self.db.state(),before)
        with closing(sqlite3.connect(self.path)) as c:self.assertEqual(c.execute('SELECT count(*) FROM commands').fetchone()[0],commands)
    def test_food_batch_preview_offline_target_and_no_side_effects(self):
        before=self.db.state();target=self.db.food_preview_destination()
        source={'organizationId':'2a17b944-5d32-426a-b73d-8ae2a870db86','unitId':rid()}
        a={'schema':'anna.commercial.order-draft.v1','source':'anna-food',**source,'status':'draft_only','currency':'BRL','paymentStatus':'not_registered','fiscalStatus':'not_issued','idempotencyKey':'anna-food:'+rid(),'items':[{'title':'Quentinha fictícia','unitPriceCents':2350,'quantityMillis':1000}],'totalCents':2350}
        b={**a,'idempotencyKey':'anna-food:'+rid(),'items':[{'title':'Quentinha fictícia','unitPriceCents':2150,'quantityMillis':1000}],'totalCents':2150}
        envelope={'schema':'anna.food.pdv-preview.v1','target':target,'source':source,'drafts':[a,b],'split':[2000,2500],'status':'preview_only'}
        r=self.db.food_batch_preview(envelope);self.assertEqual(r['totalCents'],4500);self.assertEqual(r['orderCount'],2);self.assertEqual(r['split'],[2000,2500]);self.assertFalse(r['canPost'])
        self.assertEqual(self.db.food_batch_preview(envelope),r)
        for bad in ({'target':{**target,'instance':rid()}},{'target':{**target,'unitId':'other'}},{'source':{**source,'unitId':rid()}},{'drafts':[a,a]},{'drafts':[a,{**b,'totalCents':1}]},{'split':[2000,2499]},{'drafts':[a,{**b,'paymentStatus':'paid'}]},{'status':'sale'}):
            with self.assertRaises(RuleError):self.db.food_batch_preview({**envelope,**bad})
        self.assertEqual(self.db.state(),before)
        with closing(sqlite3.connect(self.path)) as conn:
            self.assertEqual(conn.execute('SELECT count(*) FROM sales').fetchone()[0],0);self.assertEqual(conn.execute('SELECT count(*) FROM commands').fetchone()[0],0)
    def open(self,db=None,n=0):
        db=db or self.db;return db.open(rid(),{'opening':n})['shift']
    def sale_data(self,shift,qty=1000,p=None,cash=None):
        p=p or self.p;total=amount(p['price'],qty)
        return {'shift':shift,'items':[{'id':p['id'],'qty':qty,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':total}],'cashReceived':total if cash is None else cash}
    def test_zero_stock_no_block_and_exact_rounding(self):
        s=self.open();r=self.db.sale(rid(),self.sale_data(s,2200));self.assertEqual(r['total'],550);self.assertEqual(r['warnings'][0]['stock'],-2200)
        self.assertEqual(self.db.catalog('7890003')[0]['stock'],-2200)
        self.assertEqual(amount(199,333),66)
    def test_idempotent_replay_and_conflicting_key(self):
        s=self.open();key=rid();d=self.sale_data(s);a=self.db.sale(key,d);self.assertEqual(a,self.db.sale(key,d))
        with self.assertRaises(RuleError):self.db.sale(key,self.sale_data(s,2000))
        self.assertEqual(self.db.state()['current']['sales'],1)
        with self.db.connect() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM movements WHERE source='sale'").fetchone()[0],1)
            self.assertEqual(c.execute("SELECT count(*) FROM outbox WHERE kind='anna.gc.sale.v1'").fetchone()[0],1)
    def test_rollback_mixed_wrong_amount(self):
        s=self.open();d=self.sale_data(s);d['payments'][0]['amount']=249
        with self.assertRaises(RuleError):self.db.sale(rid(),d)
        self.assertEqual(self.db.state()['current']['sales'],0);self.assertEqual(self.db.catalog('7890003')[0]['stock'],0)
    def test_sql_rollback_after_mid_sale_fault(self):
        s=self.open()
        with self.db.connect() as c:c.execute("CREATE TRIGGER fault BEFORE INSERT ON payments BEGIN SELECT RAISE(ABORT,'fixture fault'); END")
        with self.assertRaises(sqlite3.IntegrityError):self.db.sale(rid(),self.sale_data(s))
        self.assertEqual(self.db.state()['current']['sales'],0)
        self.assertEqual(self.db.catalog('7890003')[0]['stock'],0)
        with self.db.connect() as c:self.assertEqual(c.execute("SELECT count(*) FROM outbox WHERE kind='anna.gc.sale.v1'").fetchone()[0],0)
    def test_partial_close_and_reopen_persists(self):
        s=self.open(n=10000);self.db.sale(rid(),self.sale_data(s,2000,cash=1000))
        self.db.cash(rid(),{'shift':s,'delta':1000,'reason':'Troco'});self.db.cash(rid(),{'shift':s,'delta':-2000,'reason':'Sangria'})
        partial=self.db.state()['current'];self.assertEqual(partial['expected'],9500);self.assertIsNone(partial['closedAt'])
        r=self.db.close(rid(),{'shift':s,'counted':9400});self.assertEqual(r['difference'],-100)
        again=Database(self.path);again.initialize(seed=True);self.assertIsNone(again.state()['current']);self.assertEqual(again.state()['last']['difference'],-100)
        self.assertEqual(again.catalog('7890003')[0]['stock'],-2000)
    def test_second_open_denied_and_closed_sale_denied(self):
        s=self.open()
        with self.assertRaises(RuleError):self.open()
        self.db.close(rid(),{'shift':s,'counted':0})
        with self.assertRaises(RuleError):self.db.sale(rid(),self.sale_data(s))
        self.assertNotEqual(s,self.open())
    def test_manual_electronic_no_cash_and_split(self):
        s=self.open(n=1000);d=self.sale_data(s,2000);d['payments']=[{'method':'pix_manual','amount':300},{'method':'dinheiro','amount':200}];d['cashReceived']=500
        r=self.db.sale(rid(),d);self.assertEqual(r['change'],300);self.assertEqual(self.db.state()['current']['expected'],1200);self.assertEqual(r['fiscalStatus'],'not_issued')
        d['payments']=[{'method':'pix_manual','amount':500}]
        with self.assertRaises(RuleError):self.db.sale(rid(),d)
    def test_price_revision_history_and_stale_quote(self):
        s=self.open();data=self.sale_data(s)
        r=self.db.sale(rid(),data)
        p=self.db.save_product(rid(),{'id':self.p['id'],'revision':1,'sku':self.p['sku'],'name':self.p['name'],'cost':100,'price':300})
        self.assertEqual(p['revision'],2)
        with self.assertRaises(RuleError):self.db.sale(rid(),data)
        with self.db.connect() as c:
            self.assertEqual(c.execute('SELECT unit_price FROM sale_items WHERE sale=?',(r['id'],)).fetchone()[0],250)
            self.assertEqual(c.execute('SELECT count(*) FROM price_history WHERE product=?',(p['id'],)).fetchone()[0],2)
        self.assertEqual(price_by_percent(1000,3000,'markup'),1300);self.assertEqual(price_by_percent(1000,3000,'margin'),1429)
    def test_stock_adjustment_requires_reason(self):
        with self.assertRaises(RuleError):self.db.adjust(rid(),{'id':self.p['id'],'delta':1000,'reason':''})
        self.assertEqual(self.db.adjust(rid(),{'id':self.p['id'],'delta':500,'reason':'Contagem'})['stock'],500)
    def test_cross_store_blocks_product_customer_and_shift(self):
        other=Database(self.path,org='outro',store='outra');other.initialize(seed=True);s=self.open(other);p=other.catalog('7890003')[0]
        with self.assertRaises(RuleError):other.sale(rid(),self.sale_data(s))
        foreign_customer=self.db.save_customer(rid(),{'name':'Pessoa fictícia'})
        d=self.sale_data(s,p=p);d['customer']=foreign_customer['id']
        with self.assertRaises(RuleError):other.sale(rid(),d)
        self.assertEqual(other.state()['current']['sales'],0)
    def test_concurrent_two_terminals_negative_stock_atomic(self):
        d2=Database(self.path,terminal='PDV-02',operator='operador2');s1=self.open();s2=self.open(d2)
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            a=pool.submit(self.db.sale,rid(),self.sale_data(s1));b=pool.submit(d2.sale,rid(),self.sale_data(s2))
            self.assertEqual(a.result()['total']+b.result()['total'],500)
        self.assertEqual(self.db.catalog('7890003')[0]['stock'],-2000)
        self.assertEqual(self.db.state()['current']['sales'],1);self.assertEqual(d2.state()['current']['sales'],1)
    def test_wrong_database_rejected(self):
        f=pathlib.Path(self.tmp.name)/'other.db'
        with closing(sqlite3.connect(f)) as c:
            with c:c.execute('CREATE TABLE other_table(a int)')
        with self.assertRaises(RuleError):Database(f).initialize()
        with closing(sqlite3.connect(f)) as c:self.assertEqual(c.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall(),[('other_table',)])
    def test_beauty_draft_preview_and_financial_noop(self):
        d={'schema':'anna.commercial.attendance-draft.v1','source':'anna-barber','organizationId':ORG,'unitId':STORE,'idempotencyKey':'anna-barber:fiction:1','items':[{'title':'Corte','quantity':1,'unitPriceCents':3000}],'totalCents':3000,'currency':'BRL','status':'draft_only','paymentStatus':'not_registered','fiscalStatus':'not_issued'}
        self.assertEqual(self.db.import_draft_preview(d)['status'],'preview_only')
        with self.assertRaises(RuleError):self.db.import_draft_preview({**d,'organizationId':'other'})
        with self.db.connect() as c:self.assertEqual(c.execute('SELECT count(*) FROM sales').fetchone()[0],0)
    def test_input_type_strict(self):
        for bad in [True,1.2,'100',-1]:
            with self.assertRaises(RuleError):self.db.open(rid(),{'opening':bad})
if __name__=='__main__':unittest.main()
