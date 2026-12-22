"""Browser checks with synthetic endpoints; never accesses production."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from datetime import datetime,timezone,timedelta
from playwright.sync_api import sync_playwright
import json,os,uuid
root=Path(__file__).resolve().parents[1]
issued={}
class H(SimpleHTTPRequestHandler):
 def __init__(self,*args,**kwargs):super().__init__(*args,directory=str(root),**kwargs)
 def log_message(self,*args):pass
 def respond(self,x,status=200):
  self.send_response(status);self.send_header('Content-Type','application/json');self.end_headers()
  try:self.wfile.write(json.dumps(x).encode())
  except (BrokenPipeError,ConnectionResetError):pass
 def do_GET(self):
  if self.path.startswith('/qr-library.js'):
   self.path='/node_modules/qrcode-generator/qrcode.js'
  if not self.path.startswith('/api/'):return super().do_GET()
  if self.path.startswith('/api/device/catalog'):return self.respond({'kind':'totem','unitId':1,'services':[{'id':2,'name':'Atendimento fictício'}],'sharedServices':[]})
  if self.path.startswith('/api/coverage-options'):return self.respond({'options':{'enabled':False,'allowPrivate':True,'providers':[]}})
  if self.path.startswith('/api/admin-page-access'):return self.respond({'authorized':True,'central':True,'identity':{'role':'central','name':'Master fictício'}})
  if self.path.startswith('/api/device/me'):return self.respond({'device':{'unit_id':1}})
  return self.respond({})
 def do_POST(self):
  a=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
  if not self.path.startswith('/api/tenant'):return self.respond({})
  rid=a['requestId']
  if a['type']=='issue':
   now=datetime.now(timezone.utc)
   issued[rid]={'code':'A-2-001','serviceName':'Atendimento fictício','unitName':'Unidade A','institutionName':'Instituição fictícia','issuedAt':now.isoformat(),'paperWidth':'58','timeZone':'America/Fortaleza','digitalTicket':{'token':'a'*43,'expiresAt':(now+timedelta(hours=1)).isoformat(),'printQr':True}}
   # Response lost after successful emission, no next issuance permitted.
   return self.respond({'error':'Resposta indisponível'},503)
  if rid in issued:return self.respond({'status':'issued','result':issued[rid]})
  return self.respond({'status':'abandoned' if a['type']=='abandon_issue' else 'not_found'})
s=ThreadingHTTPServer(('127.0.0.1',0),H);Thread(target=s.serve_forever,daemon=True).start()
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,headless=True,args=['--no-sandbox'])
  page=b.new_page(viewport={'width':390,'height':844})
  base='http://127.0.0.1:'+str(s.server_port)
  page.add_init_script("""localStorage.setItem('annaFlowDevice',JSON.stringify({status:'active',kind:'totem',credential:'fd_'+'a'.repeat(64)}))""")
  page.goto(base+'/issue.html');page.locator('#emit').wait_for(state='visible')
  page.locator('#issue').click();page.locator('#issueRecovery').wait_for(state='visible')
  assert page.locator('#issue').is_disabled()
  page.reload();page.locator('#issueRecovery').wait_for(state='visible')
  assert page.locator('#issue').is_disabled()
  page.locator('#recoverIssue').click();page.locator('#receipt').wait_for(state='visible')
  assert page.locator('#receiptCode').inner_text()=='A-2-001'
  assert page.locator('#receiptDigital').is_visible()
  assert page.locator('#receiptQR').evaluate('(el)=>el.width>20 && el.height>20')
  assert len(issued)==1
  assert not page.locator('#issue').is_disabled()
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  for width,mm in [('58',54),('80',76),('a4',95)]:
   page.locator('#receiptWidth').select_option(width)
   page.emulate_media(media='print')
   px=page.locator('#receipt').evaluate('(el)=>el.getBoundingClientRect().width')
   assert abs(px-mm*96/25.4)<2,(width,px)
   assert page.locator('.anna-institutional-header').is_hidden()
   page.emulate_media(media='screen')
  # All interactive pages use the official shell; check mobile/desktop overflow.
  for path in ['access.html','flow-login.html','device.html','issue.html','operator.html','admin.html','local-media.html','features.html','appointment-staff.html','supervision.html','contingency-admin.html']:
   for viewport in [{'width':390,'height':844},{'width':1440,'height':900}]:
    page.set_viewport_size(viewport);page.goto(base+'/'+path,wait_until='domcontentloaded')
    assert page.locator('.anna-institutional-header').count()==1,path
    assert page.locator('.anna-institutional-footer').count()==1,path
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(path,viewport,page.evaluate('document.documentElement.scrollWidth-innerWidth'))
   print('layout OK',path)
  b.close()
 print('OK: recuperação após recarga, 1 emissão, impressão 58/80/A4, 11 telas mobile e desktop.')
finally:s.shutdown()
