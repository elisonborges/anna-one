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
if __name__=='__main__':unittest.main()
