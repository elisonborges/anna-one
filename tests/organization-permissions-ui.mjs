import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true}),base="http://127.0.0.1:8080";
const school={id:"a",name:"Escola fictícia"},unit={id:"b",name:"Unidade fictícia"};
try{
 for(const width of [1280,360]){
 const page=await browser.newPage({viewport:{width,height:900}}),errors=[],writes=[];
 const people=[{id:"u1",display_name:"Pessoa A",email:"a@example.invalid",role:"teacher",active:true,can_edit:true},{id:"u2",display_name:"Pessoa B",email:"b@example.invalid",role:"teacher",active:true,can_edit:true},{id:"u3",display_name:"Gestor C",email:"c@example.invalid",role:"manager",active:true,can_edit:true},{id:"u4",display_name:"Admin D",email:"d@example.invalid",role:"institution_admin",active:true,can_edit:false}];
 const modules=[{module_id:"agenda",name:"Agenda Educacional",supported:true,can_grant:true},{module_id:"labpc",name:"LabPC",supported:true,can_grant:true},{module_id:"unavailable",name:"Módulo não autorizado",supported:true,can_grant:false},{module_id:"desk",name:"Service Desk",supported:false,can_grant:false}];
 let current=false;page.on("pageerror",e=>errors.push(e.message));
 await page.route("https://**/*",async route=>{
  const u=new URL(route.request().url()),method=route.request().method(),headers={"access-control-allow-origin":base,"access-control-allow-credentials":"true","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"GET,POST,OPTIONS"};
  if(method==="OPTIONS")return route.fulfill({status:204,headers});
  let body;
  if(u.pathname.endsWith("/token"))body={token:'x.'+Buffer.from(JSON.stringify({sub:'fixture-admin',exp:Date.now()/1000+3600})).toString('base64url')+'.x'};
  else if(u.pathname.endsWith("/organization-users")){
   const id=u.searchParams.get("institution_id");
   if(method==="GET")body=id?{institution:id==="a"?school:unit,people:id==="a"?people:[],pending:[],modules:id==="a"?modules:[]}: {institutions:[school,unit]};
   else{const b=route.request().postDataJSON();writes.push({id,...b});assert.equal(id,"a");
    const snapshot=b.user_ids.flatMap(uid=>b.module_ids.map(mid=>({user_id:uid,module_id:mid,role:"teacher",enabled:current,updated_at:null,can_grant:true})));
    if(b.action==="permissions_preview")body={ok:true,snapshot,requested:snapshot.length,changed:current===b.enabled?0:snapshot.length,unchanged:current===b.enabled?snapshot.length:0};
    else{assert.equal(b.action,"permissions_apply");assert.equal(b.confirmed,true);assert.deepEqual(b.snapshot,snapshot);current=b.enabled;body={ok:true,batch_id:"test-batch",changed:snapshot.length,unchanged:0}}
   }
  }else return route.abort();
  return route.fulfill({status:200,headers,contentType:"application/json",body:JSON.stringify(body)});
 });
 await page.goto(base+"/app/gestao-usuarios.html");await page.locator("#tabPermissions").waitFor();await page.waitForFunction(()=>document.getElementById("status").textContent.includes("Organização autorizada"));
 await page.locator("#tabPermissions").click();
 assert.equal(await page.locator("#permPeople input").count(),3);
 assert.equal(await page.locator('#permModules input[value="unavailable"]').isDisabled(),true);
 assert.equal(await page.locator('#permModules input[value="desk"]').isDisabled(),true);
 await page.locator("#permRole").selectOption("teacher");await page.locator("#permSelectVisible").click();
 await page.locator('#permModules input[value="agenda"]').check();await page.locator('#permModules input[value="labpc"]').check();
 assert.match(await page.locator("#permCount").textContent(),/2 profissional.*2 módulo.*4 combinação/);
 await page.locator("#permPreview").click();await page.locator("#permReview").waitFor();assert.equal(writes.length,1);assert.equal(writes[0].action,"permissions_preview");
 assert.equal(await page.locator("#permRows tbody tr").count(),4);assert.equal(await page.locator("#permApply").isDisabled(),true);
 await page.locator("#permReason").fill("Implantação da Agenda");await page.locator("#permConfirm").check();await page.locator("#permReason").fill("Implantação autorizada");assert.equal(await page.locator("#permApply").isDisabled(),true);
 await page.locator("#permConfirm").check();await page.locator("#permApply").click();await page.waitForFunction(()=>document.getElementById("status").textContent.includes("test-batch"));
 assert.equal(writes.length,2);assert.equal(writes[1].enabled,true);assert.deepEqual(writes[1].user_ids,["u1","u2"]);assert.equal(await page.locator("#permReview").isVisible(),false);
 await page.locator("#permAction").selectOption("revoke");assert.equal(await page.locator('#permModules input[value="unavailable"]').isEnabled(),true);assert.equal(await page.locator('#permModules input[value="desk"]').isDisabled(),true);
 await page.locator("#permSelectVisible").click();await page.locator('#permModules input[value="agenda"]').check();await page.locator("#permPreview").click();await page.locator("#permReview").waitFor();
 await page.locator("#institution").selectOption("b");await page.waitForFunction(()=>document.getElementById("status").textContent.includes("0 vínculo(s)"));
 assert.equal(await page.locator("#permReview").isVisible(),false);assert.equal(await page.locator("#permApply").isDisabled(),true);assert.equal(writes.length,3);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await page.close();
 console.log("P5 seleção, prévia, confirmação, revogação e escopo:",width);
 }
}finally{await browser.close()}
