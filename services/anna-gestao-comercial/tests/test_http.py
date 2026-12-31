import unittest, tempfile, pathlib, sys, threading, json, urllib.request, urllib.error, uuid, ssl, ipaddress, shutil, subprocess
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from core import Database
from server import make_server, validate_lan, PrivateBalanceAccess
class HTTP(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.db=Database(pathlib.Path(self.tmp.name)/'pilot.sqlite');self.db.initialize(seed=True)
        self.s=make_server(self.db,'fixture-secret');self.t=threading.Thread(target=self.s.serve_forever,daemon=True);self.t.start();self.base=f'http://127.0.0.1:{self.s.server_port}'
    def tearDown(self):self.s.shutdown();self.s.server_close();self.t.join();self.tmp.cleanup()
    def get(self,path,token=True,data=None,origin=None,host=None):
        h={}
        if token:h['Authorization']='Bearer '+(token if isinstance(token,str) else 'fixture-secret')
        if data is not None:h.update({'Content-Type':'application/json','Origin':origin or self.base})
        if host:h['Host']=host
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base+path,data=None if data is None else json.dumps(data).encode(),headers=h)) as r:return r.status,r.read()
        except urllib.error.HTTPError as e:
            try:return e.code,e.read()
            finally:e.close()
    def test_auto_material_http_admin_and_guard(self):
        from test_auto_materials import packet
        rid=lambda:str(uuid.uuid4())
        p=self.db.save_product(rid(),dict(sku='AUTO-DEMO-0001',name='Peça fictícia 0001',cost=2000,price=4500,unit='un'))
        self.db.adjust(rid(),dict(id=p['id'],delta=1000,reason='Peça fictícia'))
        raw=packet(p)
        self.assertEqual(self.get('/api/auto-materials',False)[0],401)
        self.assertEqual(self.get('/api/auto-material-enable',data={'id':rid(),'data':{'enabled':True,'revision':0}},origin='https://example.com')[0],403)
        self.assertFalse(json.loads(self.get('/api/auto-materials')[1])['enabled'])
        self.assertEqual(self.get('/api/operator-create',data={'code':'auto_staff','name':'Caixa fictício','pin':'123456'})[0],200)
        _,r=self.get('/api/login',False,data={'code':'auto_staff','pin':'123456'});cashier=json.loads(r)['token']
        self.assertEqual(self.get('/api/auto-materials',cashier)[0],403)
        self.assertEqual(self.get('/api/auto-material-preview',cashier,data=raw)[0],403)
        self.assertEqual(self.get('/api/auto-material-enable',cashier,data={'id':rid(),'data':{'enabled':True,'revision':0}})[0],403)
        self.assertEqual(self.get('/api/auto-material-enable',data={'id':rid(),'data':{'enabled':True,'revision':0}})[0],200)
        self.assertTrue(json.loads(self.get('/api/auto-material-preview',data=raw)[1])['canReserve'])
        self.assertEqual(self.get('/api/auto-material-reserve',cashier,data={'id':rid(),'data':raw})[0],403)
        status,r=self.get('/api/auto-material-reserve',data={'id':rid(),'data':raw});self.assertEqual(status,200);batch=json.loads(r)['id']
        cat=json.loads(self.get('/api/catalog?q=AUTO-DEMO-0001',cashier)[1])[0];self.assertEqual((cat['stock'],cat['reserved'],cat['available']),(1000,1000,0));self.assertNotIn('cost',cat)
        self.assertEqual(self.get('/api/auto-material-close',cashier,data={'id':rid(),'data':{'batch':batch,'action':'consumed'}})[0],403)
        self.assertEqual(self.get('/api/auto-material-close',data={'id':rid(),'data':{'batch':batch,'action':'consumed'}})[0],200)
        from test_auto_materials import AutoMaterials
        draft=AutoMaterials.financial_packet(self,raw)
        self.assertEqual(self.get('/api/auto-financial-preview',False,data=draft)[0],401)
        self.assertEqual(self.get('/api/auto-financial-preview',cashier,data=draft)[0],403)
        self.assertEqual(self.get('/api/auto-financial-preview',data=draft,origin='https://example.com')[0],403)
        _,res=self.get('/api/open',data={'id':rid(),'data':{'opening':0}});shift=json.loads(res)['shift']
        self.assertTrue(json.loads(self.get('/api/auto-financial-preview',data=draft)[1])['canSettle'])
        pay=dict(draft=draft,shift=shift,payments=[dict(method='dinheiro',amount=7500)],cashReceived=7500,confirmed=True)
        self.assertEqual(self.get('/api/auto-financial-settle',cashier,data={'id':rid(),'data':pay})[0],403)
        self.assertEqual(self.get('/api/auto-financial-settle',data={'id':rid(),'data':pay},origin='https://example.com')[0],403)
        st,res=self.get('/api/auto-financial-settle',data={'id':rid(),'data':pay});self.assertEqual(st,200);receipt=json.loads(res)['id']
        self.assertEqual(self.get('/api/auto-financial-settle',data={'id':rid(),'data':pay})[0],400)
        rev=dict(receipt=receipt,shift=shift,reason='Correção fictícia',confirmed=True)
        self.assertEqual(self.get('/api/auto-financial-reverse',cashier,data={'id':rid(),'data':rev})[0],403)
        self.assertEqual(self.get('/api/auto-financial-reverse',data={'id':rid(),'data':rev})[0],200)
        self.assertEqual(self.db.stock_snapshot(p['id'])['stock'],0)
        self.assertEqual(self.get('/api/auto-material-enable',data={'id':rid(),'data':{'enabled':False,'revision':1}})[0],200)
        with self.db.connect() as c:self.assertEqual(c.execute('SELECT count(*) FROM sales').fetchone()[0],0)
    def test_food_preview_http_offline_and_role(self):
        self.assertEqual(self.get('/api/food-preview-destination',False,data={})[0],401)
        self.assertEqual(self.get('/api/food-preview-destination',data={},origin='https://example.com')[0],403)
        st,raw=self.get('/api/food-preview-destination',data={});self.assertEqual(st,200);target=json.loads(raw)
        source={'organizationId':'2a17b944-5d32-426a-b73d-8ae2a870db86','unitId':str(uuid.uuid4())}
        draft={'schema':'anna.commercial.order-draft.v1','source':'anna-food',**source,'status':'draft_only','currency':'BRL','paymentStatus':'not_registered','fiscalStatus':'not_issued','idempotencyKey':'anna-food:'+str(uuid.uuid4()),'items':[{'title':'Quentinha fictícia','unitPriceCents':2000,'quantityMillis':1000}],'totalCents':2000}
        e={'schema':'anna.food.pdv-preview.v1','target':target,'source':source,'drafts':[draft],'split':[1000,1000],'status':'preview_only'}
        st,raw=self.get('/api/food-batch-preview',data={'envelope':e});self.assertEqual(st,200);self.assertEqual(json.loads(raw)['totalCents'],2000);self.assertFalse(json.loads(raw)['canPost'])
        self.assertEqual(self.get('/api/food-batch-preview',data={'envelope':{**e,'target':{**target,'instance':str(uuid.uuid4())}}})[0],400)
        self.assertEqual(self.get('/api/operator-create',data={'code':'foodstaff','name':'Caixa fictício','pin':'123456'})[0],200)
        _,raw=self.get('/api/login',False,data={'code':'foodstaff','pin':'123456'});cashier=json.loads(raw)['token']
        self.assertEqual(self.get('/api/food-preview-destination',cashier,data={})[0],403)
        self.assertEqual(self.get('/api/food-batch-preview',cashier,data={'envelope':e})[0],403)
        with self.db.connect() as c:self.assertEqual(c.execute('SELECT count(*) FROM sales').fetchone()[0],0)
    def test_private_balance_temporary_scoped_and_current(self):
        rid=lambda:str(uuid.uuid4())
        first=self.db.save_customer(rid(),{'name':'Cliente fictício A','phone':'86999990000'})['id']
        second=self.db.save_customer(rid(),{'name':'Cliente fictício B'})['id']
        self.db.save_opening_credit(rid(),{'customer':first,'amount':1500,'cutoff':'2026-01-01','confirmed':True})
        self.db.save_opening_credit(rid(),{'customer':second,'amount':9000,'cutoff':'2026-01-01','confirmed':True})
        issue={'customer':first,'minutes':15,'confirmed':True}
        self.assertEqual(self.get('/api/private-access-issue',False,data=issue)[0],401)
        self.assertEqual(self.get('/api/private-access-issue',data={**issue,'confirmed':False})[0],400)
        status,raw=self.get('/api/private-access-issue',data=issue);self.assertEqual(status,200);code=json.loads(raw)['code']
        self.assertEqual(self.get('/api/private-balance',False,data={'code':code},origin='https://example.com')[0],403)
        self.assertEqual(self.get('/api/private-balance',False,data={'code':code,'customer':second})[0],400)
        self.assertEqual(self.get('/api/credit-account?id='+first,code)[0],401)
        status,raw=self.get('/api/private-balance',False,data={'code':code});self.assertEqual(status,200)
        r=json.loads(raw);self.assertEqual(r['balance'],1500);self.assertEqual(r['customer'],'Cliente fictício A');self.assertNotIn(first,raw.decode());self.assertNotIn('86999990000',raw.decode());self.assertNotIn('Cliente fictício B',raw.decode())
        sh=self.db.open(rid(),{'opening':0});self.db.settle_credit(rid(),{'shift':sh['shift'],'customer':first,'expectedBalance':1500,'amount':500,'method':'dinheiro'})
        self.assertEqual(json.loads(self.get('/api/private-balance',False,data={'code':code})[1])['balance'],1000)
        new=json.loads(self.get('/api/private-access-issue',data=issue)[1])['code'];self.assertNotEqual(new,code)
        self.assertEqual(self.get('/api/private-balance',False,data={'code':code})[0],401)
        self.assertEqual(self.get('/api/private-access-revoke',data={'customer':first})[0],200)
        self.assertEqual(self.get('/api/private-balance',False,data={'code':new})[0],401)
        self.assertEqual(self.get('/api/operator-create',data={'code':'cash-private','name':'Caixa fictício','pin':'123456'})[0],200)
        cashier=json.loads(self.get('/api/login',False,data={'code':'cash-private','pin':'123456'})[1])['token']
        self.assertEqual(self.get('/api/private-access-issue',cashier,data=issue)[0],403)
        self.assertEqual(self.get('/api/private-access-revoke',cashier,data={'customer':first})[0],403)
        self.assertEqual(self.get('/consulta-particular.html',False)[0],200)
    def test_private_balance_expiry_hash_and_attempt_limit(self):
        cid=self.db.save_customer(str(uuid.uuid4()),{'name':'Fictício'})['id'];t=[10]
        broker=PrivateBalanceAccess(self.db,clock=lambda:t[0],wall=lambda:10000+t[0])
        code=broker.issue(cid,15,True)['code']
        self.assertEqual(broker.inspect(code)[1],200);self.assertNotIn(code,str(broker.records))
        t[0]+=901;self.assertEqual(broker.inspect(code)[1],401);self.assertEqual(broker.records,{})
        for i in range(59):broker.inspect('invalid')
        self.assertEqual(broker.inspect('invalid')[1],429)
        t[0]+=61;self.assertEqual(broker.inspect('invalid')[1],401)
    def test_private_balance_managed_pilot_is_disabled(self):
        managed=make_server(self.db,'fixture-secret',grant_guard=object());thread=threading.Thread(target=managed.serve_forever,daemon=True);thread.start();old=self.base
        try:
            self.base=f'http://127.0.0.1:{managed.server_port}'
            self.assertEqual(self.get('/consulta-particular.html',False)[0],404)
            self.assertEqual(self.get('/api/private-balance',False,data={'code':'x'*43})[0],404)
            self.assertEqual(self.get('/api/private-access-issue',data={'customer':'fake','minutes':15,'confirmed':True})[0],403)
        finally:
            self.base=old;managed.shutdown();managed.server_close();thread.join()
    def test_fiscal_profile_admin_only(self):
        product=self.db.catalog('7890003')[0]['id'];path='/api/fiscal-profile?id='+product
        self.assertEqual(self.get(path,False)[0],401);self.assertEqual(self.get(path)[0],200)
        data={'id':str(uuid.uuid4()),'data':{'product':product,'revision':0,'ncm':'12345678','cest':'','gtin':'12345670','origin':'0'}}
        self.assertEqual(self.get('/api/operator-create',data={'code':'fiscalcash','name':'Caixa fictício','pin':'123456'})[0],200)
        _,raw=self.get('/api/login',False,data={'code':'fiscalcash','pin':'123456'});cashier=json.loads(raw)['token']
        self.assertEqual(self.get(path,cashier)[0],403);self.assertEqual(self.get('/api/fiscal-profile',cashier,data=data)[0],403);self.assertEqual(self.get('/api/fiscal-overview',cashier)[0],403);self.assertEqual(self.get('/api/fiscal-overview',False)[0],401)
        status,raw=self.get('/api/fiscal-profile',data=data);self.assertEqual(status,200);self.assertFalse(json.loads(raw)['canIssue']);overview=json.loads(self.get('/api/fiscal-overview?status=informado')[1]);self.assertEqual(overview['matched'],1);self.assertFalse(overview['canIssue'])
    def test_vertical_draft_route_readonly_and_admin_only(self):
        d={'schema':'anna.commercial.order-draft.v1','source':'anna-food','organizationId':self.db.scope[0],'unitId':self.db.scope[1],'status':'draft_only','currency':'BRL','paymentStatus':'not_registered','fiscalStatus':'not_issued','idempotencyKey':'anna-food:fixture','items':[{'title':'Pedido fictício','unitPriceCents':1250,'quantityMillis':2000}],'totalCents':2500}
        self.assertEqual(self.get('/api/commercial-draft-preview',False,data={'draft':d})[0],401)
        self.assertEqual(self.get('/api/commercial-draft-preview',data={'draft':d},origin='https://example.com')[0],403)
        before=self.db.state()
        status,raw=self.get('/api/commercial-draft-preview',data={'draft':d});self.assertEqual(status,200);self.assertFalse(json.loads(raw)['canPost'])
        self.assertEqual(self.db.state(),before)
        self.assertEqual(self.get('/api/commercial-draft-preview',data={'draft':{**d,'unitId':'other'}})[0],400)
        self.assertEqual(self.get('/api/operator-create',data={'code':'draftcash','name':'Caixa fictício','pin':'123456'})[0],200)
        _,raw=self.get('/api/login',False,data={'code':'draftcash','pin':'123456'});cashier=json.loads(raw)['token']
        self.assertEqual(self.get('/api/commercial-draft-preview',cashier,data={'draft':d})[0],403)
        self.assertEqual(self.get('/api/store-segment',cashier)[0],403)
        self.assertEqual(self.get('/api/store-segment',cashier,data={'id':str(uuid.uuid4()),'data':{'segment':'market'}})[0],403)
    def test_contingency_catalog_is_scoped_minimized_readonly(self):
        self.assertEqual(self.get('/api/contingency-catalog',False)[0],401)
        before=self.db.state();status,raw=self.get('/api/contingency-catalog');self.assertEqual(status,200);d=json.loads(raw)
        self.assertEqual(d['instance'],before['instance']);self.assertEqual(d['terminal'],before['terminal']);self.assertEqual(len(d['products']),3)
        self.assertTrue(all(set(p)=={'id','sku','name','price','revision','unit'} for p in d['products']));self.assertNotIn('customers',d);self.assertEqual(self.db.state(),before)
        self.assertEqual(self.get('/api/operator-create',data={'code':'caixa','name':'Caixa fictício','pin':'123456'})[0],200)
        status,raw=self.get('/api/login',False,data={'code':'caixa','pin':'123456'});self.assertEqual(status,200);r=json.loads(self.get('/api/contingency-catalog',json.loads(raw)['token'])[1]);self.assertEqual(r['operator'],'pdv-user-caixa');self.assertEqual(r['products'],d['products'])
    def test_contingency_draft_status_and_sale_idempotency(self):
        key=str(uuid.uuid4());self.assertEqual(self.get('/api/draft-status?id='+key,False)[0],401)
        self.assertEqual(json.loads(self.get('/api/draft-status?id='+key)[1])['state'],'unrecorded')
        p=self.db.catalog('7890003')[0];sh=self.db.open(str(uuid.uuid4()),{'opening':0})
        body={'id':key,'data':{'shift':sh['shift'],'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':250}],'cashReceived':250}}
        self.assertEqual(self.get('/api/sale',data=body)[0],200);self.assertEqual(self.get('/api/sale',data=body)[0],200)
        self.assertEqual(json.loads(self.get('/api/draft-status?id='+key)[1]),{'state':'confirmed','id':key,'total':250})
        self.assertEqual(self.db.state()['current']['sales'],1)
        self.assertEqual(self.get('/api/operator-create',data={'code':'caixa','name':'Caixa fictício','pin':'123456'})[0],200)
        status,raw=self.get('/api/login',False,data={'code':'caixa','pin':'123456'});self.assertEqual(status,200)
        self.assertEqual(json.loads(self.get('/api/draft-status?id='+key,json.loads(raw)['token'])[1]),{'state':'conflict'})
    def test_receipt_reprint_minimized_and_scoped(self):
        def cmd(route,body,token=True):
            status,raw=self.get('/api/'+route,token,data={'id':str(uuid.uuid4()),'data':body})
            self.assertEqual(status,200,raw);return json.loads(raw)
        p=self.db.catalog('7890003')[0];shift=cmd('open',{'opening':0})['shift']
        sale=cmd('sale',{'shift':shift,'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':250}],'cashReceived':500})
        path='/api/receipt?code='+sale['id'][:8]
        self.assertEqual(self.get(path,False)[0],401)
        status,raw=self.get(path);self.assertEqual(status,200);r=json.loads(raw)
        self.assertEqual(r['change'],250);self.assertEqual(r['total'],250);self.assertEqual(r['created_at'],sale['created_at'])
        self.assertNotIn('cost',r['items'][0]);self.assertNotIn('customer',r);self.assertNotIn('warnings',r)
        self.assertEqual(self.get('/api/receipt?code=abc')[0],400)
        self.assertEqual(self.get('/api/operator-create',data={'code':'reprint','name':'Fictício','pin':'123456'})[0],200)
        status,raw=self.get('/api/login',False,data={'code':'reprint','pin':'123456'})
        self.assertEqual(status,200);token=json.loads(raw)['token']
        self.assertEqual(self.get(path,token)[0],400)
        # no side effect when querying original receipt, never repeats the sale
        self.assertEqual(self.db.state()['current']['sales'],1)
        cmd('close',{'shift':shift,'counted':250})
        shift2=cmd('open',{'opening':0},token)['shift']
        own=cmd('sale',{'shift':shift2,'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}],'payments':[{'method':'pix_manual','amount':250}],'cashReceived':0},token)
        ownpath='/api/receipt?code='+own['id'][:8]
        status,raw=self.get(ownpath,token);self.assertEqual(status,200)
        self.assertEqual(json.loads(raw)['payments'],{'pix_manual':250})
        self.assertEqual(self.get(ownpath)[0],200)
        self.assertEqual(self.get(path,token)[0],400)
    def test_shift_history_and_reading_access(self):
        from core import local_today
        day=local_today().isoformat();query='/api/shift-history?start='+day+'&end='+day
        def cmd(route,body,token=True):
            status,raw=self.get('/api/'+route,token,data={'id':str(uuid.uuid4()),'data':body})
            self.assertEqual(status,200,raw);return json.loads(raw)
        mine=cmd('open',{'opening':420})['shift'];cmd('close',{'shift':mine,'counted':400})
        self.assertEqual(self.get(query,False)[0],401)
        rows=json.loads(self.get(query)[1])['rows'];self.assertEqual(len(rows),1);self.assertEqual(rows[0]['counted'],400)
        closed=json.loads(self.get('/api/shift-detail?id='+mine)[1]);self.assertEqual(closed['difference'],-20)
        self.assertEqual(self.get('/api/operator-create',data={'code':'history','name':'Fictício','pin':'123456'})[0],200)
        _,raw=self.get('/api/login',False,data={'code':'history','pin':'123456'});token=json.loads(raw)['token']
        self.assertEqual(json.loads(self.get(query,token)[1])['rows'],[])
        self.assertEqual(self.get('/api/shift-detail?id='+mine,token)[0],400)
        own=cmd('open',{'opening':0},token)['shift'];rows=json.loads(self.get(query,token)[1])['rows']
        self.assertEqual([x['id'] for x in rows],[own])
        self.assertEqual(json.loads(self.get('/api/shift-detail?id='+own,token)[1])['expected'],0)
        self.assertEqual(len(json.loads(self.get(query)[1])['rows']),2)
        self.assertEqual(len(json.loads(self.get(query+'&operator=pdv-user-history')[1])['rows']),1)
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
        # The server deliberately rejects unauthorized uploads before reading their body.
        # Verify early rejection by sending only headers, avoiding TCP BrokenPipe on larger backups.
        import http.client
        def early_rejection(token,origin):
            h=http.client.HTTPConnection('127.0.0.1',self.s.server_port,timeout=5)
            try:
                h.putrequest('POST','/api/backup-recovery');h.putheader('Content-Type','application/octet-stream');h.putheader('Origin',origin);h.putheader('Content-Length',str(len(raw)))
                if token:h.putheader('Authorization','Bearer fixture-secret')
                h.endheaders();res=h.getresponse();res.read();return res.status
            finally:h.close()
        self.assertEqual(early_rejection(False,self.base),401);self.assertEqual(early_rejection(True,'http://evil.invalid'),403)
        status,r=upload();self.assertEqual(status,200);self.assertFalse(r['activeDatabaseChanged'])
        self.assertEqual(self.db.state()['store'],'Loja fictícia')
    def test_cashier_permissions_sessions_and_shift_ownership(self):
        op={'code':'caixa01','name':'Operador fictício','pin':'123456'}
        self.assertEqual(self.get('/api/operator-create',False,data=op)[0],401)
        self.assertEqual(self.get('/api/operator-create',data=op,origin='http://evil.invalid')[0],403)
        code,raw=self.get('/api/operator-create',data=op);self.assertEqual(code,200);record=json.loads(raw)
        self.assertNotIn(b'123456',raw);self.assertNotIn(b'pin_hash',raw)
        self.assertEqual(self.get('/api/login',False,data={'code':'caixa01','pin':'999999'})[0],401)
        code,raw=self.get('/api/login',False,data={'code':'caixa01','pin':'123456'});self.assertEqual(code,200);token=json.loads(raw)['token']
        state=json.loads(self.get('/api/state',token)[1]);self.assertEqual(state['role'],'cashier');self.assertEqual(state['operator'],'pdv-user-caixa01')
        code,raw=self.get('/api/catalog',token);self.assertEqual(code,200);self.assertNotIn('cost',json.loads(raw)[0])
        for path in ['/api/backup','/api/operators','/api/report','/api/stock-history','/api/lot-count-history','/api/purchase-lots','/api/sales-history','/api/purchases']:
            self.assertEqual(self.get(path,token)[0],403,path)
        self.assertEqual(self.get('/api/weight-label',False)[0],401)
        self.assertEqual(self.get('/api/weight-label',token)[0],200)
        for path in ['/api/product','/api/adjust','/api/stock-count','/api/lot-count','/api/return','/api/brand','/api/weight-label','/api/opening-credit','/api/opening-credit-adjust','/api/opening-credit-reverse','/api/purchase','/api/operator-create','/api/operator-update','/api/quote-cancel']:
            self.assertEqual(self.get(path,token,data={})[0],403,path)
        self.assertEqual(self.get('/api/state','not-a-session')[0],401)
        sh=self.db.open(str(uuid.uuid4()),{'opening':0})
        occupied=json.loads(self.get('/api/state',token)[1]);self.assertTrue(occupied['occupied']);self.assertIsNone(occupied['current'])
        data={'id':str(uuid.uuid4()),'data':{'shift':sh['shift'],'counted':0}}
        self.assertEqual(self.get('/api/close',token,data=data)[0],400)
        self.db.close(str(uuid.uuid4()),{'shift':sh['shift'],'counted':0})
        code,raw=self.get('/api/open',token,data={'id':str(uuid.uuid4()),'data':{'opening':100}});self.assertEqual(code,200);shift=json.loads(raw)
        self.assertEqual(shift['operator'],'pdv-user-caixa01')
        self.assertEqual(self.get('/api/operator-update',data={'code':'caixa01','revision':record['revision'],'action':'disable'})[0],400)
        p=self.db.catalog('7890003')[0]
        sale={'id':str(uuid.uuid4()),'data':{'shift':shift['shift'],'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':250}],'cashReceived':250}}
        self.assertEqual(self.get('/api/sale',token,data=sale)[0],200)
        self.assertEqual(self.get('/api/close',token,data={'id':str(uuid.uuid4()),'data':{'shift':shift['shift'],'counted':350}})[0],200)
        self.assertEqual(self.get('/api/operator-update',data={'code':'caixa01','revision':record['revision'],'action':'disable'})[0],200)
        self.assertEqual(self.get('/api/state',token)[0],401)
        self.assertEqual(self.get('/api/login',False,data={'code':'caixa01','pin':'123456'})[0],401)
        with self.db.connect() as c:self.assertEqual(c.execute('SELECT operator FROM sales').fetchone()[0],'pdv-user-caixa01')
    def test_operator_pin_reset_revokes_session_and_rate_limit(self):
        code,r=self.get('/api/operator-create',data={'code':'caixa02','name':'Outro fictício','pin':'123456'})
        self.assertEqual(code,200);rev=json.loads(r)['revision']
        code,r=self.get('/api/login',False,data={'code':'caixa02','pin':'123456'});self.assertEqual(code,200);token=json.loads(r)['token']
        self.assertEqual(self.get('/api/operator-update',data={'code':'caixa02','revision':rev,'action':'reset-pin','pin':'987654'})[0],200)
        self.assertEqual(self.get('/api/state',token)[0],401)
        for _ in range(5):self.assertEqual(self.get('/api/login',False,data={'code':'caixa02','pin':'123456'})[0],401)
        self.assertEqual(self.get('/api/login',False,data={'code':'caixa02','pin':'987654'})[0],429)
        with self.db.connect() as c:
            row=c.execute('SELECT salt,pin_hash FROM local_operators WHERE code=?',('caixa02',)).fetchone()
            self.assertEqual(len(row['salt']),16);self.assertEqual(len(row['pin_hash']),32)
            self.assertNotEqual(row['pin_hash'],b'987654')
            self.assertEqual(c.execute('SELECT count(*) FROM operator_events').fetchone()[0],2)
    def test_two_paired_pdvs_shared_stock_independent_shifts_and_revocation(self):
        for code in ('caixa01','caixa02'):
            self.assertEqual(self.get('/api/operator-create',data={'code':code,'name':'Operador '+code,'pin':'123456'})[0],200)
        status,body=self.get('/api/terminal-create',data={'code':'PDV-02','name':'Caixa 02'});self.assertEqual(status,200);term=json.loads(body);secret=term['pairingKey']
        self.assertNotIn(secret.encode(),self.get('/api/terminals')[1])
        self.assertEqual(self.get('/api/login',False,data={'code':'caixa02','pin':'123456','terminal':'PDV-02','pairingKey':'invalid'})[0],401)
        _,a=self.get('/api/login',False,data={'code':'caixa01','pin':'123456'})
        _,b=self.get('/api/login',False,data={'code':'caixa02','pin':'123456','terminal':'PDV-02','pairingKey':secret})
        t1=json.loads(a)['token'];t2=json.loads(b)['token']
        self.assertEqual(json.loads(self.get('/api/state',t1)[1])['terminal'],'PDV-01');self.assertEqual(json.loads(self.get('/api/state',t2)[1])['terminal'],'PDV-02')
        sh1=json.loads(self.get('/api/open',t1,data={'id':str(uuid.uuid4()),'data':{'opening':0}})[1])
        sh2=json.loads(self.get('/api/open',t2,data={'id':str(uuid.uuid4()),'data':{'opening':0}})[1])
        self.assertNotEqual(sh1['shift'],sh2['shift'])
        self.assertEqual(self.get('/api/login',False,data={'code':'caixa01','pin':'123456','terminal':'PDV-02','pairingKey':secret})[0],409)
        p=self.db.catalog('7890003')[0]
        for token,sh in ((t1,sh1),(t2,sh2)):
            data={'id':str(uuid.uuid4()),'data':{'shift':sh['shift'],'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':250}],'cashReceived':250}}
            self.assertEqual(self.get('/api/sale',token,data=data)[0],200)
        self.assertEqual(self.db.catalog('7890003')[0]['stock'],-2000)
        self.assertEqual(self.get('/api/terminal-update',data={'code':'PDV-02','revision':term['revision'],'action':'rotate-key'})[0],400)
        self.assertEqual(self.get('/api/close',t2,data={'id':str(uuid.uuid4()),'data':{'shift':sh2['shift'],'counted':250}})[0],200)
        status,body=self.get('/api/terminal-update',data={'code':'PDV-02','revision':term['revision'],'action':'rotate-key'});self.assertEqual(status,200);new=json.loads(body)['pairingKey'];self.assertNotEqual(new,secret)
        self.assertEqual(self.get('/api/state',t2)[0],401)
        self.assertEqual(self.get('/api/login',False,data={'code':'caixa02','pin':'123456','terminal':'PDV-02','pairingKey':secret})[0],401)
        self.assertEqual(self.get('/api/login',False,data={'code':'caixa02','pin':'123456','terminal':'PDV-02','pairingKey':new})[0],200)
        from datetime import datetime,timezone,timedelta
        day=datetime.now(timezone(timedelta(hours=-3))).date().isoformat()
        report=self.db.sales_report(day,day);self.assertCountEqual([(x['terminal'],x['operator']) for x in report['groups']],[('PDV-01','pdv-user-caixa01'),('PDV-02','pdv-user-caixa02')])
    def test_lan_validation_rejects_wildcards_public_and_wrong_subnets(self):
        self.assertEqual(str(validate_lan('192.168.1.20','192.168.1.0/24')),'192.168.1.0/24')
        for addr,net in [('0.0.0.0','0.0.0.0/0'),('8.8.8.8','8.8.8.0/24'),('192.168.2.20','192.168.1.0/24'),('10.0.0.1','10.0.0.0/8'),('127.0.0.1','127.0.0.0/8')]:
            with self.assertRaises(ValueError):validate_lan(addr,net)
        with self.assertRaises(ValueError):make_server(self.db,'secret',bind='192.168.1.20')
    @unittest.skipUnless(shutil.which('openssl'),'OpenSSL is needed only for the ephemeral TLS fixture')
    def test_tls_loopback_lan_fixture_requires_pairing_and_origin(self):
        folder=pathlib.Path(self.tmp.name);cert=folder/'fixture.pem';key=folder/'fixture-key.pem'
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',str(key),'-out',str(cert)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=15)
        ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.minimum_version=ssl.TLSVersion.TLSv1_2;ctx.load_cert_chain(cert,key)
        https=make_server(self.db,'test-bootstrap',0,'127.0.0.1',ipaddress.ip_network('127.0.0.0/8'),ctx);t=threading.Thread(target=https.serve_forever,daemon=True);t.start()
        try:
            base='https://127.0.0.1:'+str(https.server_port);trust=ssl.create_default_context(cafile=str(cert))
            def call(path,d=None,token=None,origin=None):
                h={}
                if d is not None:h.update({'Content-Type':'application/json','Origin':origin or base})
                if token:h['Authorization']='Bearer '+token
                try:
                    with urllib.request.urlopen(urllib.request.Request(base+path,data=json.dumps(d).encode() if d is not None else None,headers=h),context=trust,timeout=5) as r:return r.status,json.loads(r.read())
                except urllib.error.HTTPError as e:return e.code,json.loads(e.read())
            self.assertTrue(call('/api/login-config')[1]['pairingRequired'])
            self.assertEqual(call('/api/operator-create',{'code':'caixa03','name':'Operador fictício','pin':'123456'},'test-bootstrap')[0],200)
            _,term=call('/api/terminal-create',{'code':'PDV-03','name':'Caixa 03'},'test-bootstrap')
            self.assertEqual(call('/api/login',{'code':'caixa03','pin':'123456'})[0],401)
            d={'code':'caixa03','pin':'123456','terminal':'PDV-03','pairingKey':term['pairingKey']}
            self.assertEqual(call('/api/login',d,origin='http://evil.invalid')[0],403)
            code,session=call('/api/login',d);self.assertEqual(code,200)
            self.assertEqual(call('/api/state',token=session['token'])[1]['terminal'],'PDV-03')
            self.assertEqual(call('/api/operators',token=session['token'])[0],403)
        finally:https.shutdown();https.server_close();t.join()
    def test_no_duplicate_post(self):
        d={'id':str(uuid.uuid4()),'data':{'opening':500}}
        a=self.get('/api/open',data=d);b=self.get('/api/open',data=d);self.assertEqual(a[0],b[0]);self.assertEqual(json.loads(a[1]),json.loads(b[1]))
        d['data']['opening']=1000;self.assertEqual(self.get('/api/open',data=d)[0],400)
if __name__=='__main__':unittest.main()
