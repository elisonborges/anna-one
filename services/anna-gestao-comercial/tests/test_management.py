import tempfile,pathlib,sys,sqlite3,unittest,uuid,base64,struct,zlib
from datetime import datetime,timezone,timedelta
from contextlib import closing
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from core import Database,RuleError,SCHEMA,VERSION,ORG,STORE
rid=lambda:str(uuid.uuid4())
class Management(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.path=pathlib.Path(self.tmp.name)/'test.db';self.db=Database(self.path);self.db.initialize(seed=True)
        self.p=self.db.catalog('7890003')[0];self.day=datetime.now(timezone(timedelta(hours=-3))).date().isoformat()
    def tearDown(self):self.tmp.cleanup()
    def purchase(self,qty=2000,cost=125,document='',update=True,p=None):
        p=p or self.p;return {'supplier':'Fornecedor fictício','document':document,'items':[{'id':p['id'],'qty':qty,'unitCost':cost,'revision':p['revision'],'updateCost':update}]}
    def sale(self,db=None,product=None,method='dinheiro'):
        db=db or self.db;product=product or db.catalog('7890003')[0];s=db.state()['current'] or db.open(rid(),{'opening':0})
        return db.sale(rid(),{'shift':s['shift'],'items':[{'id':product['id'],'qty':1000,'revision':product['revision']}],'payments':[{'method':method,'amount':product['price']}],'cashReceived':product['price'] if method=='dinheiro' else 0})
    def test_brand_per_store_persistence_and_integrity(self):
        def chunk(t,d):return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d))
        raw=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',1,1,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(b'\x00\xff\x00\x00\xff'))+chunk(b'IEND',b'')
        logo='data:image/png;base64,'+base64.b64encode(raw).decode()
        before=self.sale();key=rid();d={'name':'Mercado fictício','logo':logo}
        self.assertEqual(self.db.save_brand(key,d),self.db.save_brand(key,d))
        again=Database(self.path);again.initialize();self.assertEqual(again.state()['store'],'Mercado fictício');self.assertEqual(again.state()['storeLogo'],logo)
        other=Database(self.path,org='other',store='other');other.initialize();self.assertEqual(other.state()['store'],'Loja fictícia');self.assertIsNone(other.state()['storeLogo'])
        oversized=raw[:33]+chunk(b'IDAT',zlib.compress(b'\x00'*10000))+chunk(b'IEND',b'')
        bad_pixels='data:image/png;base64,'+base64.b64encode(oversized).decode()
        for bad in [bad_pixels,'https://example.com/a.png','data:image/svg+xml;base64,AAAA',logo[:-5], 'data:image/png;base64,'+'A'*60001]:
            with self.assertRaises(RuleError):again.save_brand(rid(),{'name':'Não salvar','logo':bad})
        self.assertEqual(again.state()['store'],'Mercado fictício');self.assertEqual(again.state()['current']['gross'],before['total'])
        again.save_brand(rid(),{'name':'Loja atualizada','logo':None});self.assertIsNone(again.state()['storeLogo']);self.assertEqual(again.state()['store'],'Loja atualizada')
    def test_purchase_no_nf_updates_cost_not_price_and_history(self):
        old=self.sale();r=self.db.purchase(rid(),self.purchase())
        self.assertEqual(r['total'],250);self.assertEqual(r['items'][0]['stock'],1000);self.assertIsNone(r['document'])
        p=self.db.catalog('7890003')[0];self.assertEqual(p['cost'],125);self.assertEqual(p['price'],250);self.assertEqual(p['revision'],2)
        with self.db.connect() as c:self.assertEqual(c.execute('SELECT unit_cost FROM sale_items WHERE sale=?',(old['id'],)).fetchone()[0],100)
        self.assertEqual(len(self.db.purchase_history(self.day,self.day)),1)
    def test_purchase_idempotence_and_document_duplicate(self):
        key=rid();data=self.purchase(document='NF 001');r=self.db.purchase(key,data);self.assertEqual(r,self.db.purchase(key,data))
        with self.assertRaises(RuleError):self.db.purchase(rid(),{**data,'document':' nf 001 '})
        self.assertEqual(self.db.catalog('7890003')[0]['stock'],2000)
        with self.db.connect() as c:self.assertEqual(c.execute("SELECT count(*) FROM outbox WHERE kind='anna.gc.purchase.v1'").fetchone()[0],1)
    def test_purchase_multiple_items_and_atomic_rollback(self):
        p2=self.db.catalog('7890001')[0];data=self.purchase(update=False);data['items'].append({'id':p2['id'],'qty':1000,'unitCost':500,'revision':p2['revision'],'updateCost':False})
        with self.db.connect() as c:c.execute("CREATE TRIGGER purchase_fault BEFORE INSERT ON movements WHEN NEW.source='purchase' AND NEW.line=2 BEGIN SELECT RAISE(ABORT,'test'); END")
        with self.assertRaises(sqlite3.IntegrityError):self.db.purchase(rid(),data)
        self.assertEqual(self.db.catalog('7890003')[0]['stock'],0)
        self.assertEqual(self.db.purchase_history(self.day,self.day),[])
    def test_price_markup_margin_validation(self):
        data={'sku':'NEW','name':'Produto fictício','cost':1000,'price':1429,'pricingMode':'margin','percentBps':3000}
        self.assertEqual(self.db.save_product(rid(),data)['price'],1429)
        with self.assertRaises(RuleError):self.db.save_product(rid(),{**data,'sku':'BAD','price':1400})
    def test_report_by_terminal_operator_product_cost_and_scope(self):
        self.sale();self.db.purchase(rid(),self.purchase(cost=150));self.sale(method='pix_manual')
        d2=Database(self.path,terminal='PDV-02',operator='outro-op');d2.initialize();self.sale(d2)
        other=Database(self.path,org='outra-org',store='outra-loja');other.initialize(seed=True);self.sale(other)
        r=self.db.sales_report(self.day,self.day)
        self.assertEqual((r['sales'],r['gross'],r['cost'],r['grossMargin']),(3,750,400,350))
        self.assertEqual(r['methods']['pix_manual'],250);self.assertEqual(r['products'][0]['qty'],3000)
        self.assertEqual(self.db.sales_report(self.day,self.day,'PDV-02','outro-op')['sales'],1)
        self.assertEqual(r['negativeStock'][0]['stock'],-1000)
    def test_reject_invalid_report_dates(self):
        for a,b in [('2026-02-30','2026-03-01'),('2026-01-01','2026-02-01'),('2026-02-01','2026-01-01')]:
            with self.assertRaises(RuleError):self.db.sales_report(a,b)
    def test_v1_migration_consistent_backup_and_preserves_sale_and_instance(self):
        # Create exact old schema and use legacy DB methods without calling v2 initialize.
        f=pathlib.Path(self.tmp.name)/'legacy.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.execute('PRAGMA journal_mode=WAL');c.executescript(SCHEMA);c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v1')");c.execute("INSERT INTO meta VALUES('instance','old-instance')");c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Loja fictícia'));c.execute("INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)",(ORG,STORE,'legacy','LEG','Legado',100,200,1));c.commit()
        old=Database(f);product=old.catalog('LEG')[0];self.sale(old,product)
        old.initialize();state=old.state();self.assertEqual(state['instance'],'old-instance');self.assertEqual(state['current']['gross'],200);self.assertEqual(old.catalog('LEG')[0]['stock'],-1000)
        copies=list(f.parent.glob('legacy.sqlite.pre-v020-*.sqlite'));self.assertEqual(len(copies),1)
        with closing(sqlite3.connect(copies[0])) as c:
            self.assertEqual(c.execute("SELECT value FROM meta WHERE key='format'").fetchone()[0],'anna-gc-pilot-v1')
            self.assertEqual(c.execute('SELECT count(*) FROM sales').fetchone()[0],1)
            self.assertEqual(c.execute('PRAGMA integrity_check').fetchone()[0],'ok')
        old.initialize();self.assertEqual(len(list(f.parent.glob('legacy.sqlite.pre-v020-*.sqlite'))),1)
        r=old.purchase(rid(),self.purchase(p=old.catalog('LEG')[0]));self.assertEqual(r['items'][0]['stock'],1000)
if __name__=='__main__':unittest.main()
