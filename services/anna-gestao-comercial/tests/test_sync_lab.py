import concurrent.futures,copy,http.client,json,pathlib,shutil,ssl,subprocess,sys,tempfile,threading,unittest,uuid
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from core import Database,local_today
from sync_lab import Collector,Queue,SyncError,new_lab_key,public_key,sign,source_snapshot,connection
RID=lambda:str(uuid.uuid4())
class SyncTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=pathlib.Path(self.tmp.name);self.day=local_today().isoformat();self.key=new_lab_key();self.collector=Collector(self.root/'collector.sqlite',self.key)
    def tearDown(self):self.tmp.cleanup()
    def unit(self,org,store):
        db=Database(self.root/(org+'-'+store+'.sqlite'),org,store);db.initialize(seed=True);key=new_lab_key();self.collector.enroll(org,store,db.state()['instance'],public_key(key));q=Queue(self.root/(org+'-'+store+'-queue.sqlite'),db,key,public_key(self.key));return db,key,q
    def sale(self,db,qty=1000):
        p=db.catalog('7890003')[0];s=db.state()['current'] or db.open(RID(),{'opening':0});total=p['price']*qty//1000
        return db.sale(RID(),{'shift':s['shift'],'items':[{'id':p['id'],'qty':qty,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':total}],'cashReceived':total})
    def test_offline_store_isolation_and_consolidated_latest_summary(self):
        a,ka,qa=self.unit('lab-org-a','lab-store-1');b,kb,qb=self.unit('lab-org-a','lab-store-2');other,ko,qo=self.unit('lab-org-b','lab-store-1')
        self.sale(a);self.sale(b,2000);self.sale(other,3000)
        before=a.state();ea=qa.prepare(self.day);eb=qb.prepare(self.day);eo=qo.prepare(self.day);self.assertEqual(a.state(),before)
        self.assertEqual(set(ea['payload']['metrics']),{'sales','grossCents','returns','refundedCents','netCents'});self.assertNotIn('customer',json.dumps(ea));self.assertNotIn('operator',json.dumps(ea));self.assertNotIn('payments',json.dumps(ea))
        def unavailable(p):raise ConnectionError('WAN fixture offline')
        with self.assertRaises(ConnectionError):qa.flush(unavailable)
        self.assertEqual(qa.pending(),[ea]);self.sale(a);new=qa.prepare(self.day);self.assertEqual(new['payload']['revision'],2)
        self.assertEqual(qb.flush(self.collector.ingest),1);self.assertEqual(qo.flush(self.collector.ingest),1)
        self.assertEqual(qa.flush(self.collector.ingest),2);self.assertEqual(qa.flush(self.collector.ingest),0)
        d=self.collector.dashboard('lab-org-a','lab-org-a',self.day);self.assertEqual(d['total']['grossCents'],1000);self.assertEqual(d['total']['sales'],3);self.assertEqual(len(d['stores']),2)
        self.assertEqual(self.collector.dashboard('lab-org-b','lab-org-b',self.day)['total']['grossCents'],750)
        with self.assertRaises(SyncError):self.collector.dashboard('lab-org-a','lab-org-b',self.day)
        self.assertEqual(qa.prepare(self.day),new);self.assertEqual(qa.pending(),[])
        reopened=Queue(qa.path,a,ka,public_key(self.key));self.assertEqual(reopened.pending(),[])
        with connection(self.collector.path) as c:self.assertEqual(c.execute('SELECT count(*) FROM lab_receipts').fetchone()[0],4)
    def test_out_of_order_duplicate_conflict_and_revocation(self):
        a,k,q=self.unit('lab-org-a','lab-store-1');self.sale(a);old=q.prepare(self.day);self.sale(a);new=q.prepare(self.day)
        acknew=self.collector.ingest(new);self.assertEqual(acknew,self.collector.ingest(new));self.assertEqual(q.acknowledge(new,acknew),'accepted')
        ackold=self.collector.ingest(old);self.assertEqual(q.acknowledge(old,ackold),'stale');self.assertEqual(self.collector.dashboard('lab-org-a','lab-org-a',self.day)['total']['grossCents'],500)
        changed=copy.deepcopy(new['payload']);changed['metrics'].update(grossCents=700,netCents=700)
        with self.assertRaises(SyncError):self.collector.ingest(sign(changed,k))
        tampered=copy.deepcopy(new);tampered['payload']['metrics'].update(grossCents=800,netCents=800)
        with self.assertRaises(SyncError):self.collector.ingest(tampered)
        alt=Database(self.root/'alternate.sqlite','lab-org-a','lab-store-1');alt.initialize(seed=True)
        with self.assertRaises(SyncError):self.collector.enroll(*alt.scope,alt.state()['instance'],public_key(new_lab_key()))
        with self.assertRaises(SyncError):Queue(q.path,alt,k,public_key(self.key))
        self.collector.revoke(*a.scope);self.sale(a);third=q.prepare(self.day)
        with self.assertRaises(SyncError):q.flush(self.collector.ingest)
        self.assertEqual(q.pending(),[third]);self.assertEqual(self.collector.dashboard(*(['lab-org-a']*2),self.day)['total']['grossCents'],500)
    def test_forged_ack_scope_substitution_and_data_minimization(self):
        a,k,q=self.unit('lab-org-a','lab-store-1');b,kb,qb=self.unit('lab-org-b','lab-store-2');self.sale(a);self.sale(b);e=q.prepare(self.day);other=qb.prepare(self.day)
        ack=self.collector.ingest(e);otherack=self.collector.ingest(other)
        with self.assertRaises(SyncError):q.acknowledge(e,sign(ack['payload'],new_lab_key()))
        with self.assertRaises(SyncError):q.acknowledge(e,otherack)
        self.assertEqual(q.pending(),[e]);self.assertEqual(q.acknowledge(e,ack),'accepted')
        forged=copy.deepcopy(e['payload']);forged.update(organization=b.scope[0],store=b.scope[1],instance=b.state()['instance'])
        with self.assertRaises(SyncError):self.collector.ingest(sign(forged,k))
        forbidden=copy.deepcopy(e['payload']);forbidden['customer']='Private data not allowed'
        with self.assertRaises(SyncError):self.collector.ingest(sign(forbidden,k))
        normal=Database(self.root/'normal.sqlite');normal.initialize(seed=True);before=normal.state()
        with self.assertRaises(SyncError):source_snapshot(normal,self.day)
        with self.assertRaises(SyncError):Collector(normal.path,self.key)
        self.assertEqual(normal.state(),before)
    def test_concurrent_preparation_same_revision_and_return_revision(self):
        a,k,q=self.unit('lab-org-a','lab-store-1');sale=self.sale(a)
        with concurrent.futures.ThreadPoolExecutor(5) as pool:items=list(pool.map(lambda _:q.prepare(self.day),range(10)))
        self.assertTrue(all(x==items[0] for x in items));self.assertEqual(len(q.pending()),1);q.flush(self.collector.ingest)
        detail=a.sale_detail(sale['id']);sh=a.state()['current']['shift'];a.return_sale(RID(),{'sale':sale['id'],'shift':sh,'returnVersion':detail['returnVersion'],'creditVersion':detail['creditVersion'],'expectedTotal':250,'reason':'Devolução fictícia','items':[{'line':1,'qty':1000,'restock':True}],'payments':[{'method':'dinheiro','amount':250}]})
        revision=q.prepare(self.day);self.assertEqual(revision['payload']['revision'],2);q.flush(self.collector.ingest)
        self.assertEqual(self.collector.dashboard('lab-org-a','lab-org-a',self.day)['total'],{'sales':1,'grossCents':250,'returns':1,'refundedCents':250,'netCents':0})
    @unittest.skipUnless(shutil.which('openssl'),'Fixture certificate requires OpenSSL')
    def test_https_lost_ack_replay_persists_exact_receipt(self):
        a,k,q=self.unit('lab-org-a','lab-store-1');self.sale(a);env=q.prepare(self.day);collector=self.collector
        cert=self.root/'fixture.pem';key=self.root/'fixture-key.pem';subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',str(key),'-out',str(cert)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=30)
        trust=ssl.create_default_context(cafile=str(cert));tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);tls.load_cert_chain(cert,key);lost=[]
        class Handler(BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_POST(self):
                size=int(self.headers['Content-Length']);assert 0<size<=8192
                ack=collector.ingest(json.loads(self.rfile.read(size)))
                if not lost:lost.append(ack);self.close_connection=True;return
                raw=json.dumps(ack).encode();self.send_response(200);self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
        s=ThreadingHTTPServer(('127.0.0.1',0),Handler);s.socket=tls.wrap_socket(s.socket,server_side=True);t=threading.Thread(target=s.serve_forever,daemon=True);t.start()
        def transmit(envelope):
            conn=http.client.HTTPSConnection('127.0.0.1',s.server_port,context=trust,timeout=5)
            try:conn.request('POST','/sync',json.dumps(envelope),{'Content-Type':'application/json'});r=conn.getresponse();self.assertEqual(r.status,200);return json.loads(r.read())
            finally:conn.close()
        try:
            with self.assertRaises(http.client.RemoteDisconnected):q.flush(transmit)
            self.assertEqual(q.pending(),[env]);self.assertEqual(collector.dashboard(*(['lab-org-a']*2),self.day)['total']['sales'],1)
            self.assertEqual(q.flush(transmit),1);self.assertEqual(q.pending(),[]);self.assertEqual(collector.ingest(env),lost[0])
            self.assertEqual(collector.dashboard('lab-org-a','lab-org-a',self.day)['total']['grossCents'],250)
        finally:s.shutdown();s.server_close();t.join(5)
