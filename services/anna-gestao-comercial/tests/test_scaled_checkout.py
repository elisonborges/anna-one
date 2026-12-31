"""LAN capacity qualification: 5, 10 and 20 paired clients, no WAN or real data."""
import concurrent.futures, http.client, ipaddress, json, pathlib, shutil, ssl, subprocess, sys, tempfile, threading, time, unittest, uuid
from datetime import datetime, timedelta, timezone
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from core import Database
from server import make_server

RID=lambda:str(uuid.uuid4())
DAY=lambda:datetime.now(timezone(timedelta(hours=-3))).date().isoformat()

@unittest.skipUnless(shutil.which('openssl'), 'Ephemeral fixture certificate requires OpenSSL')
class ScaledCheckoutLAN(unittest.TestCase):
    def test_five_tills(self): self.qualify(5)
    def test_ten_tills(self): self.qualify(10)
    def test_twenty_tills(self): self.qualify(20)

    def qualify(self, n):
        rounds=10; first_day=DAY();start=time.monotonic()
        with tempfile.TemporaryDirectory() as folder:
            root=pathlib.Path(folder); db=Database(root/'fixture.sqlite'); db.initialize(seed=True)
            cert=root/'fixture.pem';key=root/'fixture-key.pem'
            subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',str(key),'-out',str(cert)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=30)
            tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);tls.minimum_version=ssl.TLSVersion.TLSv1_2;tls.load_cert_chain(cert,key)
            trust=ssl.create_default_context(cafile=str(cert));admin='fixture-admin-only'
            server=make_server(db,admin,0,'127.0.0.1',ipaddress.ip_network('127.0.0.0/8'),tls)
            port=server.server_port; thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
            def request(path,data=None,token=None,source='127.0.0.1',expected=200):
                conn=http.client.HTTPSConnection('127.0.0.1',port,context=trust,source_address=(source,0),timeout=25)
                headers={}
                if token:headers['Authorization']='Bearer '+token
                if data is not None:headers.update({'Content-Type':'application/json','Origin':f'https://127.0.0.1:{port}'})
                try:
                    conn.request('POST' if data is not None else 'GET',path,json.dumps(data) if data is not None else None,headers)
                    r=conn.getresponse();raw=r.read();self.assertEqual(r.status,expected,raw);return json.loads(raw)
                finally:conn.close()
            def cmd(route,data,token,source='127.0.0.1',rid=None,expected=200):
                return request('/api/'+route,{'id':rid or RID(),'data':data},token,source,expected)
            try:
                configs=[]
                for i in range(1,n+1):
                    code=f'caixa{i:02}';terminal=f'PDV-{i:02}';source=f'127.0.0.{i}';pin=f'420{i:03}'
                    request('/api/operator-create',{'code':code,'name':f'Operador fictício {i}','pin':pin},admin)
                    term=request('/api/terminal-create',{'code':terminal,'name':f'Caixa {i}'},admin)
                    configs.append((i,source,terminal,{'code':code,'pin':pin,'terminal':terminal,'pairingKey':term['pairingKey']}))
                # A single centrally registered catalogue. N distinct clients log
                # in and operate simultaneously in the same LAN simulation.
                product=db.catalog('7890003')[0];price=product['price'];stock=product['stock'];barrier=threading.Barrier(n)
                def operate(config):
                    i,source,terminal,credentials=config
                    barrier.wait(timeout=30)
                    token=request('/api/login',credentials,source=source)['token']
                    self.assertEqual(request('/api/state',token=token,source=source)['terminal'],terminal)
                    if i>1:request('/api/state',token=admin,source=source,expected=401)
                    opening=i*100;shift=cmd('open',{'opening':opening},token,source)['shift'];ids=[];latencies=[]
                    for _ in range(rounds):
                        body={'shift':shift,'items':[{'id':product['id'],'qty':1000,'revision':product['revision']}],'payments':[{'method':'dinheiro','amount':price}],'cashReceived':price}
                        rid=RID();barrier.wait(timeout=45);stamp=time.monotonic()
                        first=cmd('sale',body,token,source,rid);latencies.append(time.monotonic()-stamp)
                        self.assertEqual(cmd('sale',body,token,source,rid),first);ids.append(first['id'])
                    barrier.wait(timeout=45)
                    catalog=request('/api/catalog?q=7890003',token=token,source=source)
                    self.assertEqual(catalog[0]['stock'],stock-n*rounds*1000);self.assertNotIn('cost',catalog[0])
                    reading=request('/api/state',token=token,source=source)['current'];self.assertEqual(reading['sales'],rounds)
                    self.assertEqual(reading['expected'],opening+rounds*price)
                    cmd('cash',{'shift':shift,'delta':-100,'reason':'Sangria fictícia'},token,source)
                    closed=cmd('close',{'shift':shift,'counted':opening+rounds*price-100},token,source)
                    self.assertEqual(closed['difference'],0)
                    return {'ids':ids,'shift':shift,'token':token,'source':source,'latencies':latencies}
                with concurrent.futures.ThreadPoolExecutor(n) as pool:
                    futures=[pool.submit(operate,c) for c in configs];results=[x.result(timeout=240) for x in futures]
                self.assertEqual(len({x['shift'] for x in results}),n)
                self.assertEqual(len({rid for x in results for rid in x['ids']}),n*rounds)
                request('/api/shift-detail?id='+results[0]['shift'],token=results[-1]['token'],source=results[-1]['source'],expected=400)
                last_day=DAY();report=request(f'/api/report?start={first_day}&end={last_day}',token=admin)
                self.assertEqual(report['sales'],n*rounds);self.assertEqual(report['gross'],n*rounds*price)
                self.assertCountEqual([(x['terminal'],x['sales']) for x in report['groups']],[(f'PDV-{i:02}',rounds) for i in range(1,n+1)])
                for i in range(1,n+1):
                    filtered=request(f'/api/report?start={first_day}&end={last_day}&terminal=PDV-{i:02}',token=admin)
                    self.assertEqual(filtered['sales'],rounds);self.assertEqual(filtered['gross'],rounds*price)
                latencies=sorted(t for r in results for t in r['latencies']);p95=latencies[max(0,(95*len(latencies)+99)//100-1)]
            finally:
                server.shutdown();server.server_close();thread.join(timeout=10)
            reopened=Database(root/'fixture.sqlite');reopened.initialize()
            self.assertEqual(reopened.catalog('7890003')[0]['stock'],stock-n*rounds*1000)
            self.assertEqual(reopened.sales_report(first_day,last_day)['sales'],n*rounds)
            with reopened.connect() as c:
                self.assertEqual(c.execute('PRAGMA integrity_check').fetchone()[0],'ok');self.assertEqual(c.execute('PRAGMA foreign_key_check').fetchall(),[])
            print(f'LAN {n} PDVs: {n*rounds} vendas, {n*rounds} replays, p95 venda HTTPS {p95*1000:.0f} ms, duração {time.monotonic()-start:.2f}s',flush=True)
