"""Test role links and Master exchange UI with a fake Neon session only."""
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright
import json,os
root=Path(__file__).resolve().parents[1]
exchanges=[]
class H(SimpleHTTPRequestHandler):
 def __init__(self,*args,**kw):super().__init__(*args,directory=str(root),**kw)
 def log_message(self,*args):pass
 def respond(self,data,status=200):
  self.send_response(status);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(json.dumps(data).encode())
 def do_GET(self):
  if self.path.startswith('/api/admin-page-access'):return self.respond({'authorized':True,'central':True,'identity':{'role':'central','name':'Master fictício'}})
  if self.path.startswith('/api/'):return self.respond({})
  return super().do_GET()
 def do_POST(self):
  if self.path=='/api/central/neon-exchange':
   exchanges.append(self.headers.get('Authorization'));return self.respond({'authorized':True,'provider':'neon'})
  return self.respond({})
s=ThreadingHTTPServer(('127.0.0.1',0),H);Thread(target=s.serve_forever,daemon=True).start()
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,headless=True,args=['--no-sandbox'])
  page=b.new_page(viewport={'width':390,'height':844});base='http://127.0.0.1:'+str(s.server_port)
  page.route('https://esm.sh/@neondatabase/auth@**',lambda r:r.fulfill(content_type='application/javascript',headers={'Access-Control-Allow-Origin':'*'},body="export function createAuthClient(){return {getSession:async()=>({data:{user:{email:'ficticio@example.invalid'},session:{access_token:'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.signature'}}})}}"))
  page.goto(base+'/access.html')
  links={'Master':'master','Administração institucional':'instituicao','Produção · atendente':'producao'}
  for name,mode in links.items():
   page.goto(base+'/access.html');page.get_by_role('link',name=name,exact=False).first.click()
   assert 'modo='+mode in page.url
   form={'master':'#masterForm','instituicao':'#institutionForm','producao':'#centralForm'}[mode]
   page.locator(form).wait_for(state='visible')
   assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  page.goto(base+'/flow-login.html?modo=master');page.locator('#masterForm button').click()
  page.wait_for_url('**/admin.html#overview')
  assert len(exchanges)==1 and exchanges[0].startswith('Bearer eyJ')
  page.set_viewport_size({'width':1440,'height':900});page.goto(base+'/access.html')
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  assert page.locator('.cards .card').count()==7
  b.close()
 print('OK: links distintos, 3 abas corretas, sessão Master simulada, mobile/desktop sem transbordamento.')
finally:s.shutdown()
