"""Optional Chromium test of Master and institutional screens with mock API only."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright
from urllib.parse import parse_qs,urlparse
import json,os
defs=[{"key":"digital_ticket","name":"Senha digital individual","href":"/digital-ticket-settings.html"},{"key":"integrations","name":"Integrações","href":"/features.html"}]
state={"allowed":True,"unit_ids":None,"revision":0}
posts=[]
role="master"
class H(SimpleHTTPRequestHandler):
 def __init__(self,*args,**kwargs):super().__init__(*args,directory=str(Path(__file__).resolve().parents[1]),**kwargs)
 def log_message(self,*args):pass
 def answer(self,data):
  self.send_response(200);self.send_header("Content-Type","application/json");self.end_headers();self.wfile.write(json.dumps(data).encode())
 def do_GET(self):
  if not self.path.startswith('/api/features'):return super().do_GET()
  q=parse_qs(urlparse(self.path).query);client=q.get('client',[None])[0] if role=='master' else '1';unit=q.get('unit',[None])[0]
  d={"actor":role,"client":client,"unit":unit,"clients":[{"id":1,"name":"Instituição fictícia"}] if role=='master' else [],"units":[{"id":10,"name":"Unidade A"},{"id":11,"name":"Unidade B"}] if client else [],"definitions":defs}
  if client:d.update(matrix=[{"key":"digital_ticket",**state,"available":state["allowed"] and (state["unit_ids"] is None or int(unit or 10) in state["unit_ids"]),"availableUnits":2 if state["unit_ids"] is None else len(state["unit_ids"])},{"key":"integrations","allowed":False,"unit_ids":None,"revision":0,"available":False,"availableUnits":0}],configured={"digital_ticket":True},tokens=[],license={"state":"unconfigured"},commercialEnforcement=False,commercialRevision=0,usage={"units":2,"devices":1,"users":1})
  self.answer(d)
 def do_POST(self):
  a=json.loads(self.rfile.read(int(self.headers['Content-Length'])));posts.append(a)
  if a['action']=='entitlement':state.update(allowed=a['allowed'],unit_ids=a['unitIds'],revision=a['revision']+1)
  self.answer({"saved":True})
s=ThreadingHTTPServer(('127.0.0.1',0),H);Thread(target=s.serve_forever,daemon=True).start()
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,headless=True,args=['--no-sandbox'])
  page=b.new_page(viewport={'width':390,'height':844})
  page.goto('http://127.0.0.1:'+str(s.server_port)+'/features.html')
  page.locator('#client').select_option('1');page.locator('#unit').select_option('10')
  page.locator('#dashboard').wait_for(state='visible')
  page.get_by_role('button',name='Disponibilizar',exact=True).first.click()
  page.locator('#allUnits').uncheck();page.locator('#unitChecks input').first.check()
  page.once('dialog',lambda d:d.accept());page.locator('#save').click()
  page.wait_for_function("document.querySelector('#status').textContent.includes('auditada')")
  assert posts[0]=={"action":"entitlement","feature":"digital_ticket","allowed":True,"unitIds":[10],"revision":0}
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  page.set_viewport_size({'width':1440,'height':900})
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  role='institution';page.reload();page.locator('#dashboard').wait_for(state='visible')
  assert page.get_by_role('button',name='Disponibilizar',exact=True).count()==0
  assert page.locator('#quotaControl').is_hidden()
  page.locator('#unit').select_option('11')
  page.wait_for_function("document.querySelector('#rows').textContent.includes('Bloqueado')")
  assert page.locator('#issueToken').is_disabled()
  b.close()
 print("OK: Master concede por unidade, administrador apenas consulta/configura, mobile/desktop e bloqueio de integração.")
finally:s.shutdown()
