import unittest, tempfile, pathlib, sys, threading, json, urllib.request, urllib.error, uuid
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from core import Database
from server import make_server
class HTTP(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.db=Database(pathlib.Path(self.tmp.name)/'pilot.sqlite');self.db.initialize(seed=True)
        self.s=make_server(self.db,'fixture-secret');self.t=threading.Thread(target=self.s.serve_forever,daemon=True);self.t.start();self.base=f'http://127.0.0.1:{self.s.server_port}'
    def tearDown(self):self.s.shutdown();self.s.server_close();self.t.join();self.tmp.cleanup()
    def get(self,path,token=True,data=None,origin=None,host=None):
        h={}
        if token:h['Authorization']='Bearer fixture-secret'
        if data is not None:h.update({'Content-Type':'application/json','Origin':origin or self.base})
        if host:h['Host']=host
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base+path,data=None if data is None else json.dumps(data).encode(),headers=h)) as r:return r.status,r.read()
        except urllib.error.HTTPError as e:
            try:return e.code,e.read()
            finally:e.close()
    def test_auth_and_origin(self):
        self.assertEqual(self.get('/api/state',False)[0],401)
        self.assertEqual(self.get('/api/state',host='other.invalid')[0],403)
        d={'id':str(uuid.uuid4()),'data':{'opening':0}}
        self.assertEqual(self.get('/api/open',data=d,origin='http://evil.invalid')[0],403)
        self.assertEqual(self.get('/api/open',token=False,data=d)[0],401)
        self.assertEqual(self.get('/api/open',data=d)[0],200)
    def test_local_html_and_no_unknown_routes(self):
        code,b=self.get('/',False);self.assertEqual(code,200);self.assertIn(b'AnnA Commerce',b)
        self.assertEqual(self.get('/api/undefined')[0],404)
        self.assertEqual(self.get('/../core.py')[0],404)
    def test_brand_requires_token_and_origin(self):
        d={'id':str(uuid.uuid4()),'data':{'name':'Mercado fictício','logo':None}}
        self.assertEqual(self.get('/api/brand',token=False,data=d)[0],401)
        self.assertEqual(self.get('/api/brand',data=d,origin='http://evil.invalid')[0],403)
        self.assertEqual(self.get('/api/brand',data=d)[0],200)
        self.assertEqual(json.loads(self.get('/api/state')[1])['store'],'Mercado fictício')
    def test_stock_requires_token_origin_and_valid_snapshot(self):
        p=self.db.catalog('7890003')[0]
        path='/api/stock-snapshot?id='+p['id']
        self.assertEqual(self.get(path,False)[0],401)
        v=json.loads(self.get(path)[1]);self.assertEqual(v['stock'],0)
        d={'id':str(uuid.uuid4()),'data':{'id':p['id'],'expected':v['stock'],'stockVersion':v['stockVersion'],'revision':v['revision'],'counted':2000,'reason':'Contagem fictícia'}}
        self.assertEqual(self.get('/api/stock-count',False,data=d)[0],401)
        self.assertEqual(self.get('/api/stock-count',data=d,origin='http://evil.invalid')[0],403)
        self.assertEqual(self.get('/api/stock-count',data=d)[0],200)
        self.assertEqual(json.loads(self.get(path)[1])['stock'],2000)
        from datetime import datetime,timezone,timedelta
        day=datetime.now(timezone(timedelta(hours=-3))).date().isoformat();history='/api/stock-history?start='+day+'&end='+day
        self.assertEqual(self.get(history,False)[0],401)
        self.assertEqual(self.get(history)[0],200)
        d['id']=str(uuid.uuid4());self.assertEqual(self.get('/api/stock-count',data=d)[0],400)
    def test_return_auth_and_original_sale_scope(self):
        p=self.db.catalog('7890003')[0];sh=self.db.open(str(uuid.uuid4()),{'opening':0})
        sale=self.db.sale(str(uuid.uuid4()),{'shift':sh['shift'],'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':250}],'cashReceived':250})
        self.assertEqual(self.get('/api/sale-detail?id='+sale['id'],False)[0],401)
        self.assertEqual(self.get('/api/sale-detail?id='+sale['id'])[0],200)
        d={'id':str(uuid.uuid4()),'data':{'sale':sale['id'],'shift':sh['shift'],'returnVersion':0,'expectedTotal':250,'reason':'Teste','items':[{'line':1,'qty':1000,'restock':True}],'payments':[{'method':'dinheiro','amount':250}]}}
        self.assertEqual(self.get('/api/return',False,data=d)[0],401);self.assertEqual(self.get('/api/return',data=d,origin='http://evil.invalid')[0],403)
        self.assertEqual(self.get('/api/return',data=d)[0],200);self.assertEqual(self.get('/api/return',data=d)[0],200)
        self.assertEqual(self.db.state()['current']['expected'],0)
    def test_quote_auth_and_origin(self):
        p=self.db.catalog('7890003')[0];d={'id':str(uuid.uuid4()),'data':{'customer':'Cliente fictício','days':7,'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}]}}
        self.assertEqual(self.get('/api/quote',False,data=d)[0],401);self.assertEqual(self.get('/api/quote',data=d,origin='http://evil.invalid')[0],403)
        code,body=self.get('/api/quote',data=d);self.assertEqual(code,200);qid=json.loads(body)['id']
        self.assertEqual(self.get('/api/quote-detail?id='+qid,False)[0],401);self.assertEqual(self.get('/api/quote-detail?id='+qid)[0],200)
        self.assertIsNone(self.db.state()['current'])
    def test_credit_account_auth_privacy_and_origin(self):
        cid=self.db.save_customer(str(uuid.uuid4()),{'name':'Cliente fictício'})['id']
        self.assertEqual(self.get('/api/customers',False)[0],401)
        self.assertEqual(self.get('/api/credit-account?id='+cid,False)[0],401)
        self.assertEqual(self.get('/api/credit-account?id='+cid)[0],200)
        d={'id':str(uuid.uuid4()),'data':{'customer':cid,'amount':100,'method':'dinheiro','expectedBalance':0,'shift':'fake'}}
        self.assertEqual(self.get('/api/credit-receipt',False,data=d)[0],401)
        self.assertEqual(self.get('/api/credit-receipt',data=d,origin='http://evil.invalid')[0],403)
    def test_backup_auth_and_separate_recovery(self):
        self.assertEqual(self.get('/api/backup',False)[0],401)
        code,raw=self.get('/api/backup');self.assertEqual(code,200);self.assertTrue(raw.startswith(b'SQLite format 3\x00'))
        def upload(token=True,origin=None):
            headers={'Content-Type':'application/octet-stream','Origin':origin or self.base}
            if token:headers['Authorization']='Bearer fixture-secret'
            try:
                with urllib.request.urlopen(urllib.request.Request(self.base+'/api/backup-recovery',data=raw,headers=headers)) as r:return r.status,json.loads(r.read())
            except urllib.error.HTTPError as e:return e.code,json.loads(e.read())
        self.assertEqual(upload(False)[0],401);self.assertEqual(upload(origin='http://evil.invalid')[0],403)
        status,r=upload();self.assertEqual(status,200);self.assertFalse(r['activeDatabaseChanged'])
        self.assertEqual(self.db.state()['store'],'Loja fictícia')
    def test_no_duplicate_post(self):
        d={'id':str(uuid.uuid4()),'data':{'opening':500}}
        a=self.get('/api/open',data=d);b=self.get('/api/open',data=d);self.assertEqual(a[0],b[0]);self.assertEqual(json.loads(a[1]),json.loads(b[1]))
        d['data']['opening']=1000;self.assertEqual(self.get('/api/open',data=d)[0],400)
if __name__=='__main__':unittest.main()
