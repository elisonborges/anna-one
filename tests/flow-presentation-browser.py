"""Optional browser check for the static Portal Flow presentation."""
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
  browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,headless=True,args=['--no-sandbox'])
  page=browser.new_page(viewport={'width':390,'height':844});base='http://127.0.0.1:'+str(s.server_port)
  for width in [390,768,1440]:
   page.set_viewport_size({'width':width,'height':900})
   page.goto(base+'/app/anna-flow-apresentacao.html',wait_until='domcontentloaded')
   assert page.locator('.status').inner_text()=='Versão 1.6.0 disponível'
   assert page.locator('.quick-grid .quick-card').count()==6
   assert page.locator('.resources .resource').count()==9
   assert page.locator('.anna-institutional-header').count()==1
   assert page.locator('.anna-institutional-footer').count()==1
   assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
   assert page.get_by_role('link',name='Acessar módulo',exact=False).first.get_attribute('href')=='https://flow.annaone.com.br/access.html'
  page.goto(base+'/app/modulo-preview.html?modulo=anna-flow',wait_until='domcontentloaded')
  page.wait_for_url('**/app/anna-flow-apresentacao.html')
  browser.close()
 print('OK: 390/768/1440 px, status 1.6.0, 6 acessos, 9 recursos, redirecionamento legado.')
finally:s.shutdown()
