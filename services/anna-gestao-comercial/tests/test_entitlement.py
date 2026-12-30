import base64, json, pathlib, sys, tempfile, time, unittest, uuid, threading, urllib.request, urllib.error, subprocess
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from Crypto.PublicKey import ECC
from Crypto.Signature import eddsa
from core import Database, RuleError
from entitlement import GrantGuard, activate_grant, stored_grant, database_instance, prepare_managed, prohibit_managed_demo, require_managed, verify_grant, read_public
from server import make_server
ORG='11111111-1111-4111-8111-111111111111'
STORE='22222222-2222-4222-8222-222222222222'
SUB='33333333-3333-4333-8333-333333333333'
NOW=1798650000
def b64(raw):return base64.urlsafe_b64encode(raw).decode().rstrip('=')
def json64(obj):return b64(json.dumps(obj,separators=(',',':')).encode())
class Entitlement(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.key=ECC.generate(curve='Ed25519');self.trust=('fixture',self.key.public_key())
        self.db=Database(pathlib.Path(self.tmp.name)/'new.sqlite',ORG,STORE)
        self.instance=prepare_managed(self.db);self.wall=NOW
    def tearDown(self):self.tmp.cleanup()
    def claims(self,**kwargs):return {'iss':'anna-one-commerce','aud':'anna-commerce-pdv','sub':SUB,'org':ORG,'store':STORE,'instance':self.instance,'iat':NOW,'nbf':NOW,'exp':NOW+86400,'jti':str(uuid.uuid4()),'mode':'exclusive-pilot','role':'master',**kwargs}
    def sign(self,c,header=None,key=None):
        h=json64(header or {'alg':'EdDSA','typ':'ANNA-COMMERCE-GRANT','kid':'fixture'});p=json64(c);msg=h+'.'+p
        return msg+'.'+b64(eddsa.new(key or self.key,'rfc8032').sign(msg.encode()))
    def verified(self,c):return verify_grant(self.sign(c),self.trust,ORG,STORE,self.instance)
    def test_read_public_and_signature(self):
        pub=pathlib.Path(self.tmp.name)/'anchor.json';pub.write_text(json.dumps({'kid':'fixture','publicKey':b64(self.key.public_key().export_key(format='raw'))}))
        c=self.claims();token=self.sign(c)
        self.assertEqual(verify_grant(token,read_public(pub),ORG,STORE,self.instance),c)
        h,p,s=token.split('.')
        for bad in [h+'.'+json64({**c,'exp':NOW+2*86400})+'.'+s,self.sign(c,key=ECC.generate(curve='Ed25519')),self.sign(c,{'alg':'none','typ':'ANNA-COMMERCE-GRANT','kid':'fixture'}),self.sign(c,{'alg':'EdDSA','typ':'ANNA-COMMERCE-GRANT','kid':'other'})]:
            with self.assertRaises(RuleError):verify_grant(bad,self.trust,ORG,STORE,self.instance)
    def test_issuer_webcrypto_interop_vector(self):
        fixture=json.loads(pathlib.Path(__file__).with_name('entitlement-vector.json').read_text())
        anchor=pathlib.Path(self.tmp.name)/'interop.json';anchor.write_text(json.dumps({'kid':fixture['kid'],'publicKey':fixture['publicKey']}))
        c=verify_grant(fixture['grant'],read_public(anchor),fixture['org'],fixture['store'],fixture['instance'])
        self.assertEqual(c['sub'],SUB);self.assertEqual(c['exp'],NOW+86400)
    def test_strict_scope_and_times(self):
        for c in [self.claims(org=SUB),self.claims(store=SUB),self.claims(instance=str(uuid.uuid4())),self.claims(role='cashier'),self.claims(mode='production'),self.claims(exp=NOW+31*86400),self.claims(iat=True),self.claims(aud='other')]:
            with self.assertRaises(RuleError):self.verified(c)
        with self.assertRaises(RuleError):GrantGuard(self.db,self.verified(self.claims(iat=NOW+500,nbf=NOW+500,exp=NOW+86400)),clock=lambda:self.wall)
    def test_isolated_empty_database_and_demo_rejection(self):
        require_managed(self.db);self.assertEqual(self.db.catalog(),[])
        with self.assertRaises(RuleError):prohibit_managed_demo(self.db.path)
        with self.assertRaises(RuleError):prepare_managed(self.db)
        other=Database(self.db.path,ORG,SUB)
        with self.assertRaises(RuleError):require_managed(other)
        self.assertEqual(database_instance(self.db),self.instance)
    def test_cli_prepares_only_new_scope_and_refuses_demo_or_unverified_grant(self):
        root=pathlib.Path(__file__).resolve().parents[1]
        path=pathlib.Path(self.tmp.name)/'cli.sqlite'
        opts=['--data',str(path),'--organization',ORG,'--store',STORE]
        def run(args):return subprocess.run([sys.executable,str(root/'server.py'),*args],capture_output=True,text=True,timeout=10)
        prep=run(['--prepare-installation',*opts]);self.assertEqual(prep.returncode,0,prep.stderr)
        info=json.loads(prep.stdout);self.assertEqual(info['organization'],ORG);self.assertEqual(info['store'],STORE)
        req=pathlib.Path(self.tmp.name)/'installation.json';out=run(['--installation-info',*opts,'--request-file',str(req)]);self.assertEqual(out.returncode,0,out.stderr);self.assertEqual(json.loads(req.read_text()),info)
        self.assertNotEqual(run(['--installation-info',*opts,'--request-file',str(req)]).returncode,0)
        self.assertNotEqual(run(['--prepare-installation',*opts]).returncode,0)
        self.assertNotEqual(run(['--data',str(path),'--no-browser']).returncode,0)
        g=pathlib.Path(self.tmp.name)/'grant.txt';g.write_text('invalid');a=pathlib.Path(self.tmp.name)/'public.json';a.write_text(json.dumps({'kid':'fixture','publicKey':b64(self.key.public_key().export_key(format='raw'))}))
        self.assertNotEqual(run(['--managed-pilot',*opts,'--grant',str(g),'--issuer-key',str(a),'--no-browser']).returncode,0)
        db=Database(path,ORG,STORE);self.assertEqual(db.catalog(),[]);self.assertEqual(database_instance(db),info['instance'])
    def test_expiry_and_renewal_rollback(self):
        claims=self.verified(self.claims());g=GrantGuard(self.db,claims,clock=lambda:self.wall)
        self.assertTrue(g.status(write=True)['active']);self.wall=NOW+900;self.assertTrue(g.status(write=True)['active'])
        self.wall=NOW;self.assertFalse(g.status()['active']);self.wall=NOW+86400;self.assertFalse(g.status(write=True)['active'])
        self.assertFalse(GrantGuard(self.db,claims,clock=lambda:self.wall).status()['active'])
        renewed=self.verified(self.claims(iat=self.wall,nbf=self.wall,exp=self.wall+86400))
        self.assertTrue(GrantGuard(self.db,renewed,clock=lambda:self.wall).status(write=True)['active']);self.assertFalse(g.status(write=True)['active'])
        with self.assertRaises(RuleError):GrantGuard(self.db,claims,clock=lambda:self.wall)
        with self.assertRaises(RuleError):GrantGuard(self.db,self.verified(self.claims(sub=STORE,iat=self.wall+1,nbf=self.wall+1,exp=self.wall+86401)),clock=lambda:self.wall)
    def test_persisted_renewal_and_suspension_atomic(self):
        first=self.sign(self.claims());g=activate_grant(self.db,first,self.trust,clock=lambda:self.wall)
        self.assertEqual(stored_grant(self.db),first);self.assertTrue(g.status()['active'])
        self.assertTrue(g.suspend()['suspended'])
        self.assertFalse(activate_grant(self.db,stored_grant(self.db),self.trust,clock=lambda:self.wall).status()['active'])
        with self.assertRaises(RuleError):activate_grant(self.db,first,self.trust,clock=lambda:self.wall,require_active=True)
        self.wall+=60
        bad=self.sign(self.claims(store=SUB,iat=self.wall,nbf=self.wall,exp=self.wall+86400))
        with self.assertRaises(RuleError):activate_grant(self.db,bad,self.trust,clock=lambda:self.wall,require_active=True)
        self.assertEqual(stored_grant(self.db),first)
        latest=self.sign(self.claims(iat=self.wall,nbf=self.wall,exp=self.wall+86400))
        self.assertTrue(activate_grant(self.db,latest,self.trust,clock=lambda:self.wall,require_active=True).status(write=True)['active'])
        self.assertEqual(stored_grant(self.db),latest);self.assertFalse(g.status()['active'])
        self.assertTrue(activate_grant(self.db,stored_grant(self.db),self.trust,clock=lambda:self.wall).status()['active'])
        with self.db.connect() as c:
            events=[json.loads(x[0])['event'] for x in c.execute("SELECT value FROM meta WHERE key LIKE 'managed_event:%'")]
            self.assertCountEqual(events,['activate','suspend','renew'])
    def test_renewal_http_requires_admin_and_signed_scope(self):
        initial=self.sign(self.claims());g=activate_grant(self.db,initial,self.trust,clock=lambda:self.wall)
        server=make_server(self.db,'fixture-secret',grant_guard=g,trust_anchor=self.trust)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        base=f'http://127.0.0.1:{server.server_port}'
        def post(path,body,token='fixture-secret',origin=None):
            headers={'Content-Type':'application/json','Origin':origin or base}
            if token:headers['Authorization']='Bearer '+token
            try:
                with urllib.request.urlopen(urllib.request.Request(base+path,data=json.dumps(body).encode(),headers=headers),timeout=5) as r:return r.status,json.loads(r.read())
            except urllib.error.HTTPError as e:
                try:return e.code,json.loads(e.read())
                finally:e.close()
        try:
            self.assertEqual(post('/api/operator-create',{'code':'ops','name':'Fixture','pin':'123456'})[0],200)
            _,op=post('/api/login',{'code':'ops','pin':'123456'},token=None)
            self.assertEqual(post('/api/entitlement-suspend',{'confirm':True},op['token'])[0],403)
            self.assertEqual(post('/api/entitlement-suspend',{'confirm':True},origin='https://evil.invalid')[0],403)
            self.assertEqual(post('/api/entitlement-suspend',{'confirm':False})[0],400)
            status,result=post('/api/entitlement-suspend',{'confirm':True});self.assertEqual(status,200);self.assertTrue(result['suspended'])
            self.assertEqual(post('/api/entitlement-renew',{'grant':initial})[0],400)
            self.wall+=120
            latest=self.sign(self.claims(iat=self.wall,nbf=self.wall,exp=self.wall+86400))
            self.assertEqual(post('/api/entitlement-renew',{'grant':latest},token=None)[0],401)
            self.assertEqual(post('/api/entitlement-renew',{'grant':latest},token=op['token'])[0],403)
            status,result=post('/api/entitlement-renew',{'grant':latest});self.assertEqual(status,200);self.assertTrue(result['active'])
            self.assertEqual(stored_grant(self.db),latest)
            self.assertEqual(post('/api/open',{'id':str(uuid.uuid4()),'data':{'opening':0}})[0],200)
        finally:server.shutdown();server.server_close();thread.join()
    def test_server_blocks_new_operations_but_preserves_close_and_backup(self):
        g=GrantGuard(self.db,self.verified(self.claims()),clock=lambda:self.wall);server=make_server(self.db,'fixture-secret',grant_guard=g)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        base=f'http://127.0.0.1:{server.server_port}'
        def request(path,data=None):
            headers={'Authorization':'Bearer fixture-secret'}
            if data is not None:headers.update({'Origin':base,'Content-Type':'application/json'})
            try:
                with urllib.request.urlopen(urllib.request.Request(base+path,data=None if data is None else json.dumps(data).encode(),headers=headers),timeout=5) as r:return r.status,r.read()
            except urllib.error.HTTPError as e:
                try:return e.code,e.read()
                finally:e.close()
        def cmd(route,data):return request('/api/'+route,{'id':str(uuid.uuid4()),'data':data})
        try:
            op={'id':str(uuid.uuid4()),'data':{'opening':0}};status,raw=request('/api/open',op);self.assertEqual(status,200);shift=json.loads(raw)['shift']
            self.wall=NOW+86400
            code,prior=request('/api/open',op);self.assertEqual(code,200);self.assertEqual(json.loads(prior)['shift'],shift)
            self.assertEqual(request('/api/open',{**op,'data':{'opening':1}})[0],400)
            self.assertEqual(cmd('cash',{'shift':shift,'delta':100,'reason':'Fixture'})[0],403)
            self.assertEqual(request('/api/operator-create',{'code':'fixture','name':'Teste','pin':'123456'})[0],403)
            self.assertFalse(json.loads(request('/api/state')[1])['entitlement']['active'])
            self.assertEqual(cmd('close',{'shift':shift,'counted':0})[0],200)
            self.assertEqual(request('/api/backup')[0],200)
            self.assertIsNone(self.db.state()['current'])
            self.assertEqual(self.db.state()['last']['difference'],0)
        finally:server.shutdown();server.server_close();thread.join()
