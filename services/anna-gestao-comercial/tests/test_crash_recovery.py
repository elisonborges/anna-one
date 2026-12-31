"""Process-crash qualification of local SQLite and three paired checkout clients.
Fault injection exists only inside this test subprocess and temporary database.
"""
import contextlib,http.client,ipaddress,json,pathlib,queue,shutil,ssl,subprocess,sys,tempfile,threading,unittest,uuid
from datetime import datetime,timedelta,timezone
ROOT=pathlib.Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from core import Database

CHILD=r'''
import contextlib,ipaddress,os,ssl,sys
from core import Database
from server import make_server
path,cert,key,mode,target=sys.argv[1:]
db=Database(path);db.initialize(seed=True)
if mode=='before':
    original=Database.connect
    @contextlib.contextmanager
    def connect(self):
        with original(self) as con:
            def trace(sql):
                if sql.lstrip().upper().startswith('INSERT INTO AUDIT') and target in sql:os._exit(91)
            con.set_trace_callback(trace);yield con
    Database.connect=connect
if mode=='after':
    original=Database.command
    def command(self,kind,rid,data,fn):
        result=original(self,kind,rid,data,fn)
        if kind=='sale' and rid==target:os._exit(92)
        return result
    Database.command=command
context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.minimum_version=ssl.TLSVersion.TLSv1_2;context.load_cert_chain(cert,key)
s=make_server(db,'fixture-bootstrap',0,'127.0.0.1',ipaddress.ip_network('127.0.0.0/8'),context)
print(s.server_port,flush=True);s.serve_forever()
'''
RID=lambda:str(uuid.uuid4())
DAY=lambda:datetime.now(timezone(timedelta(hours=-3))).date().isoformat()

@unittest.skipUnless(shutil.which('openssl'),'Fixture TLS certificate requires OpenSSL')
class CrashRecovery(unittest.TestCase):
    def test_before_and_after_commit_crashes_keep_three_tills_consistent(self):
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder);cert=path/'fixture.pem';key=path/'fixture-key.pem';dbpath=path/'fixture.sqlite'
            subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',str(key),'-out',str(cert)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=30)
            trust=ssl.create_default_context(cafile=str(cert));admin='fixture-bootstrap';process=None;port=None;first=DAY()
            def stop():
                nonlocal process
                if process is None:return
                if process.poll() is None:process.kill();process.wait(10)
                process.stdout.close();process.stderr.close();process=None
            def boot(mode,target):
                nonlocal process,port
                stop();process=subprocess.Popen([sys.executable,'-B','-c',CHILD,str(dbpath),str(cert),str(key),mode,target],cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
                line=queue.Queue();threading.Thread(target=lambda:line.put(process.stdout.readline()),daemon=True).start()
                try:port=int(line.get(timeout=20))
                except Exception:stop();raise
            def request(route,data=None,token=None,source='127.0.0.1',expected=200):
                conn=http.client.HTTPSConnection('127.0.0.1',port,context=trust,source_address=(source,0),timeout=10)
                headers={}
                if token:headers['Authorization']='Bearer '+token
                if data is not None:headers.update({'Content-Type':'application/json','Origin':f'https://127.0.0.1:{port}'})
                try:
                    conn.request('POST' if data is not None else 'GET',route,json.dumps(data) if data is not None else None,headers);r=conn.getresponse();raw=r.read();self.assertEqual(r.status,expected,raw);return json.loads(raw)
                finally:conn.close()
            def cmd(route,data,token,source='127.0.0.1',rid=None,expected=200):return request('/api/'+route,{'id':rid or RID(),'data':data},token,source,expected)
            def login_all():return [request('/api/login',c,source=f'127.0.0.{i+1}')['token'] for i,c in enumerate(credentials)]
            def crash(i,rid,body,exit_code):
                with self.assertRaises((http.client.RemoteDisconnected,ConnectionError,ssl.SSLError,OSError)):
                    cmd('sale',body,tokens[i],f'127.0.0.{i+1}',rid)
                self.assertEqual(process.wait(timeout=10),exit_code)
            before_id,after_id,prior_id=RID(),RID(),RID();credentials=[]
            try:
                boot('before',before_id)
                for i in range(1,4):
                    code=f'caixa{i:02}';terminal=f'PDV-{i:02}';pin=f'550{i:03}'
                    request('/api/operator-create',{'code':code,'name':f'Operador fictício {i}','pin':pin},admin)
                    term=request('/api/terminal-create',{'code':terminal,'name':f'Caixa {i}'},admin)
                    credentials.append({'code':code,'pin':pin,'terminal':terminal,'pairingKey':term['pairingKey']})
                tokens=login_all();original=request('/api/state',token=admin)['instance'];shifts=[cmd('open',{'opening':i*1000},t,f'127.0.0.{i+1}')['shift'] for i,t in enumerate(tokens)]
                p=request('/api/catalog?q=7890003',token=admin)[0];stock=p['stock'];price=p['price']
                def sale_data(i):return {'shift':shifts[i],'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':price}],'cashReceived':price}
                prior=cmd('sale',sale_data(0),tokens[0],rid=prior_id)
                crash(1,before_id,sale_data(1),91)
                # The SQLite transaction was interrupted after business writes/command,
                # but before COMMIT; no partial movement/payment/audit is visible.
                boot('after',after_id)
                for i,t in enumerate(tokens):request('/api/state',token=t,source=f'127.0.0.{i+1}',expected=401)
                tokens=login_all();self.assertEqual(request('/api/state',token=admin)['instance'],original)
                self.assertEqual(request('/api/draft-status?id='+before_id,token=tokens[1],source='127.0.0.2'),{'state':'unrecorded'})
                self.assertEqual(request('/api/catalog?q=7890003',token=admin)[0]['stock'],stock-1000)
                self.assertEqual(cmd('sale',sale_data(0),tokens[0],rid=prior_id),prior)
                b=cmd('sale',sale_data(1),tokens[1],'127.0.0.2',before_id)
                self.assertEqual(cmd('sale',sale_data(1),tokens[1],'127.0.0.2',before_id),b)
                crash(2,after_id,sale_data(2),92)
                # This time COMMIT happened; the lost HTTP response must not make
                # an additional charge, sale, stock movement or cash posting.
                boot('normal','')
                for i,t in enumerate(tokens):request('/api/state',token=t,source=f'127.0.0.{i+1}',expected=401)
                tokens=login_all();self.assertEqual(request('/api/state',token=admin)['instance'],original)
                self.assertEqual(request('/api/draft-status?id='+after_id,token=tokens[2],source='127.0.0.3'),{'state':'confirmed','id':after_id,'total':price})
                self.assertEqual(request('/api/draft-status?id='+after_id,token=tokens[0]),{'state':'conflict'})
                self.assertEqual(cmd('sale',sale_data(2),tokens[2],'127.0.0.3',after_id)['id'],after_id)
                cmd('sale',{**sale_data(2),'cashReceived':price+100},tokens[2],'127.0.0.3',after_id,expected=400)
                self.assertEqual(request('/api/catalog?q=7890003',token=admin)[0]['stock'],stock-3000)
                for i,t in enumerate(tokens):
                    source=f'127.0.0.{i+1}';st=request('/api/state',token=t,source=source)['current'];self.assertEqual(st['shift'],shifts[i]);self.assertEqual(st['sales'],1);self.assertEqual(st['expected'],i*1000+price)
                    self.assertEqual(cmd('close',{'shift':shifts[i],'counted':i*1000+price},t,source)['difference'],0)
                last=DAY();report=request(f'/api/report?start={first}&end={last}',token=admin);self.assertEqual(report['sales'],3);self.assertEqual(report['gross'],3*price)
            finally:stop()
            db=Database(dbpath);db.initialize();self.assertEqual(db.sales_report(first,last)['sales'],3)
            with db.connect() as con:
                self.assertEqual(con.execute('PRAGMA integrity_check').fetchone()[0],'ok');self.assertEqual(con.execute('PRAGMA foreign_key_check').fetchall(),[])
                self.assertEqual(con.execute("SELECT count(*) FROM commands WHERE kind='sale'").fetchone()[0],3)
                self.assertEqual(con.execute("SELECT count(*) FROM audit WHERE kind='sale'").fetchone()[0],3)
                self.assertEqual(con.execute("SELECT count(*) FROM outbox WHERE kind='anna.gc.sale.v1'").fetchone()[0],3)
                self.assertEqual(con.execute('SELECT count(*) FROM payments').fetchone()[0],3)
