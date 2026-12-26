import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true}),base="http://127.0.0.1:8080",a={id:"a",name:"Escola fictícia"},b={id:"b",name:"Empresa fictícia"};
try{
 for(const width of [1280,360]){
 const page=await browser.newPage({viewport:{width,height:850},acceptDownloads:true}),errors=[],calls=[];
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("https://**/*",async route=>{
  const u=new URL(route.request().url()),headers={"access-control-allow-origin":base,"access-control-allow-credentials":"true","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"GET,OPTIONS"};
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
  let d;
  if(u.pathname.endsWith("/token"))d={token:'x.'+Buffer.from(JSON.stringify({sub:'fixture-admin',exp:Date.now()/1000+3600})).toString('base64url')+'.x'};
  else if(u.pathname.endsWith("/organization-users"))d={institutions:[a,b]};
  else if(u.pathname.endsWith("/organization-audit")){
   const q=Object.fromEntries(u.searchParams);calls.push(q);
   const e={id:"evt",category:"permissions",action:"grant",actor_id:"actor",actor_name:"=FÓRMULA",item_count:2,created_at:"2026-12-01T12:00:00Z",reason:"Motivo fictício"};
   if(q.event_id)d={event:{...e,detail:{before:[{enabled:false}],enabled_after:true}}};
   else {const total=q.institution_id==="b"?0:101,size=Number(q.size),p=Number(q.page);d={institution:q.institution_id==="b"?b:a,filters:{from:q.from,to:q.to,category:q.category,actor_id:q.actor_id||null},generated_at:"2026-12-03T12:00:00Z",total,page:p,size,events:Array.from({length:Math.max(0,Math.min(size,total-(p-1)*size))},()=>e),current_summary:{total:10,active:8,suspended:1,terminated:1,inactive:0,pending_requests:3,enabled_permissions:14,active_assignments:7}}}
  }else return route.abort();
  return route.fulfill({status:200,headers,contentType:"application/json",body:JSON.stringify(d)});
 });
 await page.goto(base+"/app/gestao-usuarios-auditoria.html?institution_id=a");await page.locator("#report").waitFor();assert.equal(await page.locator("#metrics .metric").count(),8);assert.equal(await page.locator("#events tr").count(),100);
 await page.locator("#events button").first().click();await page.locator("#detail").waitFor();assert.match(await page.locator("#detailData").textContent(),/enabled_after/);
 await page.locator("#next").click();await page.waitForFunction(()=>document.getElementById("page").textContent.includes("Página 2"));assert.equal(await page.locator("#events tr").count(),1);
 const downloadPromise=page.waitForEvent("download");await page.locator("#export").click();const dl=await downloadPromise;const stream=await dl.createReadStream();let csv="";for await(const chunk of stream)csv+=chunk.toString();assert.ok(csv.includes("'=FÓRMULA"));assert.ok(csv.includes('"Eventos neste arquivo";"101"'));assert.equal(calls.at(-1).size,"1000");
 await page.locator("#category").selectOption("permissions");assert.equal(await page.locator("#report").isVisible(),false);await page.locator("#search").click();await page.locator("#report").waitFor();assert.equal(calls.at(-1).category,"permissions");
 await page.locator("#institution").selectOption("b");assert.equal(await page.locator("#report").isVisible(),false);await page.locator("#search").click();await page.locator("#report").waitFor();assert.match(await page.locator("#count").textContent(),/0 evento/);assert.equal(calls.at(-1).institution_id,"b");
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await page.close();console.log("Auditoria, detalhe, paginação, CSV protegido e troca de organização:",width);
 }
}finally{await browser.close()}
