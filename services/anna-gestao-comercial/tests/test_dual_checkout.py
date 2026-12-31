"""Two independent HTTPS clients, one shared SQLite server. No WAN or real data."""
import concurrent.futures, http.client, ipaddress, json, pathlib, shutil, ssl, subprocess, sys, tempfile, threading, unittest, uuid
from datetime import datetime, timedelta, timezone
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from core import Database
from server import make_server

@unittest.skipUnless(shutil.which('openssl'), 'Ephemeral fixture certificate requires OpenSSL')
class TwoCheckoutLAN(unittest.TestCase):
    def test_shared_store_with_two_independent_clients(self):
        with tempfile.TemporaryDirectory() as folder:
            root=pathlib.Path(folder); db=Database(root/'fixture.sqlite'); db.initialize(seed=True)
            cert=root/'fixture.pem'; key=root/'fixture-key.pem'
            subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',str(key),'-out',str(cert)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=20)
            server_tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);server_tls.minimum_version=ssl.TLSVersion.TLSv1_2;server_tls.load_cert_chain(cert,key)
            trust=ssl.create_default_context(cafile=str(cert)); bootstrap='fixture-admin-only'
            # Loopback aliases distinguish the server console from the second
            # terminal without exposing a port to a real LAN or any WAN.
            server=make_server(db,bootstrap,0,'127.0.0.1',ipaddress.ip_network('127.0.0.0/8'),server_tls)
            port=server.server_port; thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
            def request(path, data=None, token=None, source='127.0.0.1', expected=200):
                conn=http.client.HTTPSConnection('127.0.0.1',port,context=trust,source_address=(source,0),timeout=10)
                headers={}
                if token:headers['Authorization']='Bearer '+token
                if data is not None:headers.update({'Content-Type':'application/json','Origin':f'https://127.0.0.1:{port}'})
                try:
                    conn.request('POST' if data is not None else 'GET',path,json.dumps(data) if data is not None else None,headers)
                    r=conn.getresponse();raw=r.read();self.assertEqual(r.status,expected,raw);return json.loads(raw)
                finally:conn.close()
            def command(route,data,token,source='127.0.0.1',request_id=None,expected=200):
                return request('/api/'+route,{'id':request_id or str(uuid.uuid4()),'data':data},token,source,expected)
            try:
                self.assertTrue(request('/api/login-config',source='127.0.0.2')['pairingRequired'])
                request('/api/state',token=bootstrap,source='127.0.0.2',expected=401)
                tokens=[];sources=['127.0.0.1','127.0.0.2']
                for i,source in enumerate(sources,1):
                    code=f'caixa0{i}'; terminal=f'PDV-0{i}'
                    request('/api/operator-create',{'code':code,'name':f'Operador fictício {i}','pin':f'12345{i}'},bootstrap)
                    pair=request('/api/terminal-create',{'code':terminal,'name':f'Caixa {i}'},bootstrap)['pairingKey']
                    creds={'code':code,'pin':f'12345{i}','terminal':terminal,'pairingKey':pair}
                    tokens.append(request('/api/login',creds,source=source)['token'])
                request('/api/operators',token=tokens[1],source=sources[1],expected=403)
                shifts=[command('open',{'opening':a},t,s)['shift'] for a,t,s in zip([0,10000],tokens,sources)]
                self.assertNotEqual(*shifts)
                p=db.catalog('7890003')[0];price=p['price'];stock=p['stock']
                # Both clients transmit at the same barrier, then repeat the
                # same operation IDs as if responses had been lost.
                barrier=threading.Barrier(2);count=30
                def sell(i):
                    token=tokens[i];source=sources[i];shift=shifts[i];ids=[]
                    for _ in range(count):
                        payload={'shift':shift,'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':price}],'cashReceived':price}
                        rid=str(uuid.uuid4());barrier.wait(timeout=10)
                        first=command('sale',payload,token,source,rid)
                        replay=command('sale',payload,token,source,rid)
                        self.assertEqual(first,replay);ids.append(first['id'])
                    return ids
                with concurrent.futures.ThreadPoolExecutor(2) as pool:
                    jobs=[pool.submit(sell,i) for i in range(2)]; ids=[job.result(timeout=120) for job in jobs]
                self.assertEqual(len(set(ids[0]+ids[1])),2*count)
                for i in range(2):
                    status=request('/api/state',token=tokens[i],source=sources[i]);self.assertEqual(status['current']['sales'],count)
                    self.assertEqual(status['current']['expected'],[0,10000][i]+count*price)
                    catalog=request('/api/catalog?q=7890003',token=tokens[i],source=sources[i]);self.assertEqual(catalog[0]['stock'],stock-2*count*1000)
                    self.assertNotIn('cost',catalog[0])
                request('/api/shift-detail?id='+shifts[0],token=tokens[1],source=sources[1],expected=400)
                command('cash',{'shift':shifts[1],'delta':1000,'reason':'Operação fictícia'},tokens[0],sources[0],expected=400)
                command('cash',{'shift':shifts[1],'delta':-1000,'reason':'Sangria fictícia'},tokens[1],sources[1])
                closes=[command('close',{'shift':shifts[i],'counted':[0,9000][i]+count*price},tokens[i],sources[i]) for i in range(2)]
                self.assertEqual([v['difference'] for v in closes],[0,0])
                day=datetime.now(timezone(timedelta(hours=-3))).date().isoformat()
                report=request(f'/api/report?start={day}&end={day}',token=bootstrap)
                self.assertEqual(report['gross'],2*count*price);self.assertEqual(report['sales'],2*count)
                self.assertCountEqual([(r['terminal'],r['sales']) for r in report['groups']],[('PDV-01',count),('PDV-02',count)])
            finally:
                server.shutdown();server.server_close();thread.join(timeout=10)
            # The original server can be stopped, while both tills' committed
            # sales remain in the single database on reopening.
            reopened=Database(root/'fixture.sqlite');reopened.initialize();self.assertEqual(reopened.catalog('7890003')[0]['stock'],stock-2*count*1000)
            self.assertEqual(reopened.sales_report(day,day)['sales'],2*count)
            with reopened.connect() as c:
                self.assertEqual(c.execute('PRAGMA integrity_check').fetchone()[0],'ok');self.assertEqual(c.execute('PRAGMA foreign_key_check').fetchall(),[])
