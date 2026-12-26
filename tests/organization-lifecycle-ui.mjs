import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true}),base="http://127.0.0.1:8080";
const school={id:"a",name:"Escola fictícia"},unit={id:"b",name:"Unidade fictícia"};
try{
 for(const width of [1280,360]){
 const page=await browser.newPage({viewport:{width,height:900}}),errors=[],writes=[];
 const people=[{id:"u1",display_name:"Pessoa A",email:"a@example.invalid",role:"teacher",active:true,can_edit:true,can_manage_lifecycle:true,lifecycle_state:"active"},{id:"u2",display_name:"Pessoa B",email:"b@example.invalid",role:"teacher",active:true,can_edit:true,can_manage_lifecycle:true,lifecycle_state:"active"},{id:"u3",display_name:"Pessoa C",email:"c@example.invalid",role:"manager",active:false,can_edit:false,can_manage_lifecycle:true,lifecycle_state:"terminated"},{id:"u4",display_name:"Admin D",email:"d@example.invalid",role:"institution_admin",active:true,can_edit:false,can_manage_lifecycle:false}];
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("https://**/*",async route=>{
  const u=new URL(route.request().url()),method=route.request().method(),headers={"access-control-allow-origin":base,"access-control-allow-credentials":"true","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"GET,POST,OPTIONS"};
  if(method==="OPTIONS")return route.fulfill({status:204,headers});
  let body;
  if(u.pathname.endsWith("/token"))body={token:'x.'+Buffer.from(JSON.stringify({sub:'fixture-admin',exp:Date.now()/1000+3600})).toString('base64url')+'.x'};
  else if(u.pathname.endsWith("/organization-users")){
   const id=u.searchParams.get("institution_id");
   if(method==="GET")body=id?{institution:id==="a"?school:unit,people:id==="a"?people:[],pending:[],modules:[]}: {institutions:[school,unit]};
   else{const b=route.request().postDataJSON();writes.push({id,...b});assert.equal(id,"a");const target=b.operation==="suspend"?"suspended":b.operation==="terminate"?"terminated":"active";
    const snapshot=b.user_ids.map(uid=>{const p=people.find(x=>x.id===uid);return {user_id:uid,state:p.lifecycle_state,role:p.role,permissions:p.active?[{module_id:"agenda"}]:[],assignments:1}});
    const revoked=snapshot.reduce((n,x)=>n+x.permissions.length,0);
    if(b.action==="lifecycle_preview")body={ok:true,snapshot,requested:snapshot.length,revoked_permissions:revoked,target_state:target};
    else{assert.equal(b.action,"lifecycle_apply");assert.equal(b.confirmed,true);assert.deepEqual(b.snapshot,snapshot);for(const p of people.filter(x=>b.user_ids.includes(x.id))){p.lifecycle_state=target;p.active=target==="active";p.can_edit=p.active}body={ok:true,batch_id:"test-lifecycle",changed:snapshot.length,revoked_permissions:revoked,target_state:target}}
   }
  }else return route.abort();
  return route.fulfill({status:200,headers,contentType:"application/json",body:JSON.stringify(body)});
 });
 await page.goto(base+"/app/gestao-usuarios.html");await page.waitForFunction(()=>document.getElementById("status").textContent.includes("Organização autorizada"));
 await page.locator("#tabLifecycle").click();assert.equal(await page.locator("#lifePeople input").count(),2);
 await page.locator("#lifeSelect").click();await page.locator("#lifePreview").click();await page.locator("#lifeReview").waitFor();
 assert.equal(writes.length,1);assert.equal(await page.locator("#lifeRows tbody tr").count(),2);assert.equal(await page.locator("#lifeApply").isDisabled(),true);
 await page.locator("#lifeReason").fill("Suspensão autorizada");await page.locator("#lifeConfirm").check();await page.locator("#lifeReason").fill("Suspensão temporária autorizada");assert.equal(await page.locator("#lifeApply").isDisabled(),true);
 await page.locator("#lifeConfirm").check();await page.locator("#lifeApply").click();await page.waitForFunction(()=>document.getElementById("status").textContent.includes("test-lifecycle"));
 assert.equal(writes.length,2);assert.equal(writes[1].operation,"suspend");assert.equal(await page.locator("#lifePeople input").count(),0);
 await page.locator("#lifeAction").selectOption("reactivate");assert.equal(await page.locator("#lifePeople input").count(),2);assert.equal(await page.locator('#lifePeople input[value="u3"]').count(),0);
 await page.locator("#lifeAction").selectOption("reintegrate");assert.equal(await page.locator("#lifePeople input").count(),1);
 await page.locator('#lifePeople input[value="u3"]').check();await page.locator("#lifePreview").click();await page.locator("#lifeReview").waitFor();
 await page.locator("#institution").selectOption("b");await page.waitForFunction(()=>document.getElementById("status").textContent.includes("0 vínculo(s)"));
 assert.equal(await page.locator("#lifeReview").isVisible(),false);assert.equal(await page.locator("#lifeApply").isDisabled(),true);assert.equal(writes.length,3);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await page.close();
 console.log("P6 suspensão, confirmação, reintegração e escopo:",width);
 }
}finally{await browser.close()}
