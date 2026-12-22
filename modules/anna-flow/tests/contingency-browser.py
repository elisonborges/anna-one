"""Optional headless browser integration test; no production network or data."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
from threading import Thread
import json, uuid, os
from playwright.sync_api import sync_playwright

def iso(t):
    return t.isoformat(timespec="milliseconds").replace("+00:00","Z")
grants={}
issued={}
class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs):
        super().__init__(*args,directory=str(Path(__file__).resolve().parents[1]),**kwargs)
    def log_message(self,*args): pass
    def answer(self,data):
        self.send_response(200); self.send_header("Content-Type","application/json"); self.end_headers()
        try: self.wfile.write(json.dumps(data).encode())
        except (BrokenPipeError, ConnectionResetError): pass
    def do_GET(self):
        if urlparse(self.path).path=="/api/contingency-device":
            self.answer({"deviceId":"test","unitName":"Unidade fictícia","institution":"Teste","policy":{"enabled":True,"batch_limit":2},"services":[{"id":1,"name":"Serviço teste","priority_enabled":True}]})
        else: super().do_GET()
    def do_POST(self):
        a=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if a["action"]=="allocate":
            now=datetime.now(timezone.utc)-timedelta(seconds=1)
            for i in range(a["count"]):
                g=str(uuid.uuid4())
                grants[g]={"id":g,"code":"C-"+g.replace("-","").upper(),"status":"reserved","service_name":"Serviço teste","priority":"normal","allocated_at":iso(now),"expires_at":iso(now+timedelta(hours=2)),"reconcile_until":iso(now+timedelta(hours=26))}
            self.answer({"grants":list(grants.values())})
        else:
            g=grants[a["grantId"]]
            if a["action"]=="sync":
                issued.setdefault(g["id"],"A-1-001")
                g.update(status="synced",official_code=issued[g["id"]],local_issued_at=a["issuedAt"])
            else: g.update(status="discarded")
            self.answer({"grant":g})

server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
Thread(target=server.serve_forever,daemon=True).start()
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH") or None,headless=True,args=["--no-sandbox"])
        context=browser.new_context(viewport={"width":390,"height":844})
        page=context.new_page()
        page.add_init_script("""localStorage.setItem('annaFlowDevice',JSON.stringify({status:'active',kind:'recepcao',credential:'fd_'+'a'.repeat(64)}))""")
        page.goto(f"http://127.0.0.1:{server.server_port}/contingency.html")
        page.locator("#prepare").wait_for(state="visible")
        page.wait_for_function("!document.querySelector('#prepare').disabled")
        page.locator("#count").fill("2")
        page.locator("#prepare").click()
        page.wait_for_function("document.querySelector('#available').textContent==='2'")
        page.wait_for_function("!!navigator.serviceWorker.controller")
        context.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_function("document.querySelector('#available').textContent==='2'")
        page.locator("#confirmed").check()
        page.locator("#issue").click()
        page.wait_for_function("document.querySelector('#pending').textContent==='1'")
        code=page.locator("#paperCode").inner_text()
        assert code.startswith("C-")
        page.reload(wait_until="domcontentloaded")
        page.wait_for_function("document.querySelector('#pending').textContent==='1'")
        assert page.locator("#available").inner_text()=="1"
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        context.set_offline(False)
        page.locator("#sync").click()
        page.wait_for_function("document.querySelector('#pending').textContent==='0'")
        assert len(issued)==1
        page.once("dialog",lambda d:d.accept())
        page.locator("#discard").click()
        page.wait_for_function("document.querySelector('#available').textContent==='0'")
        assert len(grants)==2 and len(issued)==1
        assert page.locator("#rows").inner_text().count("A-1-001")==1
        browser.close()
        print("OK: preparo, recarga offline, emissão persistente, recarga, reconexão, descarte e largura mobile; API simulada.")
finally:
    server.shutdown()
