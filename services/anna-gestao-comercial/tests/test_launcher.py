import http.client, json, pathlib, queue, shutil, subprocess, sys, tempfile, threading, unittest
from urllib.parse import urlsplit,parse_qs
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from launcher import SetupError,read_config,save_config,validate_config,launch_plan,start,server_lock,wizard

class LauncherTests(unittest.TestCase):
    def test_single_and_client_plans_never_create_a_database(self):
        with tempfile.TemporaryDirectory() as folder:
            root=pathlib.Path(folder);file=root/'launcher.json'
            self.assertIsNone(read_config(file))
            self.assertEqual(save_config(file,{'mode':'single'}),{'mode':'single'})
            self.assertEqual(launch_plan(read_config(file))[0],'server');calls=[]
            self.assertEqual(start(read_config(file),open_browser=lambda u:calls.append(u),run=lambda cmd,**kwargs:calls.append(cmd) or 0,lock_path=root/'lock'),0)
            self.assertTrue(calls[0][-1].endswith('server.py'))
            client={'mode':'client','address':'192.168.1.20','port':8787,'confirmed':True}
            save_config(file,client);calls.clear();self.assertEqual(start(read_config(file),open_browser=lambda u:calls.append(u) or True,run=lambda *a,**k:self.fail('Client must not start server')),0)
            self.assertEqual(calls,['https://192.168.1.20:8787/']);self.assertFalse((root/'pilot.sqlite').exists());self.assertNotIn('token',file.read_text())
    def test_reject_unsafe_destinations_and_dont_overwrite_configuration(self):
        with tempfile.TemporaryDirectory() as folder:
            file=pathlib.Path(folder)/'launcher.json';save_config(file,{'mode':'single'});before=file.read_bytes()
            good={'mode':'client','address':'192.168.1.20','port':8787,'confirmed':True}
            for changes in ({'address':'8.8.8.8'},{'address':'0.0.0.0'},{'address':'127.0.0.1'},{'address':'169.254.1.1'},{'address':'https://192.168.1.20/#acesso=secret'},{'address':3232235796},{'port':0},{'port':True},{'confirmed':False},{'token':'credential'}):
                with self.subTest(changes=changes):
                    with self.assertRaises(SetupError):save_config(file,{**good,**changes})
                    self.assertEqual(file.read_bytes(),before)
            with self.assertRaises(SetupError):save_config(file,{'mode':'single','address':'0.0.0.0'})
    @unittest.skipUnless(shutil.which('openssl'),'Fixture certificate requires OpenSSL')
    def test_server_checks_private_network_and_tls(self):
        with tempfile.TemporaryDirectory() as folder:
            p=pathlib.Path(folder);cert=p/'cert.pem';key=p/'key.pem'
            subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=fixture','-addext','subjectAltName=IP:192.168.1.20','-keyout',str(key),'-out',str(cert)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=30)
            data={'mode':'server','address':'192.168.1.20','network':'192.168.1.0/24','port':8787,'certificate':str(cert),'key':str(key),'confirmed':True}
            self.assertEqual(validate_config(data),data)
            role,args=launch_plan(data);self.assertEqual(role,'server');self.assertIn('--lan-address',args);self.assertIn(str(key),args);self.assertNotIn('--managed-pilot',args)
            for change in ({'network':'0.0.0.0/0'},{'network':'192.168.2.0/24'},{'address':'192.168.1.0'},{'address':'192.168.1.255'},{'address':'192.168.1.21'},{'certificate':str(p/'missing.pem')},{'key':str(cert)},{'key':r'\\remote\share\secret.pem'},{'confirmed':False}):
                with self.subTest(change=change),self.assertRaises(SetupError):validate_config({**data,**change})
    def test_single_server_lock_prevents_duplicate_launch(self):
        with tempfile.TemporaryDirectory() as folder:
            lock=pathlib.Path(folder)/'lock'
            with server_lock(lock):
                with self.assertRaises(SetupError):
                    with server_lock(lock):self.fail('Duplicate launch')
            with server_lock(lock):pass
    def test_wizard_http_requires_private_token_and_origin(self):
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder)/'launcher.json';urls=queue.Queue();results=[]
            t=threading.Thread(target=lambda:results.append(wizard(path,open_browser=urls.put,timeout=12)),daemon=True);t.start()
            address=urlsplit(urls.get(timeout=5));token=parse_qs(address.fragment)['config'][0];origin=f'http://127.0.0.1:{address.port}'
            def req(route,data=None,bearer=None,source=None,host=None):
                conn=http.client.HTTPConnection('127.0.0.1',address.port,timeout=5);headers={}
                if bearer:headers['Authorization']='Bearer '+bearer
                if data is not None:headers.update({'Origin':source or origin,'Content-Type':'application/json'})
                if host:headers['Host']=host
                try:conn.request('POST' if data is not None else 'GET',route,json.dumps(data) if data is not None else None,headers);r=conn.getresponse();return r.status,r.read()
                finally:conn.close()
            self.assertEqual(req('/')[0],200);self.assertEqual(req('/api/config')[0],401)
            self.assertEqual(req('/api/config',bearer=token,host='example.invalid')[0],403)
            self.assertEqual(req('/api/config',bearer=token)[0],200)
            self.assertEqual(req('/api/config',{'mode':'single'})[0],403)
            self.assertEqual(req('/api/config',{'mode':'single'},token,'http://example.invalid')[0],403)
            self.assertEqual(req('/api/config',{'mode':'client','address':'8.8.8.8','port':8787,'confirmed':True},token)[0],400);self.assertFalse(path.exists())
            self.assertEqual(req('/api/config',{'mode':'client','address':'192.168.0.2','port':8787,'confirmed':True},token)[0],200)
            t.join(5);self.assertFalse(t.is_alive());self.assertEqual(results,[read_config(path)]);self.assertEqual(read_config(path)['mode'],'client')
            self.assertFalse((path.parent/'pilot.sqlite').exists())
