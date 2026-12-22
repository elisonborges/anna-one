"""Browser checks: Flow human access redirects to Portal without local credentials."""
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
root=Path(__file__).resolve().parents[1]
class H(SimpleHTTPRequestHandler):
 def __init__(self,*args,**kw):super().__init__(*args,directory=str(root),**kw)
 def log_message(self,*args):pass
s=ThreadingHTTPServer(('127.0.0.1',0),H);Thread(target=s.serve_forever,daemon=True).start()
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox'],headless=True)
  page=b.new_page(viewport={'width':390,'height':844})
  page.route('https://annaone.com.br/app/flow-acesso.html**',lambda r:r.fulfill(content_type='text/html',body='<h1>Portal fictício</h1>'))
  base='http://127.0.0.1:'+str(s.server_port)
  for mode in ['master','instituicao','producao']:
   page.goto(base+'/flow-login.html?modo='+mode);page.wait_for_url('https://annaone.com.br/app/flow-acesso.html?modo='+mode)
  page.goto(base+'/access.html')
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  assert page.get_by_role('link',name='Master',exact=False).first.get_attribute('href').startswith('https://annaone.com.br/app/flow-acesso.html')
  b.close()
 print('OK: login redireciona para o Portal, atalhos por perfil, sem credencial local.')
finally:s.shutdown()
