from pathlib import Path
from urllib.parse import urlsplit
import json
import mimetypes
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[2]
ORIGIN="https://annaone.com.br"
AO="2a17b944-5d32-426a-b73d-8ae2a870db86"
OTHER="00000000-0000-4000-8000-000000000031"
AUTH_JS="""export function createAuthClient(){return {getSession:async()=>({data:{user:{id:"fixture",email:"fixture@example.invalid"},session:{access_token:"x.eyJzdWIiOiJmaXh0dXJlIiwiZXhwIjo0MTAyNDQ0ODAwfQ.x"}}}),signOut:async()=>({})}}"""
def run():
 with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,args=["--no-sandbox"])
  for width,height in [(320,720),(390,844),(768,1024),(1024,768),(1280,800),(1920,1080)]:
   page=browser.new_page(viewport={"width":width,"height":height})
   errors=[];mode=["deny"];context_calls=[]
   page.on("pageerror",lambda error:errors.append(str(error)))
   def handler(route):
    req=route.request;u=urlsplit(req.url);path=u.path
    headers={"Access-Control-Allow-Origin":ORIGIN,"Access-Control-Allow-Credentials":"true","Access-Control-Allow-Headers":"authorization,content-type","Access-Control-Allow-Methods":"GET,POST,OPTIONS"}
    def answer(body,status=200):
     return route.fulfill(status=status,content_type="application/json",headers=headers,body=json.dumps(body))
    if req.method=="OPTIONS":return route.fulfill(status=204,headers=headers,body="")
    if u.hostname=="esm.sh":return route.fulfill(status=200,content_type="application/javascript",headers={"Access-Control-Allow-Origin":"*"},body=AUTH_JS)
    if path=="/v1/admin/authorize":return answer({"authenticated":True,"admin_authorized":mode[0]=="master"})
    if path=="/v1/institution/me":
     return answer({"authorized":True,"institutions":[{"id":OTHER,"name":"Outra instituição fictícia","role":"manager"}],"modules":[{"code":"anna-analytics","name":"AnnA Analytics"},{"code":"labmanager","name":"AnnA Infra"}]})
    if path=="/api/v1/auth/access":return answer({"authorized":False},403)
    if path=="/v1/portal/context" and u.hostname=="anna-analytics.elisonborg.workers.dev":
     assert req.method=="GET" and req.all_headers().get("authorization")=="Bearer x.eyJzdWIiOiJmaXh0dXJlIiwiZXhwIjo0MTAyNDQ0ODAwfQ.x"
     context_calls.append(mode[0])
     if mode[0]=="allow":return answer({"authenticated":True,"master":False,"institutions":[{"id":AO,"role":"consultation","permissions":{"report":True}}]})
     if mode[0]=="malformed":return answer({"authenticated":True,"master":False,"institutions":[{"id":AO,"role":"consultation","permissions":{"report":False}}]})
     return answer({"error":"module_not_released"},403)
    if u.hostname=="annaone.com.br":
     if path=="/assets/anna-virtual-widget.js":return route.fulfill(status=200,content_type="application/javascript",body="")
     file=(ROOT/path.lstrip("/")).resolve()
     if file.is_dir():file=file/"index.html"
     if file.is_relative_to(ROOT) and file.is_file():
      content_type=mimetypes.guess_type(file.name)[0] or "application/octet-stream"
      return route.fulfill(status=200,content_type=content_type,body=file.read_bytes())
    return route.fulfill(status=200,content_type="text/css" if path.endswith(".css") else "text/plain",body="")
   page.route("**/*",handler)
   page.goto(ORIGIN+"/app/analytics-apresentacao.html")
   assert page.locator(".anna-institutional-header").is_visible()
   assert page.locator(".anna-institutional-footer").is_visible()
   assert page.get_by_role("heading",name="AnnA Analytics",exact=True).first.is_visible()
   assert page.get_by_text("Piloto institucional exclusivo AnnA One",exact=True).is_visible()
   assert page.locator("a[href='./analytics-acesso.html']").count()==3
   assert "Coleta bloqueada até autorização" in page.locator("#situacao").inner_text()
   assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"),(width,page.evaluate("document.documentElement.scrollWidth"))
   for alias in ("analytics","anna-analytics"):
    page.goto(ORIGIN+"/app/modulo-preview.html?modulo="+alias+"#recursos")
    page.wait_for_url(ORIGIN+"/app/analytics-apresentacao.html#recursos")
   if width in (1280,390):
    for scenario in ("deny","malformed","allow","master"):
     mode[0]=scenario
     with page.expect_response(lambda r: "/v1/admin/authorize" in r.url):
      page.goto(ORIGIN+"/app/index.html")
     tile=page.locator('[data-module-code="anna-analytics"]')
     assert tile.count()==1
     if scenario=="master":
      tile.wait_for(state="visible")
     else:
      page.wait_for_function("document.documentElement.classList.contains('anna-authenticated')")
      # Wait for the dedicated check to have been reached in this scenario.
      page.wait_for_timeout(400)
      assert scenario in context_calls,context_calls
      if scenario=="allow":
       tile.wait_for(state="visible")
      else:
       assert not tile.is_visible()
       assert page.evaluate("!(window.annaAuthorizedModules||[]).some(x=>x.code==='anna-analytics')")
     if scenario in ("master","allow"):
      assert tile.locator("a").get_attribute("href")=="analytics-acesso.html"
    page.goto(ORIGIN+"/")
    assert page.locator("a[href='app/analytics-apresentacao.html']").count()>=1
   assert not errors,errors
   print(f"{width}x{height}: apresentação, dois aliases e navegação; Hub isolado quando aplicável OK")
   page.close()
  browser.close()
if __name__=="__main__":run()
