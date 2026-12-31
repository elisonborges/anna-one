import tempfile,pathlib,sys,sqlite3,unittest,uuid,base64,struct,zlib
from datetime import datetime,timezone,timedelta
from contextlib import closing
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from core import Database,RuleError,SCHEMA,SCHEMA_V2,SCHEMA_V3,SCHEMA_V5,SCHEMA_V6,SCHEMA_V7,SCHEMA_V8,SCHEMA_V9,SCHEMA_V10,SCHEMA_V11,SCHEMA_V12,SCHEMA_V13,SCHEMA_V14,SCHEMA_V15,VERSION,ORG,STORE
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
    def test_fiscal_profile_is_optional_scoped_audited_and_not_issuance(self):
        pid=self.p['id'];before=self.db.fiscal_profile(pid);self.assertEqual(before['status'],'pendente');self.assertFalse(before['canIssue'])
        data={'product':pid,'revision':0,'ncm':'12345678','cest':'','gtin':'12345670','origin':'0'}
        key=rid();saved=self.db.save_fiscal_profile(key,data);self.assertEqual(saved['status'],'informado');self.assertFalse(saved['fiscalValidated']);self.assertFalse(saved['canIssue'])
        self.assertEqual(self.db.save_fiscal_profile(key,data),saved);self.assertEqual(Database(self.path).fiscal_profile(pid),saved)
        for bad in ({'revision':0},{'revision':1,'ncm':'123'},{'revision':1,'cest':'1234'},{'revision':1,'gtin':'12345671'},{'revision':1,'origin':'9'}):
            with self.assertRaises(RuleError):self.db.save_fiscal_profile(rid(),{**data,**bad})
        self.assertEqual(self.db.fiscal_profile(pid),saved)
        self.assertEqual(self.db.catalog('7890003')[0],self.p)
        result=self.sale();self.assertEqual(result['total'],self.p['price'])
        other=Database(self.path,org='other',store='other');other.initialize()
        with self.assertRaises(RuleError):other.fiscal_profile(pid)
        p=self.db.catalog('7890003')[0];self.db.save_product(rid(),{'id':pid,'revision':p['revision'],'sku':p['sku'],'name':'Água fictícia alterada','cost':p['cost'],'price':p['price'],'unit':'un'})
        self.assertTrue(self.db.fiscal_profile(pid)['stale']);self.assertEqual(self.db.fiscal_profile(pid)['status'],'pendente')
        self.assertEqual(self.db.save_fiscal_profile(rid(),{**data,'revision':1})['status'],'informado')
        with closing(sqlite3.connect(self.path)) as c:self.assertEqual(c.execute("SELECT count(*) FROM audit WHERE kind='fiscal-profile'").fetchone()[0],2)
    def test_fiscal_overview_counts_filter_scope_and_limit(self):
        pid=self.p['id'];r=self.db.fiscal_overview();self.assertEqual(r['counts'],{'total':3,'pendente':3,'informado':0,'revisao':0})
        self.db.save_fiscal_profile(rid(),{'product':pid,'revision':0,'ncm':'12345678','cest':'','gtin':'','origin':'0'})
        informed=self.db.fiscal_overview(status='informado');self.assertEqual(informed['matched'],1);self.assertEqual(informed['rows'][0]['id'],pid);self.assertFalse(informed['canIssue'])
        p=self.db.catalog('7890003')[0];self.db.save_product(rid(),{'id':pid,'revision':p['revision'],'sku':p['sku'],'name':'Água alterada','cost':p['cost'],'price':p['price'],'unit':'un'})
        review=self.db.fiscal_overview('7890003','revisao');self.assertEqual(review['matched'],1);self.assertEqual(review['counts']['revisao'],1)
        other=Database(self.path,org='other',store='other');other.initialize(seed=True);self.assertEqual(other.fiscal_overview()['counts']['informado'],0)
        for i in range(201):self.db.save_product(rid(),{'sku':'S'+str(i),'name':'Sintético '+str(i),'cost':100,'price':150,'unit':'un'})
        large=self.db.fiscal_overview('sintético');self.assertEqual(large['matched'],201);self.assertEqual(len(large['rows']),200);self.assertTrue(large['truncated']);self.assertEqual(large['counts']['total'],204)
    def test_segment_preference_is_scoped_and_does_not_change_sale_rules(self):
        self.assertEqual(self.db.store_segment(),{'segment':'general'})
        key=rid();self.assertEqual(self.db.save_store_segment(key,{'segment':'pharmacy'}),{'segment':'pharmacy'})
        self.assertEqual(self.db.save_store_segment(key,{'segment':'pharmacy'}),{'segment':'pharmacy'})
        with self.assertRaises(RuleError):self.db.save_store_segment(key,{'segment':'market'})
        with self.assertRaises(RuleError):self.db.save_store_segment(rid(),{'segment':'unknown'})
        self.assertEqual(Database(self.path).store_segment(),{'segment':'pharmacy'})
        other=Database(self.path,org='other',store='other');other.initialize();self.assertEqual(other.store_segment(),{'segment':'general'})
        self.assertEqual(self.sale()['total'],self.p['price']);self.assertEqual(self.db.catalog('7890003')[0]['stock'],-1000)
        with closing(sqlite3.connect(self.path)) as c:self.assertEqual(c.execute("SELECT count(*) FROM audit WHERE kind='store-segment'").fetchone()[0],1)
    def test_weight_label_profile_is_scoped_validated_and_persistent(self):
        self.assertFalse(self.db.weight_label_profile()['enabled'])
        p={'enabled':True,'prefix':'23','pluLength':6,'gramsPerUnit':1};key=rid()
        self.assertEqual(self.db.save_weight_label(key,p),p);self.assertEqual(self.db.save_weight_label(key,p),p)
        self.assertEqual(Database(self.path).weight_label_profile(),p)
        other=Database(self.path,org='other',store='other');other.initialize();self.assertFalse(other.weight_label_profile()['enabled'])
        for change in ({'prefix':'31'},{'pluLength':True},{'gramsPerUnit':3},{'enabled':'true'}):
            with self.assertRaises(RuleError):self.db.save_weight_label(rid(),{**p,**change})
        self.assertEqual(self.db.weight_label_profile(),p)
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
    def test_nfe_full_key_unique_even_when_supplier_name_changes(self):
        key='1'*44
        d=self.purchase(document=key,update=False)
        self.db.purchase(rid(),d)
        with self.assertRaises(RuleError):self.db.purchase(rid(),{**d,'supplier':'Nome diferente'})
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],2000)
        # A pre-v0.2.7 manually stored key also blocks duplicate entry across supplier names.
        legacy='2'*44;old=self.db.purchase(rid(),self.purchase(document=legacy,update=False))
        with self.db.connect() as c:c.execute("UPDATE purchases SET doc_key=? WHERE id=?",('fornecedor fictício|'+legacy,old['id']))
        with self.assertRaises(RuleError):self.db.purchase(rid(),{**d,'document':legacy,'supplier':'Outro fornecedor'})
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],4000)
        other=Database(self.path,org='other',store='other');other.initialize(seed=True)
        other.purchase(rid(),self.purchase(document=key,update=False,p=other.catalog('7890003')[0]))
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
    def count_data(self,db=None,p=None,counted=0,reason='Conferência fictícia'):
        db=db or self.db;p=p or self.p;s=db.stock_snapshot(p['id'])
        return {'id':p['id'],'expected':s['stock'],'stockVersion':s['stockVersion'],'revision':s['revision'],'counted':counted,'reason':reason}
    def test_stock_count_negative_and_exact_idempotent_history(self):
        sale=self.sale();d=self.count_data(counted=2500);key=rid()
        r=self.db.count_stock(key,d);self.assertEqual(r,self.db.count_stock(key,d))
        self.assertEqual((r['expected'],r['counted'],r['delta']),(-1000,2500,3500))
        version=self.db.stock_snapshot(self.p['id'])['stockVersion']
        exact=self.db.count_stock(rid(),self.count_data(counted=2500))
        self.assertEqual(exact['delta'],0);self.assertEqual(self.db.stock_snapshot(self.p['id'])['stockVersion'],version)
        history=self.db.stock_history(self.day,self.day,self.p['id'])
        self.assertEqual(len(history['rows']),3);self.assertFalse(history['truncated'])
        counts=self.db.stock_history(self.day,self.day,self.p['id'],'count')['rows']
        self.assertCountEqual([x['delta'] for x in counts],[3500,0]);self.assertTrue(all(x['operator']=='operador-piloto' for x in counts))
        self.assertEqual(self.db.state()['current']['gross'],sale['total'])
        self.assertEqual(self.db.sales_report(self.day,self.day)['sales'],1)
        restart=Database(self.path);restart.initialize();self.assertEqual(restart.stock_snapshot(self.p['id'])['stock'],2500)
    def test_stock_concurrent_net_zero_revision_and_scope(self):
        stale=self.count_data(counted=1000)
        other=Database(self.path,terminal='PDV-02',operator='outro-op');other.initialize()
        other.adjust(rid(),{'id':self.p['id'],'delta':1000,'reason':'Entrada'})
        other.adjust(rid(),{'id':self.p['id'],'delta':-1000,'reason':'Saída'})
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],0)
        with self.assertRaises(RuleError):self.db.count_stock(rid(),stale)
        stale=self.count_data(counted=1000);p=self.db.catalog('7890003')[0]
        self.db.save_product(rid(),{**p,'name':'Água 500 ml nova'})
        with self.assertRaises(RuleError):self.db.count_stock(rid(),stale)
        foreign=Database(self.path,org='another',store='another');foreign.initialize(seed=True)
        with self.assertRaises(RuleError):foreign.stock_snapshot(self.p['id'])
        with self.assertRaises(RuleError):foreign.count_stock(rid(),self.count_data())
        self.assertEqual(foreign.stock_history(self.day,self.day,kind='count')['rows'],[])
        for invalid in [-1,1000000001,True,1.5]:
            with self.assertRaises(RuleError):self.db.count_stock(rid(),self.count_data(counted=invalid))
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],0)
    def test_stock_count_atomic_rollback_and_history_limits(self):
        with self.db.connect() as c:c.execute("CREATE TRIGGER count_fault BEFORE INSERT ON movements WHEN NEW.source='count' BEGIN SELECT RAISE(ABORT,'test'); END")
        with self.assertRaises(sqlite3.IntegrityError):self.db.count_stock(rid(),self.count_data(counted=1000))
        self.assertEqual(self.db.stock_history(self.day,self.day,self.p['id'],'count')['rows'],[])
        with self.db.connect() as c:c.execute('DROP TRIGGER count_fault')
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],0)
        for _ in range(201):self.db.count_stock(rid(),self.count_data())
        r=self.db.stock_history(self.day,self.day,self.p['id'],'count');self.assertEqual(len(r['rows']),200);self.assertTrue(r['truncated'])
        with self.assertRaises(RuleError):self.db.stock_history(self.day,self.day,kind='unknown')
    def test_v2_to_v3_backup_preserves_brand_sales_purchase_and_ledger(self):
        f=pathlib.Path(self.tmp.name)/'v2.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.execute('PRAGMA journal_mode=WAL');c.executescript(SCHEMA+SCHEMA_V2)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v2')");c.execute("INSERT INTO meta VALUES('instance','old-v2')")
            c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.execute("INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)",(ORG,STORE,'legacy','LEG','Legado',100,200,1));c.commit()
        db=Database(f);product=db.catalog('LEG')[0];self.sale(db,product);db.purchase(rid(),self.purchase(p=product,update=False,document='NF-TESTE'))
        db.initialize();self.assertEqual(db.state()['instance'],'old-v2');self.assertEqual(db.state()['store'],'Mercado fictício');self.assertEqual(db.state()['current']['gross'],200)
        self.assertEqual(db.stock_snapshot('legacy')['stock'],1000);self.assertEqual(len(db.purchase_history(self.day,self.day)),1)
        copies=list(f.parent.glob('v2.sqlite.pre-v024-*.sqlite'));self.assertEqual(len(copies),1)
        with closing(sqlite3.connect(copies[0])) as c:
            self.assertEqual(c.execute("SELECT value FROM meta WHERE key='format'").fetchone()[0],'anna-gc-pilot-v2')
            self.assertEqual(c.execute('SELECT count(*) FROM movements').fetchone()[0],2)
            self.assertEqual(c.execute('PRAGMA integrity_check').fetchone()[0],'ok')
        db.initialize();self.assertEqual(len(list(f.parent.glob('v2.sqlite.pre-v024-*.sqlite'))),1)
        with db.connect() as c:self.assertEqual(c.execute("SELECT value FROM meta WHERE key='format'").fetchone()[0],'anna-gc-pilot-v18')
    def test_weighted_product_sale_purchase_stock_report_and_unit_lock(self):
        p=self.db.save_product(rid(),{'sku':'PESO','name':'Banana a granel','cost':450,'price':1990,'unit':'kg'})
        self.assertEqual(p['unit'],'kg');self.assertEqual(self.db.catalog('PESO')[0]['unit'],'kg')
        self.assertEqual(self.db.catalog('7890001')[0]['unit'],'un') # packaged item
        sh=self.db.open(rid(),{'opening':0})
        data={'shift':sh['shift'],'items':[{'id':p['id'],'qty':750,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':1493}],'cashReceived':2000}
        key=rid();r=self.db.sale(key,data);self.assertEqual(r,self.db.sale(key,data))
        self.assertEqual((r['total'],r['change'],r['items'][0]['unit']),(1493,507,'kg'))
        self.assertEqual(self.db.stock_snapshot(p['id'])['stock'],-750)
        self.assertEqual(self.db.stock_history(self.day,self.day,p['id'],'sale')['rows'][0]['unit'],'kg')
        with self.assertRaises(RuleError):self.db.save_product(rid(),{**p,'unit':'un'})
        b=self.db.purchase(rid(),self.purchase(qty=1500,cost=450,update=False,p=p))
        self.assertEqual((b['total'],b['items'][0]['stock'],b['items'][0]['unit']),(675,750,'kg'))
        report=self.db.sales_report(self.day,self.day)
        self.assertEqual((report['gross'],report['products'][0]['qty'],report['products'][0]['unit']),(1493,750,'kg'))
        self.assertEqual(report['cost'],338)
        self.assertEqual(self.db.count_stock(rid(),self.count_data(p=p,counted=625))['delta'],-125)
        self.assertEqual(self.db.stock_snapshot(p['id'])['unit'],'kg')
        restarted=Database(self.path);restarted.initialize();self.assertEqual(restarted.catalog('PESO')[0]['unit'],'kg')
    def test_unit_change_only_before_history_and_invalid_unit(self):
        p=self.db.save_product(rid(),{'sku':'SEM','name':'Produto fictício','cost':100,'price':200})
        kg=self.db.save_product(rid(),{**p,'unit':'kg'});self.assertEqual(kg['unit'],'kg')
        self.db.count_stock(rid(),self.count_data(p=kg,counted=0))
        with self.assertRaises(RuleError):self.db.save_product(rid(),{**kg,'unit':'un'})
        with self.assertRaises(RuleError):self.db.save_product(rid(),{'sku':'BAD','name':'Inválido','cost':100,'price':200,'unit':'ton'})
        self.assertEqual(self.db.catalog('BAD'),[])
    def test_v3_to_v4_migration_retains_counts_and_existing_units(self):
        f=pathlib.Path(self.tmp.name)/'old-v3.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v3')");c.execute("INSERT INTO meta VALUES('instance','old-v3')")
            c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.execute("INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)",(ORG,STORE,'legacy','LEG','Legado',100,200,1));c.commit()
        db=Database(f);prod=db.catalog('LEG')[0]
        self.sale(db,prod);db.count_stock(rid(),self.count_data(db,prod,counted=2000))
        db.initialize();self.assertEqual(db.state()['instance'],'old-v3');self.assertEqual(db.stock_snapshot('legacy')['stock'],2000);self.assertEqual(db.stock_snapshot('legacy')['unit'],'un')
        self.assertEqual(len(db.stock_history(self.day,self.day,'legacy')['rows']),2)
        copies=list(f.parent.glob('old-v3.sqlite.pre-v025-*.sqlite'));self.assertEqual(len(copies),1)
        with closing(sqlite3.connect(copies[0])) as c:
            self.assertEqual(c.execute("SELECT value FROM meta WHERE key='format'").fetchone()[0],'anna-gc-pilot-v3')
            self.assertEqual(c.execute('SELECT count(*) FROM stock_counts').fetchone()[0],1)
            self.assertEqual(c.execute('PRAGMA integrity_check').fetchone()[0],'ok')
        db.initialize();self.assertEqual(len(list(f.parent.glob('old-v3.sqlite.pre-v025-*.sqlite'))),1)
    def return_data(self,sale,qty=1000,restock=True,db=None,method='dinheiro',total=250):
        db=db or self.db;detail=db.sale_detail(sale['id'])
        return {'sale':sale['id'],'shift':db.state()['current']['shift'],'returnVersion':detail['returnVersion'],'creditVersion':detail['creditVersion'],'expectedTotal':total,'reason':'Devolução fictícia','items':[{'line':1,'qty':qty,'restock':restock}],'payments':[{'method':method,'amount':total}] if total else []}
    def test_return_full_preserves_sale_replenishes_stock_and_cash(self):
        sale=self.sale();self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],-1000)
        data=self.return_data(sale);key=rid();r=self.db.return_sale(key,data);self.assertEqual(r,self.db.return_sale(key,data))
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],0);self.assertEqual(self.db.sale_detail(sale['id'])['items'][0]['returned'],1000)
        report=self.db.state()['current'];self.assertEqual((report['sales'],report['gross'],report['refunded'],report['net'],report['expected']),(1,250,250,0,0))
        with self.assertRaises(RuleError):self.db.return_sale(rid(),{**data,'returnVersion':1})
        self.assertEqual(len(self.db.stock_history(self.day,self.day,self.p['id'],'return')['rows']),1)
        sales=self.db.sales_history(self.day,self.day,sale['id'][:8]);self.assertEqual(sales['rows'][0]['refunded'],250)
        with self.db.connect() as c:self.assertEqual(c.execute('SELECT count(*) FROM sales').fetchone()[0],1)
    def test_return_weight_rounding_and_non_restock_cost(self):
        p=self.db.save_product(rid(),{'sku':'PESO','name':'Banana','cost':450,'price':1990,'unit':'kg'})
        sh=self.db.open(rid(),{'opening':0})
        sale=self.db.sale(rid(),{'shift':sh['shift'],'items':[{'id':p['id'],'qty':750,'revision':p['revision']}],'payments':[{'method':'pix_manual','amount':1493}],'cashReceived':0})
        d=self.return_data(sale,qty=375,restock=True,method='pix_manual',total=746)
        self.db.return_sale(rid(),d)
        d2=self.return_data(sale,qty=375,restock=False,method='pix_manual',total=747)
        self.db.return_sale(rid(),d2)
        self.assertEqual(self.db.stock_snapshot(p['id'])['stock'],-375)
        report=self.db.sales_report(self.day,self.day);self.assertEqual((report['gross'],report['refunded'],report['net'],report['returnedCost'],report['netCost'],report['netMargin']),(1493,1493,0,169,169,-169))
        self.assertEqual(self.db.sale_detail(sale['id'])['remainingPayments']['pix_manual'],0)
    def test_return_new_shift_cash_and_original_closed_shift_unchanged(self):
        sale=self.sale();old=self.db.close(rid(),{'shift':sale['shift'],'counted':250})
        shift=self.db.open(rid(),{'opening':0})
        data=self.return_data(sale)
        with self.assertRaises(RuleError):self.db.return_sale(rid(),data)
        self.db.cash(rid(),{'shift':shift['shift'],'delta':250,'reason':'Suprimento'})
        self.db.return_sale(rid(),data)
        self.assertEqual(self.db.state()['current']['expected'],0)
        self.assertEqual(self.db.state()['last'],old)
        self.assertEqual(self.db.sales_report(self.day,self.day)['refunded'],250)
    def test_return_mixed_methods_version_scope_and_rollback(self):
        p=self.p;sh=self.db.open(rid(),{'opening':0})
        sale=self.db.sale(rid(),{'shift':sh['shift'],'items':[{'id':p['id'],'qty':2000,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':200},{'method':'debito_manual','amount':300}],'cashReceived':200})
        data=self.return_data(sale,qty=1000,total=250)
        with self.assertRaises(RuleError):self.db.return_sale(rid(),data) # exceeds original cash
        data['payments']=[{'method':'dinheiro','amount':200},{'method':'debito_manual','amount':50}]
        with self.db.connect() as c:c.execute("CREATE TRIGGER return_fault BEFORE INSERT ON movements WHEN NEW.source='return' BEGIN SELECT RAISE(ABORT,'test'); END")
        with self.assertRaises(sqlite3.IntegrityError):self.db.return_sale(rid(),data)
        self.assertEqual(self.db.sale_detail(sale['id'])['returns'],[])
        self.assertEqual(self.db.stock_snapshot(p['id'])['stock'],-2000)
        with self.db.connect() as c:c.execute('DROP TRIGGER return_fault')
        self.db.return_sale(rid(),data)
        with self.assertRaises(RuleError):self.db.return_sale(rid(),data)
        self.assertEqual(self.db.sale_detail(sale['id'])['remainingPayments'],{'dinheiro':0,'debito_manual':250})
        other=Database(self.path,org='other',store='other');other.initialize(seed=True)
        with self.assertRaises(RuleError):other.sale_detail(sale['id'])
        self.assertEqual(other.sales_history(self.day,self.day)['rows'],[])
    def test_v4_backup_and_return_migration(self):
        f=pathlib.Path(self.tmp.name)/'v4.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3);c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v4')");c.execute("INSERT INTO meta VALUES('instance','old-v4')")
            c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.execute("INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)",(ORG,STORE,'legacy','LEG','Legado',100,250,1));c.commit()
        db=Database(f);sale=self.sale(db,db.catalog('LEG')[0]);db.initialize()
        self.assertEqual(db.state()['instance'],'old-v4')
        copies=list(f.parent.glob('v4.sqlite.pre-v026-*.sqlite'));self.assertEqual(len(copies),1)
        with closing(sqlite3.connect(copies[0])) as c:
            self.assertEqual(c.execute("SELECT value FROM meta WHERE key='format'").fetchone()[0],'anna-gc-pilot-v4');self.assertEqual(c.execute('SELECT count(*) FROM sales').fetchone()[0],1)
        db.return_sale(rid(),self.return_data(sale,db=db));self.assertEqual(db.stock_snapshot('legacy')['stock'],0)
    def save_demo_quote(self,db=None,p=None):
        db=db or self.db;p=p or self.p
        return db.save_quote(rid(),{'customer':'Cliente fictício','days':7,'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}]})
    def test_quote_no_stock_cash_then_convert_once(self):
        q=self.save_demo_quote();self.assertIsNone(self.db.state()['current']);self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],0)
        self.assertEqual(self.db.quote_detail(q['id'])['status'],'open')
        sh=self.db.open(rid(),{'opening':0});d={'shift':sh['shift'],'quote':q['id'],'items':[{'id':self.p['id'],'qty':1000,'revision':self.p['revision']}],'payments':[{'method':'dinheiro','amount':250}],'cashReceived':250}
        key=rid();sale=self.db.sale(key,d);self.assertEqual(sale,self.db.sale(key,d));self.assertEqual(sale['quote'],q['id'])
        self.assertEqual(self.db.quote_detail(q['id'])['sale'],sale['id']);self.assertEqual(self.db.quote_detail(q['id'])['status'],'converted')
        with self.assertRaises(RuleError):self.db.sale(rid(),d)
        with self.assertRaises(RuleError):self.db.cancel_quote(rid(),{'quote':q['id'],'reason':'Teste'})
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],-1000)
        self.assertEqual(self.db.quote_history(self.day,self.day,q['id'][:8])['rows'][0]['status'],'converted')
    def test_quote_cancel_stale_expired_scope_and_exact_items(self):
        old=self.save_demo_quote();cancel=self.save_demo_quote()
        self.db.cancel_quote(rid(),{'quote':cancel['id'],'reason':'Cliente desistiu'})
        self.assertEqual(self.db.quote_detail(cancel['id'])['status'],'cancelled')
        q=self.save_demo_quote();sh=self.db.open(rid(),{'opening':1000})
        d={'shift':sh['shift'],'quote':q['id'],'items':[{'id':self.p['id'],'qty':2000,'revision':self.p['revision']}],'payments':[{'method':'dinheiro','amount':500}],'cashReceived':500}
        with self.assertRaises(RuleError):self.db.sale(rid(),d)
        self.db.save_product(rid(),{**self.p,'price':300})
        self.assertFalse(self.db.quote_detail(old['id'])['convertible'])
        with self.db.connect() as c:c.execute('UPDATE quotes SET expires_on=? WHERE id=?',('2000-01-01',q['id']))
        self.assertEqual(self.db.quote_detail(q['id'])['status'],'expired')
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],0)
        other=Database(self.path,org='other',store='other');other.initialize()
        with self.assertRaises(RuleError):other.quote_detail(q['id'])
    def test_quote_conversion_transaction_rollback(self):
        q=self.save_demo_quote();sh=self.db.open(rid(),{'opening':0})
        data={'shift':sh['shift'],'quote':q['id'],'items':[{'id':self.p['id'],'qty':1000,'revision':self.p['revision']}],'payments':[{'method':'dinheiro','amount':250}],'cashReceived':250}
        with self.db.connect() as c:c.execute("CREATE TRIGGER quote_fault BEFORE INSERT ON quote_closures BEGIN SELECT RAISE(ABORT,'test'); END")
        with self.assertRaises(sqlite3.IntegrityError):self.db.sale(rid(),data)
        self.assertEqual(self.db.quote_detail(q['id'])['status'],'open');self.assertEqual(self.db.state()['current']['sales'],0);self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],0)
    def test_v5_to_v6_quote_backup_preserves_sale(self):
        f=pathlib.Path(self.tmp.name)/'v5.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5);c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v5')");c.execute("INSERT INTO meta VALUES('instance','old-v5')")
            c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.execute("INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)",(ORG,STORE,'legacy','LEG','Legado',100,250,1));c.commit()
        db=Database(f);p=db.catalog('LEG')[0];sale=self.sale(db,p);db.initialize();self.assertEqual(db.state()['instance'],'old-v5')
        copies=list(f.parent.glob('v5.sqlite.pre-v028-*.sqlite'));self.assertEqual(len(copies),1)
        with closing(sqlite3.connect(copies[0])) as c:self.assertEqual(c.execute("SELECT count(*) FROM sales").fetchone()[0],1)
        q=self.save_demo_quote(db,p);self.assertEqual(q['total'],250);self.assertEqual(db.stock_snapshot('legacy')['stock'],-1000);self.assertEqual(db.state()['current']['gross'],sale['total'])
    def credit_sale(self,customer,qty=1000,db=None):
        db=db or self.db;p=db.catalog('7890003')[0];sh=db.state()['current'] or db.open(rid(),{'opening':0})
        return db.sale(rid(),{'shift':sh['shift'],'customer':customer,'dueOn':self.day,'items':[{'id':p['id'],'qty':qty,'revision':p['revision']}],'payments':[{'method':'fiado','amount':250*qty//1000}],'cashReceived':0})
    def receipt_data(self,cid,value,db=None,method='dinheiro'):
        db=db or self.db;return {'customer':cid,'amount':value,'expectedBalance':db.credit_account(cid)['balance'],'shift':db.state()['current']['shift'],'method':method}
    def test_return_confirmed_lot_restock_and_nonrestock_preserve_projection(self):
        self.db.purchase(rid(),self.purchase(qty=3000,update=False));p=self.db.stock_snapshot(self.p['id']);self.db.count_lots(rid(),{'id':p['id'],'expected':p['stock'],'stockVersion':p['stockVersion'],'revision':p['revision'],'previous':None,'lots':[{'code':'A','expiry':'2999-01-01','qty':2000},{'code':'B','expiry':'2999-02-01','qty':1000}],'unidentified':0,'reason':'Fictício','apply':False,'confirmed':True})
        v=self.db.lot_projection(p['id']);sh=self.db.open(rid(),{'opening':0});sale=self.db.sale(rid(),{'shift':sh['shift'],'items':[{'id':p['id'],'qty':2000,'revision':p['revision'],'lotSelection':{'baseline':v['baseline'],'stockVersion':v['stockVersion'],'confirmed':True,'lots':[{'code':'A','expiry':'2999-01-01','qty':1000},{'code':'B','expiry':'2999-02-01','qty':1000}]}}],'payments':[{'method':'dinheiro','amount':500}],'cashReceived':500})
        d={'sale':sale['id'],'shift':sh['shift'],'returnVersion':0,'expectedTotal':250,'items':[{'line':1,'qty':1000,'restock':True,'lotSelection':{'confirmed':True,'lots':[{'lotSeq':1,'qty':1000}]}}],'payments':[{'method':'dinheiro','amount':250}],'reason':'Retorno fictício'};key=rid();r=self.db.return_sale(key,d);self.assertEqual(r,self.db.return_sale(key,d));self.assertEqual(r['items'][0]['lots'][0]['code'],'A')
        v=self.db.lot_projection(p['id']);self.assertTrue(v['ready']);self.assertEqual([(x['code'],x['qty']) for x in v['lots']],[('A',2000)])
        with self.assertRaises(RuleError):self.db.return_sale(rid(),{**d,'returnVersion':1})
        d['items']=[{'line':1,'qty':1000,'restock':False,'lotSelection':{'confirmed':True,'lots':[{'lotSeq':2,'qty':1000}]}}];d['returnVersion']=1;self.db.return_sale(rid(),d)
        v=self.db.lot_projection(p['id']);self.assertTrue(v['ready']);self.assertEqual(v['stock'],2000)
        self.assertEqual(self.db.recovery_copy(self.db.backup_snapshot())['counts']['return_lot_allocations'],2)
    def test_return_unconfirmed_marks_projection_uncertain_and_v15_migration(self):
        self.db.purchase(rid(),self.purchase(qty=2000,update=False));p=self.db.stock_snapshot(self.p['id']);self.db.count_lots(rid(),{'id':p['id'],'expected':p['stock'],'stockVersion':p['stockVersion'],'revision':p['revision'],'previous':None,'lots':[{'code':'A','expiry':'2999-01-01','qty':2000}],'unidentified':0,'reason':'Fictício','apply':False,'confirmed':True});v=self.db.lot_projection(p['id']);sh=self.db.open(rid(),{'opening':0})
        sale=self.db.sale(rid(),{'shift':sh['shift'],'items':[{'id':p['id'],'qty':2000,'revision':p['revision'],'lotSelection':{'baseline':v['baseline'],'stockVersion':v['stockVersion'],'confirmed':True,'lots':[{'code':'A','expiry':'2999-01-01','qty':2000}]}}],'payments':[{'method':'dinheiro','amount':500}],'cashReceived':500})
        d={'sale':sale['id'],'shift':sh['shift'],'returnVersion':0,'expectedTotal':250,'items':[{'line':1,'qty':1000,'restock':True}],'payments':[{'method':'dinheiro','amount':250}],'reason':'Retorno fictício'};self.db.return_sale(rid(),d);self.assertFalse(self.db.lot_projection(p['id'])['ready']);self.assertFalse(self.db.sale_detail(sale['id'])['items'][0]['lotHistoryComplete'])
        with self.assertRaises(RuleError):self.db.return_sale(rid(),{**d,'returnVersion':1,'items':[{'line':1,'qty':1000,'restock':True,'lotSelection':{'confirmed':True,'lots':[{'lotSeq':1,'qty':1000}]}}]})
        f=pathlib.Path(self.tmp.name)/'v15.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8+SCHEMA_V9+SCHEMA_V10+SCHEMA_V11+SCHEMA_V12+SCHEMA_V13+SCHEMA_V14+SCHEMA_V15)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v15')");c.execute("INSERT INTO meta VALUES('instance','old-v15')");c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.commit()
        self.assertEqual(self.db.recovery_copy(f.read_bytes())['format'],'anna-gc-pilot-v15');old=Database(f);old.initialize();self.assertEqual(old.state()['instance'],'old-v15');self.assertEqual(len(list(f.parent.glob('v15.sqlite.pre-v0229-*.sqlite'))),1)
    def test_tracked_sale_fefo_confirmed_projection_and_untracked_sale(self):
        self.db.purchase(rid(),self.purchase(qty=3000,update=False));p=self.db.catalog('7890003')[0];snap=self.db.stock_snapshot(p['id'])
        c=self.db.count_lots(rid(),{'id':p['id'],'expected':3000,'stockVersion':snap['stockVersion'],'revision':p['revision'],'previous':None,'lots':[{'code':'B','expiry':'2999-02-01','qty':1000},{'code':'A','expiry':'2999-01-01','qty':2000}],'unidentified':0,'reason':'Conferência fictícia','apply':False,'confirmed':True})
        v=self.db.lot_projection(p['id']);self.assertTrue(v['ready']);self.assertEqual([x['code'] for x in v['lots']],['A','B'])
        sh=self.db.open(rid(),{'opening':0});data={'shift':sh['shift'],'items':[{'id':p['id'],'qty':1500,'revision':p['revision'],'lotSelection':{'baseline':v['baseline'],'stockVersion':v['stockVersion'],'confirmed':True,'lots':[{'code':'A','expiry':'2999-01-01','qty':1000},{'code':'B','expiry':'2999-02-01','qty':500}]}}],'payments':[{'method':'dinheiro','amount':375}],'cashReceived':375}
        key=rid();sale=self.db.sale(key,data);self.assertEqual(sale,self.db.sale(key,data));self.assertEqual(len(sale['items'][0]['lots']),2);self.assertEqual(self.db.receipt(sale['id'][:8],admin=True)['items'][0]['lots'],sale['items'][0]['lots'])
        after=self.db.lot_projection(p['id']);self.assertTrue(after['ready']);self.assertEqual([(x['code'],x['qty']) for x in after['lots']],[('A',1000),('B',500)])
        with self.assertRaises(RuleError):self.db.sale(rid(),data)
        d=self.purchase(qty=1000,update=False);d['items'][0]['lots']=[{'code':'A','expiry':'2999-01-01','qty':1000}];self.db.purchase(rid(),d);v=self.db.lot_projection(p['id']);self.assertTrue(v['ready']);self.assertEqual(v['lots'][0]['qty'],2000)
        self.sale();self.assertFalse(self.db.lot_projection(p['id'])['ready']);self.assertEqual(self.db.catalog('7890003')[0]['stock'],1500)
    def test_lot_selection_expired_scope_and_additive_v14_backup(self):
        self.db.purchase(rid(),self.purchase(qty=1000,update=False));p=self.db.stock_snapshot(self.p['id'])
        self.db.count_lots(rid(),{'id':p['id'],'expected':p['stock'],'stockVersion':p['stockVersion'],'revision':p['revision'],'previous':None,'lots':[{'code':'VENC','expiry':'2020-01-01','qty':1000}],'unidentified':0,'reason':'Fictício','apply':False,'confirmed':True})
        v=self.db.lot_projection(p['id']);self.assertTrue(v['lots'][0]['expired']);sh=self.db.open(rid(),{'opening':0})
        data={'shift':sh['shift'],'items':[{'id':p['id'],'qty':1000,'revision':p['revision'],'lotSelection':{'baseline':v['baseline'],'stockVersion':v['stockVersion'],'confirmed':True,'lots':[{'code':'VENC','expiry':'2020-01-01','qty':1000}]}}],'payments':[{'method':'dinheiro','amount':250}],'cashReceived':250}
        with self.assertRaises(RuleError):self.db.sale(rid(),data)
        self.assertEqual(self.db.state()['current']['sales'],0)
        other=Database(self.path,org='other',store='other');other.initialize()
        with self.assertRaises(RuleError):other.lot_projection(p['id'])
        f=pathlib.Path(self.tmp.name)/'v14.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8+SCHEMA_V9+SCHEMA_V10+SCHEMA_V11+SCHEMA_V12+SCHEMA_V13+SCHEMA_V14)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v14')");c.execute("INSERT INTO meta VALUES('instance','old-v14')");c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.commit()
        self.assertEqual(self.db.recovery_copy(f.read_bytes())['format'],'anna-gc-pilot-v14');old=Database(f);old.initialize();self.assertEqual(old.state()['instance'],'old-v14')
        self.assertEqual(len(list(f.parent.glob('v14.sqlite.pre-v0228-*.sqlite'))),1)
    def test_lot_count_snapshot_optional_reconcile_and_stale(self):
        self.db.purchase(rid(),self.purchase(qty=3000,update=False));p=self.db.catalog('7890003')[0]
        snap=self.db.stock_snapshot(p['id']);d={'id':p['id'],'expected':snap['stock'],'stockVersion':snap['stockVersion'],'revision':snap['revision'],'previous':None,'lots':[{'code':'A','expiry':self.day,'qty':1000},{'code':'B','expiry':'','qty':1000}],'unidentified':0,'reason':'Conferência de lotes fictícia','apply':False,'confirmed':True}
        key=rid();a=self.db.count_lots(key,d);self.assertEqual(a,self.db.count_lots(key,d));self.assertEqual((a['total'],a['stock'],a['delta']),(2000,3000,-1000))
        with self.assertRaises(RuleError):self.db.count_lots(rid(),d)
        r=self.db.lot_count_history(p['id']);self.assertFalse(r['latest']['stale']);self.assertEqual(r['latest']['total'],2000)
        b=self.db.count_lots(rid(),{**d,'previous':a['id'],'apply':True});self.assertEqual(b['stock'],2000)
        r=self.db.lot_count_history(p['id']);self.assertFalse(r['latest']['stale']);self.assertEqual(len(r['history']),2);self.assertEqual(r['latest']['applied'],1)
        self.sale();r=self.db.lot_count_history(p['id']);self.assertTrue(r['latest']['stale']);self.assertEqual(r['stock'],1000);self.assertEqual(r['latest']['total'],2000)
        with self.assertRaises(RuleError):self.db.count_lots(rid(),{**d,'previous':b['id']})
        other=Database(self.path,org='other',store='other');other.initialize()
        with self.assertRaises(RuleError):other.lot_count_history(p['id'])
        self.assertEqual(self.db.recovery_copy(self.db.backup_snapshot())['counts']['lot_checks'],2)
    def test_lot_count_requires_confirmation_validates_qty_and_v13_upgrade(self):
        p=self.db.stock_snapshot(self.p['id']);d={'id':p['id'],'expected':p['stock'],'stockVersion':p['stockVersion'],'revision':p['revision'],'previous':None,'lots':[{'code':'A','qty':0}],'unidentified':0,'reason':'Fictício','apply':False,'confirmed':True}
        for change in ({'confirmed':False},{'unidentified':-1},{'lots':[{'code':'A','qty':1},{'code':'a','qty':1}]},{'lots':[{'code':'A','qty':1,'expiry':'2026-02-30'}]}):
            with self.assertRaises(RuleError):self.db.count_lots(rid(),{**d,**change})
        self.assertEqual(self.db.lot_count_history(p['id'])['history'],[])
        f=pathlib.Path(self.tmp.name)/'v13.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8+SCHEMA_V9+SCHEMA_V10+SCHEMA_V11+SCHEMA_V12+SCHEMA_V13)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v13')");c.execute("INSERT INTO meta VALUES('instance','old-v13')");c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.commit()
        self.assertEqual(self.db.recovery_copy(f.read_bytes())['format'],'anna-gc-pilot-v13');old=Database(f);old.initialize();self.assertEqual(old.state()['instance'],'old-v13')
        self.assertEqual(len(list(f.parent.glob('v13.sqlite.pre-v0227-*.sqlite'))),1)
    def test_purchase_lots_traceability_multiple_expiry_scope_and_stock(self):
        d=self.purchase(qty=3000,document='FICT-LOTES',update=False)
        d['items'][0]['lots']=[{'code':'L-ANTIGO','expiry':'2020-01-01','qty':1000},{'code':'L-ATUAL','expiry':self.day,'qty':1000},{'code':'L-SEM','expiry':'','qty':1000}]
        key=rid();r=self.db.purchase(key,d);self.assertEqual(r,self.db.purchase(key,d))
        self.assertEqual(self.db.catalog('7890003')[0]['stock'],3000);self.assertEqual(len(r['items'][0]['lots']),3)
        self.assertEqual([x['code'] for x in self.db.purchase_lot_history('','expired')['rows']],['L-ANTIGO'])
        self.assertEqual([x['code'] for x in self.db.purchase_lot_history('','soon')['rows']],['L-ATUAL'])
        self.assertEqual([x['code'] for x in self.db.purchase_lot_history('','undated')['rows']],['L-SEM'])
        self.assertEqual(len(self.db.purchase_lot_history('L-','all')['rows']),3)
        other=Database(self.path,org='other',store='other');other.initialize();self.assertEqual(other.purchase_lot_history('','all')['rows'],[])
        self.sale();self.assertEqual(self.db.catalog('7890003')[0]['stock'],2000)
        # Historical received quantities aren't misstated as on-hand balances.
        self.assertEqual(sum(x['qty'] for x in self.db.purchase_lot_history('','all')['rows']),3000)
        snapshot=self.db.recovery_copy(self.db.backup_snapshot());self.assertEqual(snapshot['counts']['purchase_lots'],3)
    def test_purchase_lots_invalid_atomic_and_v12_migration(self):
        d=self.purchase(qty=2000,update=False)
        for lots in [[{'code':'A','expiry':'2026-02-30','qty':1000}],[{'code':'A','expiry':'','qty':2001}],[{'code':'A','qty':1000},{'code':'a','qty':1000}]]:
            d['items'][0]['lots']=lots
            with self.assertRaises(RuleError):self.db.purchase(rid(),d)
        self.assertEqual(self.db.catalog('7890003')[0]['stock'],0);self.assertEqual(self.db.purchase_lot_history()['rows'],[])
        f=pathlib.Path(self.tmp.name)/'v12.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8+SCHEMA_V9+SCHEMA_V10+SCHEMA_V11+SCHEMA_V12)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v12')");c.execute("INSERT INTO meta VALUES('instance','old-v12')");c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.commit()
        self.assertEqual(self.db.recovery_copy(f.read_bytes())['format'],'anna-gc-pilot-v12');old=Database(f);old.initialize();self.assertEqual(old.state()['instance'],'old-v12');self.assertEqual(old.purchase_lot_history()['rows'],[])
        self.assertEqual(len(list(f.parent.glob('v12.sqlite.pre-v0226-*.sqlite'))),1)
    def test_opening_receipt_reversal_conciles_cash_without_sale(self):
        cid=self.db.save_customer(rid(),{'name':'Cliente fictício estorno'})['id'];op=self.db.save_opening_credit(rid(),{'customer':cid,'amount':7000,'cutoff':self.day,'confirmed':True})
        self.db.open(rid(),{'opening':0});r=self.db.settle_credit(rid(),self.receipt_data(cid,2000))
        d={'customer':cid,'receipt':r['id'],'opening':op['id'],'amount':1000,'expectedAvailable':2000,'kind':'correction','reason':'Valor registrado a mais','confirmed':True};key=rid()
        res=self.db.reverse_opening_receipt(key,d);self.assertEqual(res,self.db.reverse_opening_receipt(key,d))
        self.assertEqual(self.db.credit_account(cid)['balance'],6000);self.assertEqual(self.db.state()['current']['expected'],1000)
        with self.assertRaises(RuleError):self.db.reverse_opening_receipt(rid(),d)
        with self.assertRaises(RuleError):self.db.reverse_opening_receipt(rid(),{**d,'expectedAvailable':1000,'amount':1001})
        self.db.settle_credit(rid(),self.receipt_data(cid,6000));self.assertEqual(self.db.credit_account(cid)['balance'],0)
        sh=self.db.state()['current'];self.assertEqual((sh['sales'],sh['gross'],sh['creditReceived'],sh['openingCreditReversed'],sh['expected']),(0,0,8000,1000,7000))
        self.db.close(rid(),{'shift':sh['shift'],'counted':7000})
        with self.assertRaises(RuleError):self.db.reverse_opening_receipt(rid(),{**d,'expectedAvailable':1000,'amount':500})
        zero=self.db.open(rid(),{'opening':0})
        with self.assertRaises(RuleError):self.db.reverse_opening_receipt(rid(),{**d,'expectedAvailable':1000,'amount':500,'kind':'refund','shift':zero['shift']})
        self.assertEqual(self.db.state()['current']['expected'],0)
        self.db.close(rid(),{'shift':zero['shift'],'counted':0})
        sh2=self.db.open(rid(),{'opening':1000})
        self.db.reverse_opening_receipt(rid(),{**d,'expectedAvailable':1000,'amount':500,'kind':'refund','shift':sh2['shift'],'reason':'Devolução manual fictícia'})
        a=self.db.credit_account(cid);self.assertEqual((a['balance'],a['openingReversed'],len(a['openingReversals'])),(500,1500,2));self.assertEqual(self.db.state()['current']['expected'],500)
        self.assertEqual(self.db.shift_detail(sh['shift'],admin=True)['expected'],7000)
        report=self.db.sales_report(self.day,self.day);self.assertEqual((report['gross'],report['creditReceived'],report['openingCreditReversed']),(0,8000,1500))
        backup=self.db.recovery_copy(self.db.backup_snapshot());self.assertEqual(backup['counts']['opening_credit_reversals'],2)
    def test_admin_can_correct_other_open_pdv_without_mutating_own_cash(self):
        cid=self.db.save_customer(rid(),{'name':'Cliente fictício'})['id'];op=self.db.save_opening_credit(rid(),{'customer':cid,'amount':1000,'cutoff':self.day,'confirmed':True})
        cashier=Database(self.path,terminal='PDV-02',operator='pdv-user-02');cashier.open(rid(),{'opening':0});r=cashier.settle_credit(rid(),self.receipt_data(cid,1000,db=cashier))
        self.db.reverse_opening_receipt(rid(),{'customer':cid,'receipt':r['id'],'opening':op['id'],'amount':1000,'expectedAvailable':1000,'kind':'correction','reason':'Registro incorreto','confirmed':True})
        self.assertIsNone(self.db.state()['current']);self.assertEqual(cashier.state()['current']['expected'],0);self.assertEqual(self.db.credit_account(cid)['balance'],1000)
        report=self.db.sales_report(self.day,self.day,terminal='PDV-02');self.assertEqual(report['openingCreditReversed'],1000)
    def test_opening_reversal_scope_mixed_receipt_and_backup_v11(self):
        cid=self.db.save_customer(rid(),{'name':'Cliente fictício'})['id'];op=self.db.save_opening_credit(rid(),{'customer':cid,'amount':1000,'cutoff':'2020-01-01','confirmed':True})
        sale=self.credit_sale(cid);r=self.db.settle_credit(rid(),self.receipt_data(cid,1250))
        d={'customer':cid,'receipt':r['id'],'opening':op['id'],'amount':1001,'expectedAvailable':1000,'kind':'correction','reason':'Fictício','confirmed':True}
        with self.assertRaises(RuleError):self.db.reverse_opening_receipt(rid(),d)
        other=Database(self.path,org='other',store='other');other.initialize()
        with self.assertRaises(RuleError):other.reverse_opening_receipt(rid(),{**d,'amount':1000})
        with self.assertRaises(RuleError):self.db.reverse_opening_receipt(rid(),{**d,'amount':1000,'confirmed':False})
        self.db.reverse_opening_receipt(rid(),{**d,'amount':1000});a=self.db.credit_account(cid)
        self.assertEqual(a['balance'],1000);self.assertEqual(next(x for x in a['settled'] if x['sale']==sale['id'])['paid'],250)
        f=pathlib.Path(self.tmp.name)/'v11.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8+SCHEMA_V9+SCHEMA_V10+SCHEMA_V11)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v11')");c.execute("INSERT INTO meta VALUES('instance','old-v11')");c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.commit()
        self.assertEqual(self.db.recovery_copy(f.read_bytes())['format'],'anna-gc-pilot-v11');old=Database(f);old.initialize();self.assertEqual(old.state()['instance'],'old-v11')
        self.assertEqual(len(list(f.parent.glob('v11.sqlite.pre-v0225-*.sqlite'))),1)
    def test_opening_credit_no_sale_stock_cash_and_partial_full_settlement(self):
        cid=self.db.save_customer(rid(),{'name':'Cliente caderninho fictício'})['id'];self.db.open(rid(),{'opening':0})
        before=self.db.state()['current'];stock=self.db.catalog('7890003')[0]['stock']
        d={'customer':cid,'amount':7000,'cutoff':self.day,'dueOn':'','reference':'Caderno conferido','confirmed':True};key=rid()
        op=self.db.save_opening_credit(key,d);self.assertEqual(op,self.db.save_opening_credit(key,d))
        with self.assertRaises(RuleError):self.db.save_opening_credit(rid(),d)
        self.assertEqual(before,self.db.state()['current']);self.assertEqual(stock,self.db.catalog('7890003')[0]['stock'])
        a=self.db.credit_account(cid);self.assertEqual(a['balance'],7000);self.assertEqual(a['outstanding'][0]['origin'],'opening');self.assertIsNone(a['opening']['due_on'])
        with self.db.connect() as db:self.assertEqual(db.execute('SELECT count(*) FROM sales').fetchone()[0],0)
        r=self.db.settle_credit(rid(),self.receipt_data(cid,2000));self.assertEqual(r['allocations'],[{'opening':op['id'],'amount':2000}]);self.assertEqual(r['balance'],5000);self.assertEqual(self.db.state()['current']['expected'],2000)
        self.db.settle_credit(rid(),self.receipt_data(cid,5000));a=self.db.credit_account(cid)
        self.assertEqual((a['balance'],len(a['settled']),len(a['receipts'])),(0,1,2));self.assertEqual(self.db.customer_search('',True),[])
        report=self.db.sales_report(self.day,self.day);self.assertEqual((report['gross'],report['creditReceived']),(0,7000));self.assertEqual(self.db.state()['current']['expected'],7000)
        backup=self.db.recovery_copy(self.db.backup_snapshot());self.assertEqual(backup['counts']['opening_credits'],1)
    def test_opening_credit_scope_correction_concurrency_and_migration(self):
        cid=self.db.save_customer(rid(),{'name':'Cliente fictício'})['id'];other=Database(self.path,org='other',store='other');other.initialize()
        d={'customer':cid,'amount':7000,'cutoff':self.day,'confirmed':True}
        with self.assertRaises(RuleError):other.save_opening_credit(rid(),d)
        with self.assertRaises(RuleError):self.db.save_opening_credit(rid(),{**d,'confirmed':False})
        with self.assertRaises(RuleError):self.db.save_opening_credit(rid(),{**d,'cutoff':'2999-01-01'})
        op=self.db.save_opening_credit(rid(),d);self.db.open(rid(),{'opening':0});self.db.settle_credit(rid(),self.receipt_data(cid,2000))
        edit={'customer':cid,'opening':op['id'],'expectedPrincipal':7000,'expectedPaid':2000,'principal':6000,'reason':'Conferência corrigida','confirmed':True};key=rid()
        r=self.db.adjust_opening_credit(key,edit);self.assertEqual(r,self.db.adjust_opening_credit(key,edit))
        with self.assertRaises(RuleError):self.db.adjust_opening_credit(rid(),edit)
        with self.assertRaises(RuleError):self.db.adjust_opening_credit(rid(),{**edit,'expectedPrincipal':6000,'principal':1999})
        a=self.db.credit_account(cid);self.assertEqual((a['balance'],a['opening']['initial_principal'],a['openingAdjustments'][0]['delta']),(4000,7000,-1000));self.assertEqual(self.db.state()['current']['expected'],2000)
        f=pathlib.Path(self.tmp.name)/'v10.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8+SCHEMA_V9+SCHEMA_V10)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v10')");c.execute("INSERT INTO meta VALUES('instance','old-v10')");c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.commit()
        self.assertEqual(self.db.recovery_copy(f.read_bytes())['format'],'anna-gc-pilot-v10');old=Database(f);old.initialize();self.assertEqual(old.state()['instance'],'old-v10')
        self.assertEqual(len(list(f.parent.glob('v10.sqlite.pre-v0224-*.sqlite'))),1)
    def test_credit_partial_full_fifo_cash_report_and_history(self):
        c=self.db.save_customer(rid(),{'name':'Cliente fictício','phone':'(86) 99999-0000'})
        self.assertEqual(self.db.customer_search('(86) 99999')[0]['id'],c['id'])
        s1=self.credit_sale(c['id']);s2=self.credit_sale(c['id'],2000)
        with self.db.connect() as db:db.execute("UPDATE credits SET at='2000-01-01T00:00:00+00:00' WHERE sale=?",(s1['id'],))
        a=self.db.credit_account(c['id']);self.assertEqual(a['balance'],750)
        shift=self.db.state()['current'];self.assertEqual((shift['gross'],shift['expected'],shift['methods']['fiado']),(750,0,750))
        data=self.receipt_data(c['id'],350);key=rid();r=self.db.settle_credit(key,data);self.assertEqual(r,self.db.settle_credit(key,data))
        self.assertEqual(r['balance'],400);self.assertEqual([x['amount'] for x in r['allocations']],[250,100])
        self.assertEqual(self.db.state()['current']['expected'],350)
        a=self.db.credit_account(c['id']);self.assertEqual(len(a['settled']),1);self.assertEqual(len(a['outstanding']),1)
        self.db.settle_credit(rid(),self.receipt_data(c['id'],400,method='pix_manual'))
        a=self.db.credit_account(c['id']);self.assertEqual((a['balance'],len(a['settled']),len(a['receipts'])),(0,2,2));self.assertEqual(self.db.customer_search('',True),[])
        report=self.db.sales_report(self.day,self.day)
        self.assertEqual((report['gross'],report['creditReceived'],report['methods']['fiado']),(750,750,750))
        self.assertEqual(self.db.state()['current']['expected'],350)
        restarted=Database(self.path);restarted.initialize();self.assertEqual(restarted.credit_account(c['id'])['balance'],0)
    def test_credit_requirements_stale_overpayment_scope_and_rollback(self):
        c=self.db.save_customer(rid(),{'name':'Cliente fictício'});sh=self.db.open(rid(),{'opening':0})
        data={'shift':sh['shift'],'items':[{'id':self.p['id'],'qty':1000,'revision':self.p['revision']}],'payments':[{'method':'fiado','amount':250}],'cashReceived':0,'dueOn':self.day}
        with self.assertRaises(RuleError):self.db.sale(rid(),data)
        with self.assertRaises(RuleError):self.db.sale(rid(),{**data,'customer':c['id'],'dueOn':'2000-01-01'})
        sale=self.credit_sale(c['id'])
        stale=self.receipt_data(c['id'],100);self.db.settle_credit(rid(),stale)
        with self.assertRaises(RuleError):self.db.settle_credit(rid(),stale)
        with self.assertRaises(RuleError):self.db.settle_credit(rid(),self.receipt_data(c['id'],151))
        with self.assertRaises(RuleError):self.db.settle_credit(rid(),self.receipt_data(c['id'],100,method='fiado'))
        with self.db.connect() as db:db.execute("CREATE TRIGGER fail_credit BEFORE INSERT ON credit_allocations BEGIN SELECT RAISE(ABORT,'test'); END")
        with self.assertRaises(sqlite3.IntegrityError):self.db.settle_credit(rid(),self.receipt_data(c['id'],100))
        self.assertEqual(self.db.credit_account(c['id'])['balance'],150);self.assertEqual(self.db.state()['current']['expected'],100)
        other=Database(self.path,org='other',store='other');other.initialize()
        with self.assertRaises(RuleError):other.credit_account(c['id'])
    def test_credit_return_reduces_only_unpaid_debt(self):
        c=self.db.save_customer(rid(),{'name':'Cliente fictício'});s=self.credit_sale(c['id'],2000)
        self.db.settle_credit(rid(),self.receipt_data(c['id'],200))
        self.assertEqual(self.db.sale_detail(s['id'])['remainingPayments']['fiado'],300)
        d=self.return_data(s,qty=1000,method='fiado',total=250);self.db.return_sale(rid(),d)
        self.assertEqual(self.db.credit_account(c['id'])['balance'],50);self.assertEqual(self.db.state()['current']['expected'],200)
        with self.assertRaises(RuleError):self.db.return_sale(rid(),self.return_data(s,qty=1000,method='fiado',total=250))
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],-1000)
    def test_v6_to_v7_credit_backup_preserves_data(self):
        f=pathlib.Path(self.tmp.name)/'v6.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v6')");c.execute("INSERT INTO meta VALUES('instance','old-v6')")
            c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.execute("INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)",(ORG,STORE,'legacy','LEG','Legado',100,250,1));c.execute("INSERT INTO customers VALUES(?,?,?,?)",(ORG,STORE,'oldcustomer','Cliente antigo'));c.commit()
        db=Database(f);self.sale(db,db.catalog('LEG')[0]);db.initialize()
        self.assertEqual(db.state()['instance'],'old-v6');self.assertEqual(db.credit_account('oldcustomer')['balance'],0)
        copies=list(f.parent.glob('v6.sqlite.pre-v029-*.sqlite'));self.assertEqual(len(copies),1)
        with closing(sqlite3.connect(copies[0])) as c:self.assertEqual(c.execute('SELECT count(*) FROM sales').fetchone()[0],1)
    def test_paid_credit_refund_mixed_sale_conserves_original_and_receipt_sources(self):
        c=self.db.save_customer(rid(),{'name':'Cliente fictício'});sh=self.db.open(rid(),{'opening':0})
        sale=self.db.sale(rid(),{'shift':sh['shift'],'customer':c['id'],'dueOn':self.day,'items':[{'id':self.p['id'],'qty':4000,'revision':self.p['revision']}],'payments':[{'method':'dinheiro','amount':300},{'method':'fiado','amount':700}],'cashReceived':300})
        receipt=self.db.settle_credit(rid(),self.receipt_data(c['id'],400,method='pix_manual'))
        self.assertEqual(self.db.sale_detail(sale['id'])['remainingPayments'],{'dinheiro':300,'pix_manual':400,'fiado':300})
        first=self.return_data(sale,qty=2000,total=500,method='fiado')
        first['payments']=[{'method':'fiado','amount':300},{'method':'dinheiro','amount':200}]
        self.db.return_sale(rid(),first)
        self.assertEqual(self.db.credit_account(c['id'])['balance'],0)
        second=self.return_data(sale,qty=2000,total=500,method='dinheiro')
        second['payments']=[{'method':'dinheiro','amount':100},{'method':'pix_manual','amount':400}]
        key=rid();r=self.db.return_sale(key,second);self.assertEqual(r,self.db.return_sale(key,second))
        self.assertEqual(r['creditRefunds'],[{'receipt':receipt['id'],'method':'pix_manual','amount':400}])
        account=self.db.credit_account(c['id']);self.assertEqual((account['balance'],account['refundedPaid'],account['settled'][0]['paid_net']),(0,400,0));self.assertEqual(account['receipts'][0]['refunded'],400)
        report=self.db.sales_report(self.day,self.day);self.assertEqual((report['gross'],report['refunded'],report['creditReceived'],report['creditRefunded']),(1000,1000,400,400))
        self.assertEqual(self.db.state()['current']['expected'],0)
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],0)
        self.assertEqual(self.db.sale_detail(sale['id'])['remainingPayments'],{'dinheiro':0,'fiado':0})
        with self.assertRaises(RuleError):self.db.return_sale(rid(),second)
    def test_paid_credit_refund_requires_debt_first_and_current_receipt_version(self):
        c=self.db.save_customer(rid(),{'name':'Cliente fictício'});sale=self.credit_sale(c['id'],2000)
        self.db.settle_credit(rid(),self.receipt_data(c['id'],300))
        bad=self.return_data(sale,qty=1000,total=250,method='dinheiro')
        with self.assertRaises(RuleError):self.db.return_sale(rid(),bad)
        self.db.settle_credit(rid(),self.receipt_data(c['id'],200))
        with self.assertRaises(RuleError):self.db.return_sale(rid(),bad)
        valid=self.return_data(sale,qty=1000,total=250,method='dinheiro');r=self.db.return_sale(rid(),valid)
        self.assertEqual(sum(x['amount'] for x in r['creditRefunds']),250)
        self.assertEqual(self.db.credit_account(c['id'])['balance'],0)
        self.assertEqual(self.db.state()['current']['expected'],250)
    def test_paid_credit_refund_cash_shortage_and_atomic_rollback(self):
        c=self.db.save_customer(rid(),{'name':'Cliente fictício'});sale=self.credit_sale(c['id']);self.db.settle_credit(rid(),self.receipt_data(c['id'],250))
        closed=self.db.close(rid(),{'shift':sale['shift'],'counted':250});sh=self.db.open(rid(),{'opening':0})
        with self.assertRaises(RuleError):self.db.return_sale(rid(),self.return_data(sale,method='dinheiro'))
        self.db.cash(rid(),{'shift':sh['shift'],'delta':250,'reason':'Suprimento'})
        with self.db.connect() as db:db.execute("CREATE TRIGGER refund_fault BEFORE INSERT ON credit_refund_allocations BEGIN SELECT RAISE(ABORT,'test'); END")
        with self.assertRaises(sqlite3.IntegrityError):self.db.return_sale(rid(),self.return_data(sale,method='dinheiro'))
        self.assertEqual(self.db.credit_account(c['id'])['refundedPaid'],0);self.assertEqual(self.db.sale_detail(sale['id'])['refunded'],0)
        self.assertEqual(self.db.state()['last'],closed);self.assertEqual(self.db.state()['current']['expected'],250)
    def test_v7_migration_backup_preserves_credit(self):
        f=pathlib.Path(self.tmp.name)/'v7.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v7')");c.execute("INSERT INTO meta VALUES('instance','old-v7')")
            c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.execute("INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)",(ORG,STORE,'legacy','LEG','Legado',100,250,1));c.execute("INSERT INTO customers VALUES(?,?,?,?)",(ORG,STORE,'oldcustomer','Cliente antigo'));c.commit()
        old=Database(f);p=old.catalog('LEG')[0];sh=old.open(rid(),{'opening':0})
        sale=old.sale(rid(),{'shift':sh['shift'],'customer':'oldcustomer','dueOn':self.day,'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}],'payments':[{'method':'fiado','amount':250}],'cashReceived':0})
        old.initialize()
        self.assertEqual(old.credit_account('oldcustomer')['balance'],250)
        self.assertEqual(len(list(f.parent.glob('v7.sqlite.pre-v0210-*.sqlite'))),1)
        self.assertEqual(old.state()['instance'],'old-v7')
    def test_snapshot_includes_wal_and_recovery_isolated(self):
        self.sale();snapshot=self.db.backup_snapshot()
        self.assertTrue(snapshot.startswith(b'SQLite format 3\x00'))
        self.sale()
        result=self.db.recovery_copy(snapshot);self.assertFalse(result['activeDatabaseChanged']);self.assertTrue(result['sameInstance']);self.assertEqual(result['counts']['sales'],1)
        restored=Database(self.path.parent/'recovery'/result['file']);restored.initialize()
        self.assertEqual(restored.state()['current']['gross'],250);self.assertEqual(restored.stock_snapshot(self.p['id'])['stock'],-1000)
        self.assertEqual(self.db.state()['current']['gross'],500);self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],-2000)
        second=self.db.recovery_copy(snapshot);self.assertNotEqual(second['file'],result['file'])
        self.assertEqual(len(list((self.path.parent/'recovery').glob('*.sqlite'))),2)
    def test_recovery_wrong_store_unknown_schema_corruption_and_no_overwrite(self):
        raw=self.db.backup_snapshot();other=Database(pathlib.Path(self.tmp.name)/'other.sqlite',org='other-org',store='other-store');other.initialize(seed=True)
        with self.assertRaises(RuleError):other.recovery_copy(raw)
        with self.assertRaises(RuleError):self.db.recovery_copy(b'SQLite format 3\x00'+b'0'*200)
        with self.assertRaises(RuleError):self.db.recovery_copy(raw[:300])
        # Reject extra executable schema objects; never run recovered code.
        unsafe=pathlib.Path(self.tmp.name)/'extra.sqlite';unsafe.write_bytes(raw)
        with closing(sqlite3.connect(unsafe)) as c:c.execute('CREATE TABLE unknown_schema(id TEXT)');c.commit()
        with self.assertRaises(RuleError):self.db.recovery_copy(unsafe.read_bytes())
        self.assertEqual(self.db.stock_snapshot(self.p['id'])['stock'],0)
        self.assertEqual(list((self.path.parent/'recovery').glob('*.sqlite')),[])
        self.assertEqual(list((self.path.parent/'recovery').glob('*.tmp')),[])
    def test_v8_existing_backup_recoverable_and_operator_migration(self):
        f=pathlib.Path(self.tmp.name)/'v8.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v8')");c.execute("INSERT INTO meta VALUES('instance','old-v8')")
            c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.commit()
        raw=f.read_bytes();r=self.db.recovery_copy(raw);self.assertEqual(r['format'],'anna-gc-pilot-v8');self.assertFalse(r['activeDatabaseChanged'])
        old=Database(f);old.initialize();self.assertEqual(old.state()['instance'],'old-v8');self.assertEqual(old.operators(),[])
        self.assertEqual(len(list(f.parent.glob('v8.sqlite.pre-v0212-*.sqlite'))),1)
        o=old.operator_create({'code':'caixa01','name':'Operador fictício','pin':'123456'});self.assertTrue(o['active'])
        self.assertEqual(old.operator_login('caixa01','123456')['actor'],'pdv-user-caixa01')
        self.assertFalse(self.db.operators())
    def test_v9_to_v10_pairing_backup_and_recovery(self):
        f=pathlib.Path(self.tmp.name)/'v9.sqlite'
        with closing(sqlite3.connect(f)) as c:
            c.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8+SCHEMA_V9)
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v9')");c.execute("INSERT INTO meta VALUES('instance','old-v9')")
            c.execute('INSERT INTO stores VALUES(?,?,?)',(ORG,STORE,'Mercado fictício'));c.commit()
        raw=f.read_bytes();self.assertEqual(self.db.recovery_copy(raw)['format'],'anna-gc-pilot-v9')
        old=Database(f);old.initialize();self.assertEqual(old.state()['instance'],'old-v9')
        self.assertEqual(len(list(f.parent.glob('v9.sqlite.pre-v0213-*.sqlite'))),1)
        term=old.terminal_create({'code':'PDV-02','name':'Caixa 02'});self.assertEqual(old.terminal_pair('PDV-02',term['pairingKey'])['code'],'PDV-02')
        self.assertNotIn('pairingKey',old.terminals()[0]);self.assertFalse(self.db.terminals())
        self.assertTrue(old.backup_snapshot().startswith(b'SQLite format 3\x00'))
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
