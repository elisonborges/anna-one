import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true}),base="http://127.0.0.1:8080";
try{
 for(const width of [1280,360]){
 const page=await browser.newPage({viewport:{width,height:850},acceptDownloads:true}),errors=[],calls=[];
 page.on("pageerror",e=>errors.push(e.message));let stored=false,cap=2000000;
 await page.route("https://**/*",async route=>{
  const u=new URL(route.request().url()),method=route.request().method(),headers={"access-control-allow-origin":base,"access-control-allow-credentials":"true","access-control-allow-headers":"authorization,content-type,x-file-name","access-control-allow-methods":"GET,POST,OPTIONS"};
  if(method==="OPTIONS")return route.fulfill({status:204,headers});let d;
  if(u.pathname.endsWith("/token"))d={token:"fake-token"};
  else if(u.pathname.endsWith("/organization-users"))d={institutions:[{id:"a",name:"Escola A"},{id:"b",name:"Escola B"}]};
  else if(u.pathname.endsWith("/anna-storage")){
   const org=u.searchParams.get("institution_id"),action=u.searchParams.get("action");calls.push({org,action,method});
   if(u.searchParams.has("file_id"))return route.fulfill({status:200,headers,contentType:"application/pdf",body:"%PDF-1.4\n%%EOF"});
   if(action==="config"){const b=route.request().postDataJSON();assert.equal(b.confirmed,true);cap=b.max_bytes;d={ok:true}}
   else if(action==="upload"){assert.equal(org,"a");assert.match(route.request().headers()["x-file-name"],/arquivo.pdf/);stored=true;d={ok:true,duplicate:false}}
   else if(!org)d={master:true,provider_configured:true,policy:{enabled:true,max_bytes:8000000000},usage:{reserved_bytes:0,ready_bytes:0},database_bytes:24000000,quotas:[]};
   else d={master:true,provider_configured:true,enabled:true,quota_bytes:cap,usage:{reserved_bytes:stored&&org==="a"?1000000:0,ready_bytes:stored&&org==="a"?1000000:0},files:stored&&org==="a"?[{id:"file",filename:"arquivo.pdf",size_bytes:1000000,status:"ready"}]:[]};
  }else return route.abort();
  return route.fulfill({status:200,headers,contentType:"application/json",body:JSON.stringify(d)});
 });
 await page.goto(base+"/app/anna-storage.html?institution_id=a");await page.locator("#archive").waitFor();assert.equal(await page.locator("#org").inputValue(),"a");
 await page.locator("#file").setInputFiles({name:"arquivo.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n%%EOF")});assert.equal(await page.locator("#upload").isDisabled(),true);await page.locator("#confirmUpload").check();await page.locator("#upload").click();await page.waitForFunction(()=>document.getElementById("status").textContent.includes("Arquivo registrado"));
 assert.equal(await page.locator("#files tr").count(),1);assert.equal(await page.locator("#upload").isDisabled(),true);const dl=page.waitForEvent("download");await page.locator("#files button").click();assert.equal((await dl).suggestedFilename(),"arquivo.pdf");
 await page.locator("#limit").fill("1.1");assert.equal(await page.locator("#save").isDisabled(),true);await page.locator("#confirm").check();await page.locator("#save").click();await page.waitForFunction(()=>document.getElementById("status").textContent.includes("Configuração registrada"));assert.match(await page.locator("#notice").textContent(),/85%/);
 await page.locator("#org").selectOption("b");await page.waitForFunction(()=>document.getElementById("status").textContent.includes("Consulta atualizada"));assert.equal(await page.locator("#files tr").count(),0);
 await page.locator("#org").selectOption("");await page.waitForFunction(()=>document.getElementById("status").textContent.includes("Consulta atualizada"));assert.equal(await page.locator("#archive").isVisible(),false);assert.match(await page.locator("#usage").textContent(),/Banco central/);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await page.close();console.log("AnnA Storage: cota, upload, download, alerta e escopo",width);
 }
}finally{await browser.close()}
