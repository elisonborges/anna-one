import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true}),base="http://127.0.0.1:8080",school={id:"a",name:"Escola fictícia"},unit={id:"b",name:"Unidade fictícia",parent_name:school.name,parent_institution_id:school.id};
try{
 for(const width of [1280,360]){
 const page=await browser.newPage({viewport:{width,height:900}}),errors=[],writes=[];
 const profile={id:"person-a",display_name:"Pessoa A",email:"a@example.invalid",role:"teacher",active:true,department:"Ensino",job_title:"Docente",revision:1,can_edit:true,role_change_available:true};
 const locked={id:"person-b",display_name:"Pessoa B",email:"b@example.invalid",role:"teacher",active:true,department:"Ensino",job_title:"Docente",revision:0,can_edit:true,role_change_available:false};
 const admin={id:"admin",display_name:"Administrador",email:"admin@example.invalid",role:"institution_admin",active:true,can_edit:false};
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("https://**/*",async route=>{
  const u=new URL(route.request().url()),method=route.request().method(),headers={"access-control-allow-origin":base,"access-control-allow-credentials":"true","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"GET,POST,OPTIONS"};
  if(method==="OPTIONS")return route.fulfill({status:204,headers});
  let body;
  if(u.pathname.endsWith("/token"))body={token:'x.'+Buffer.from(JSON.stringify({sub:'fixture-admin',exp:Date.now()/1000+3600})).toString('base64url')+'.x'};
  else if(u.pathname.endsWith("/organization-users")){
   const id=u.searchParams.get("institution_id");
   if(method==="GET")body=id?{institution:id==="a"?school:unit,people:id==="a"?[profile,locked,admin]:[],pending:[]}: {institutions:[school,unit]};
   else {const b=route.request().postDataJSON();writes.push({id,...b});assert.equal(id,"a");assert.equal(b.action,"edit_membership");Object.assign(profile,{role:b.role,department:b.department,job_title:b.job_title,revision:2});body={ok:true,revision:2,role_changed:true}}
  }else return route.abort();
  return route.fulfill({status:200,headers,contentType:"application/json",body:JSON.stringify(body)});
 });
 await page.goto(base+"/app/gestao-usuarios.html");await page.getByRole("button",{name:"Editar vínculo de Pessoa A"}).waitFor();
 assert.equal(await page.getByRole("button",{name:"Editar vínculo de Administrador"}).count(),0);
 await page.locator("#peopleRole").selectOption("teacher");assert.equal(await page.locator("#peopleRows tbody tr").count(),2);
 await page.getByRole("button",{name:"Editar vínculo de Pessoa B"}).click();assert.equal(await page.locator("#editRole").isDisabled(),true);
 await page.locator("#editCancel").click();
 await page.getByRole("button",{name:"Editar vínculo de Pessoa A"}).click();assert.equal(await page.locator("#editRole").isEnabled(),true);
 assert.equal(await page.locator("#editDepartment").inputValue(),"Ensino");
 await page.locator("#editRole").selectOption("manager");await page.locator("#editDepartment").fill("Coordenação");await page.locator("#editJob").fill("Coordenador");await page.locator("#editReason").fill("Mudança autorizada");assert.equal(await page.locator("#editSave").isDisabled(),true);
 await page.locator("#editConfirm").check();await page.locator("#editJob").fill("Coordenador pedagógico");assert.equal(await page.locator("#editSave").isDisabled(),true);await page.locator("#editConfirm").check();await page.locator("#editSave").click();
 await page.waitForFunction(()=>document.getElementById("status").textContent.includes("Vínculo atualizado"));
 assert.equal(writes.length,1);assert.equal(writes[0].expected_role,"teacher");assert.equal(writes[0].revision,1);assert.equal(writes[0].role,"manager");assert.equal(writes[0].confirmed,true);
 await page.locator("#peopleRole").selectOption("");await page.getByRole("button",{name:"Editar vínculo de Pessoa A"}).click();assert.equal(await page.locator("#editRole").inputValue(),"manager");
 await page.locator("#unitTarget").selectOption("b");await page.locator("#prepareUnit").click();await page.waitForFunction(()=>document.getElementById("status").textContent.includes("Confira o novo vínculo"));assert.equal(await page.locator("#institution").inputValue(),"b");assert.equal(await page.locator("#email").inputValue(),"a@example.invalid");assert.equal(await page.locator("#role").inputValue(),"manager");assert.equal(await page.locator("#department").inputValue(),"");assert.equal(await page.locator("#intake").isVisible(),true);
 assert.equal(await page.locator("#editPanel").isVisible(),false);assert.equal(writes.length,1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await page.close();
 console.log("Gestão de vínculos e isolamento de interface:",width);
 }
}finally{await browser.close()}
