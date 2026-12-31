import tempfile, pathlib, sys, sqlite3, uuid, unittest, json
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import core
from core import Database, RuleError, ORG, STORE
rid=lambda:str(uuid.uuid4())
def packet(p,code='OS-AABBCC01',src=None,qty=1000):
    return dict(schema='anna.auto.materials-draft.v1',source='anna-auto',organizationId=ORG,unitId=STORE,orderCode=code,idempotencyKey='anna-auto:'+(src or rid())+':1:materials',status='draft_only',stockReserved=False,stockConsumed=False,items=[dict(sku=p['sku'],title=p['name'],qtyMillis=qty,productId=p['id'],referenceId=rid(),priceCents=p['price'],availability='confirm_in_stock')])

class AutoMaterials(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.path=pathlib.Path(self.tmp.name)/'v17.sqlite';self.db=Database(self.path);self.db.initialize()
        self.p=self.db.save_product(rid(),dict(sku='AUTO-DEMO-0001',name='Peça fictícia 0001',cost=2500,price=4500,unit='un'))
        self.q=self.db.save_product(rid(),dict(sku='AUTO-DEMO-0002',name='Peça fictícia 0002',cost=500,price=1000,unit='un'))
        self.db.adjust(rid(),dict(id=self.p['id'],delta=1000,reason='Última peça fictícia'))
    def tearDown(self):self.tmp.cleanup()
    def test_opt_in_scope_concurrency_release_consume_and_zero_sale(self):
        d=self.db;p=self.p;raw=packet(p)
        self.assertFalse(d.auto_material_state()['enabled'])
        self.assertFalse(d.auto_material_preview(raw)['canReserve'])
        with self.assertRaises(RuleError):d.auto_material_reserve(rid(),raw)
        d.auto_material_enable(rid(),dict(enabled=True,revision=0))
        with self.assertRaises(RuleError):d.auto_material_enable(rid(),dict(enabled=False,revision=0))
        with self.assertRaises(RuleError):d.auto_material_preview({**raw,'unitId':'outra-loja'})
        with self.assertRaises(RuleError):d.auto_material_preview({**raw,'items':[dict(raw['items'][0],productId=rid())]})
        mixed={**raw,'items':[raw['items'][0],dict(packet(self.q)['items'][0])]}
        with self.assertRaises(RuleError):d.auto_material_reserve(rid(),mixed)
        self.assertEqual(d.auto_material_state()['activeCount'],0)
        a=(rid(),raw);b=(rid(),packet(p,'OS-AABBCC02'))
        def reserve(x):
            try:return Database(self.path).auto_material_reserve(*x)
            except RuleError:return None
        with ThreadPoolExecutor(2) as ex:r=list(ex.map(reserve,[a,b]))
        self.assertEqual(sum(x is not None for x in r),1)
        winner=a if r[0] else b;active=r[0] or r[1]
        self.assertEqual(d.auto_material_reserve(rid(),winner[1])['id'],active['id'])
        with self.assertRaises(RuleError):d.auto_material_reserve(rid(),{**winner[1],'orderCode':'OS-AABBCC09'})
        with self.assertRaises(RuleError):d.auto_material_reserve(rid(),{**winner[1],'idempotencyKey':'anna-auto:'+rid()+':1:materials'})
        cat=d.catalog(p['sku'])[0];self.assertEqual((cat['stock'],cat['reserved'],cat['available']),(1000,1000,0))
        sh=d.open(rid(),{'opening':0})['shift'];sale={'shift':sh,'items':[{'id':p['id'],'qty':1000,'revision':1}],'payments':[{'method':'dinheiro','amount':4500}],'cashReceived':4500}
        with self.assertRaises(RuleError):d.sale(rid(),sale)
        with self.assertRaises(RuleError):d.auto_material_enable(rid(),dict(enabled=False,revision=1))
        close=rid();release={'batch':active['id'],'action':'released'}
        self.assertEqual(d.auto_material_close(close,release)['status'],'released');self.assertEqual(d.auto_material_close(close,release)['status'],'released')
        self.assertEqual(d.auto_material_reserve(rid(),winner[1])['status'],'released')
        self.assertEqual(d.stock_snapshot(p['id'])['stock'],1000)
        new=packet(p,'OS-AABBCC03');res=d.auto_material_reserve(rid(),new);c=rid();consume={'batch':res['id'],'action':'consumed'}
        self.assertEqual(d.auto_material_close(c,consume)['status'],'consumed')
        self.assertEqual(d.auto_material_close(c,consume)['status'],'consumed')
        with self.assertRaises(RuleError):d.auto_material_close(rid(),consume)
        self.assertEqual(d.stock_snapshot(p['id'])['stock'],0)
        z=self.q;zero={'shift':sh,'items':[{'id':z['id'],'qty':1000,'revision':1}],'payments':[{'method':'dinheiro','amount':1000}],'cashReceived':1000}
        self.assertEqual(d.sale(rid(),zero)['warnings'][0]['stock'],-1000)
        other=Database(self.path,store='outra-loja');other.initialize();self.assertFalse(other.auto_material_state()['eligible'])
        with self.assertRaises(RuleError):other.auto_material_enable(rid(),dict(enabled=True,revision=0))
        d.auto_material_enable(rid(),dict(enabled=False,revision=1));self.assertFalse(d.auto_material_state()['enabled'])
        with d.connect() as x:
            self.assertEqual(x.execute("SELECT count(*) FROM movements WHERE source='auto_os_consumption'").fetchone()[0],1)
            self.assertEqual(x.execute("SELECT count(*) FROM sales").fetchone()[0],1)
        copy=d.recovery_copy(d.backup_snapshot());self.assertEqual(copy['counts']['auto_material_batches'],2);self.assertEqual(copy['counts']['auto_material_closures'],2)
    def test_v16_migration_backup_preserves_history(self):
        path=pathlib.Path(self.tmp.name)/'old.sqlite'
        with closing(sqlite3.connect(path)) as c:
            c.executescript(''.join(getattr(core,n) for n in ['SCHEMA','SCHEMA_V2','SCHEMA_V3','SCHEMA_V5','SCHEMA_V6','SCHEMA_V7','SCHEMA_V8','SCHEMA_V9','SCHEMA_V10','SCHEMA_V11','SCHEMA_V12','SCHEMA_V13','SCHEMA_V14','SCHEMA_V15','SCHEMA_V16']))
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v16')");c.execute("INSERT INTO meta VALUES('instance','legacy-auto-fixture')");c.execute("INSERT INTO stores VALUES(?,?,?)",(ORG,STORE,'Loja fictícia anterior'))
            c.execute("INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)",(ORG,STORE,'legacy','LEG','Produto legado',100,200,1));c.commit()
        db=Database(path);db.adjust(rid(),{'id':'legacy','delta':2000,'reason':'Antes da migração'});db.initialize()
        self.assertEqual(db.stock_snapshot('legacy')['stock'],2000);self.assertFalse(db.auto_material_state()['enabled'])
        copies=list(path.parent.glob('old.sqlite.pre-v0253-*.sqlite'));self.assertEqual(len(copies),1)
        with closing(sqlite3.connect(copies[0])) as c:self.assertEqual(c.execute("SELECT value FROM meta WHERE key='format'").fetchone()[0],'anna-gc-pilot-v16')
        db.initialize();self.assertEqual(len(list(path.parent.glob('old.sqlite.pre-v0253-*.sqlite'))),1)
        self.assertEqual(db.recovery_copy(copies[0].read_bytes())['format'],'anna-gc-pilot-v16')
    def financial_packet(self,material=None,code='OS-AABBCC10'):
        raw=material or {'orderCode':code,'idempotencyKey':'anna-auto:'+rid()+':1:materials','items':[]}
        items=[dict(code='service',title='Mão de obra (simulação)',quantityMillis=1000,unitPriceCents=3000,sku=None,productId=None,referenceId=None)]
        items += [dict(code='catalog_part',title=x['title'],quantityMillis=x['qtyMillis'],unitPriceCents=x['priceCents'],sku=x['sku'],productId=x['productId'],referenceId=x['referenceId']) for x in raw['items']]
        return dict(schema='anna.auto.financial-draft.v1',source='anna-auto',organizationId=ORG,unitId=STORE,orderCode=raw['orderCode'],idempotencyKey=raw['idempotencyKey'][:-10],status='draft_only',currency='BRL',paymentStatus='not_registered',fiscalStatus='not_issued',items=items,totalCents=sum(x['unitPriceCents']*x['quantityMillis']//1000 for x in items))
    def test_financial_concurrency_cash_reversal_without_second_stock_movement(self):
        d=self.db;mat=packet(self.p);draft=self.financial_packet(mat);self.assertFalse(d.auto_financial_preview(draft)['canSettle'])
        d.auto_material_enable(rid(),dict(enabled=True,revision=0));shift=d.open(rid(),{'opening':1000})['shift']
        self.assertFalse(d.auto_financial_preview(draft)['canSettle'])
        batch=d.auto_material_reserve(rid(),mat)
        self.assertFalse(d.auto_financial_preview(draft)['canSettle'])
        d.auto_material_close(rid(),dict(batch=batch['id'],action='consumed'))
        self.assertTrue(d.auto_financial_preview(draft)['canSettle'])
        self.assertEqual(d.stock_snapshot(self.p['id'])['stock'],0)
        for bad in [{**draft,'unitId':'outra'},{**draft,'totalCents':7501},{**draft,'items':draft['items'][:1],'totalCents':3000},{**draft,'items':[draft['items'][0],dict(draft['items'][1],referenceId=rid())]}]:
            with self.assertRaises(RuleError):d.auto_financial_preview(bad)
        data=dict(draft=draft,shift=shift,payments=[dict(method='dinheiro',amount=3000),dict(method='pix_manual',amount=4500)],cashReceived=3500,confirmed=True)
        for bad in [{**data,'confirmed':False},{**data,'payments':[dict(method='fiado',amount=7500)],'cashReceived':0},{**data,'payments':[dict(method='dinheiro',amount=7499)]}]:
            with self.assertRaises(RuleError):d.auto_financial_settle(rid(),bad)
        ids=[rid(),rid()]
        def settle(key):
            try:return Database(self.path).auto_financial_settle(key,data)
            except RuleError:return None
        with ThreadPoolExecutor(2) as ex:results=list(ex.map(settle,ids))
        self.assertEqual(sum(x is not None for x in results),1);r=next(x for x in results if x is not None)
        self.assertEqual(r['change'],500);self.assertEqual(r['batch'],batch['id']);self.assertFalse(r['stockChanged'])
        self.assertEqual(d.auto_financial_settle(r['id'],data),r)
        self.assertFalse(d.auto_financial_preview(draft)['canSettle'])
        self.assertEqual(d.state()['current']['expected'],4000);self.assertEqual(d.state()['current']['autoReceived'],7500)
        day=core.local_today().isoformat();report=d.sales_report(day,day)
        self.assertEqual((report['sales'],report['gross'],report['autoReceived'],report['autoNet']),(0,0,7500,7500))
        self.assertEqual(report['autoReceiptMethods']['pix_manual'],4500)
        d.close(rid(),dict(shift=shift,counted=4000))
        # Later shift: reversal changes only financial cash, not the previous closing or pieces.
        shift2=d.open(rid(),{'opening':3000})['shift'];rev=dict(receipt=r['id'],shift=shift2,reason='Correção fictícia',confirmed=True)
        k=rid();rr=d.auto_financial_reverse(k,rev);self.assertEqual(rr['status'],'reversed');self.assertEqual(d.auto_financial_reverse(k,rev),rr)
        with self.assertRaises(RuleError):d.auto_financial_reverse(rid(),rev)
        with self.assertRaises(RuleError):d.auto_financial_settle(rid(),{**data,'shift':shift2})
        self.assertEqual(d.state()['current']['expected'],0);self.assertEqual(d.shift_detail(shift,True)['expected'],4000)
        self.assertEqual(d.stock_snapshot(self.p['id'])['stock'],0)
        report=d.sales_report(day,day);self.assertEqual((report['autoReceived'],report['autoReversed'],report['autoNet']),(7500,7500,0));self.assertEqual(report['autoReversalMethods']['pix_manual'],4500)
        with d.connect() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM movements WHERE source='auto_os_consumption'").fetchone()[0],1)
            self.assertEqual(c.execute('SELECT count(*) FROM sales').fetchone()[0],0)
        copy=d.recovery_copy(d.backup_snapshot());self.assertEqual((copy['counts']['auto_financial_receipts'],copy['counts']['auto_financial_reversals']),(1,1))
    def test_financial_service_only_no_late_reservation_and_scope(self):
        d=self.db;d.auto_material_enable(rid(),dict(enabled=True,revision=0));draft=self.financial_packet()
        self.assertFalse(d.auto_financial_preview(draft)['canSettle'])
        shift=d.open(rid(),{'opening':0})['shift'];data=dict(draft=draft,shift=shift,payments=[dict(method='credito_manual',amount=3000)],cashReceived=0,confirmed=True)
        r=d.auto_financial_settle(rid(),data);self.assertIsNone(r['batch']);self.assertEqual(d.state()['current']['expected'],0)
        with self.assertRaises(RuleError):d.auto_material_reserve(rid(),packet(self.p,draft['orderCode'],draft['idempotencyKey'].split(':')[1]))
        with self.assertRaises(RuleError):d.auto_financial_preview({**draft,'orderCode':'OS-AAAAAAAA'})
        other=Database(self.path,store='outra-loja');other.initialize()
        with self.assertRaises(RuleError):other.auto_financial_preview(draft)
        self.assertEqual(other.auto_material_state()['financialReceipts'],[])
        d.auto_material_enable(rid(),dict(enabled=False,revision=1));self.assertEqual(len(d.auto_material_state()['financialReceipts']),1)
    def test_v17_receipt_migration_preserves_consumed_material(self):
        path=pathlib.Path(self.tmp.name)/'old17.sqlite'
        with closing(sqlite3.connect(path)) as c:
            c.executescript(''.join(getattr(core,n) for n in ['SCHEMA','SCHEMA_V2','SCHEMA_V3','SCHEMA_V5','SCHEMA_V6','SCHEMA_V7','SCHEMA_V8','SCHEMA_V9','SCHEMA_V10','SCHEMA_V11','SCHEMA_V12','SCHEMA_V13','SCHEMA_V14','SCHEMA_V15','SCHEMA_V16','SCHEMA_V17']))
            c.execute("INSERT INTO meta VALUES('format','anna-gc-pilot-v17')");c.execute("INSERT INTO meta VALUES('instance','legacy-auto17-fixture')");c.execute("INSERT INTO stores VALUES(?,?,?)",(ORG,STORE,'Loja fictícia anterior'));c.commit()
        db=Database(path);db.initialize()
        copies=list(path.parent.glob('old17.sqlite.pre-v0254-*.sqlite'));self.assertEqual(len(copies),1)
        with closing(sqlite3.connect(copies[0])) as c:self.assertEqual(c.execute("SELECT value FROM meta WHERE key='format'").fetchone()[0],'anna-gc-pilot-v17')
        self.assertEqual(db.auto_material_state()['financialReceipts'],[])
        self.assertEqual(db.recovery_copy(copies[0].read_bytes())['format'],'anna-gc-pilot-v17')

if __name__=='__main__':unittest.main()
