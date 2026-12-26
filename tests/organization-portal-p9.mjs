import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true}),base="http://127.0.0.1:8080";
try{
 for(const mode of ["mixed","teacher","master"]){
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  await page.route("https://**/*",async route=>{
   const u=new URL(route.request().url()),headers={"access-control-allow-origin":base,"access-control-allow-headers":"authorization,content-type","access-control-allow-credentials":"true"};
   if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
   if(u.hostname==="esm.sh")return route.fulfill({status:200,headers,contentType:"application/javascript",body:'export function createAuthClient(){return {getSession:async()=>({data:{user:{id:"fixture",email:"test@example.invalid"},session:{access_token:"x.eyJzdWIiOiJmaXh0dXJlIiwiZXhwIjo0MTAyNDQ0ODAwfQ.x"}}})}}'});
   let d;
   if(u.pathname.endsWith("/admin/authorize"))d={authenticated:true,admin_authorized:mode==="master"};
   else if(u.pathname.endsWith("/institution/me"))d={authorized:true,modules:[{code:"labmanager",name:"AnnA Infra"},{code:"inventario",name:"Inventário"}],institutions:[{id:"a",name:"Escola A",role:"teacher"},...(mode==="mixed"?[{id:"b",name:"Escola B",role:"institution_admin"}]:[])]};
   else return route.abort();
   return route.fulfill({status:200,headers,contentType:"application/json",body:JSON.stringify(d)});
  });
  await page.goto(base+"/app/");await page.locator('#hub-access-retry').waitFor({state:'visible'});
  const nav=page.locator("#organization-users-nav");assert.equal(await nav.evaluate(e=>getComputedStyle(e).display!=="none"),mode!=="teacher");
  assert.equal(await nav.getAttribute("href"),"./gestao-usuarios.html");
  assert.equal(await page.locator('[data-module-code="labmanager"]').isVisible(),true);
  assert.equal(await page.locator('[data-module-code="inventario"]').isVisible(),true);
  assert.equal(await page.locator('[data-module="AnnA Meet"]').isVisible(),mode==="master");
  assert.equal(await page.locator('[data-module="AnnA Guia"]').isVisible(),mode==="master");
  assert.equal(await page.locator('[data-module-code="deploy"]').isVisible(),mode==="master");
  await page.close();
  console.log("Menu de gestão multi-instituição:",mode);
 }
}finally{await browser.close()}
