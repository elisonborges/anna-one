import assert from "node:assert/strict";
import {chromium} from "playwright";
const browser=await chromium.launch({headless:true});
const base="http://127.0.0.1:8080",one={id:"a",name:"Escola fictícia"},two={id:"b",name:"Empresa fictícia",parent_name:"Matriz fictícia"};
try{
 for(const width of [1280,360]){
 const page=await browser.newPage({viewport:{width,height:900}}),errors=[],writes=[];
 page.on("pageerror",e=>errors.push(e.message));
 await page.route("https://**/*",async route=>{
  const u=new URL(route.request().url()),method=route.request().method(),headers={"access-control-allow-origin":base,"access-control-allow-credentials":"true","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"GET,POST,OPTIONS"};
  if(method==="OPTIONS")return route.fulfill({status:204,headers});
  let body;
  if(u.pathname.endsWith("/token"))body={token:'x.'+Buffer.from(JSON.stringify({sub:'fixture-admin',exp:Date.now()/1000+3600})).toString('base64url')+'.x'};
  else if(u.pathname.endsWith("/organization-users")){
   const id=u.searchParams.get("institution_id");
   if(method==="GET")body=id?{institution:id==="a"?one:two,people:[],pending:[]}: {institutions:[one,two]};
   else{const b=route.request().postDataJSON();writes.push({id,...b});body=b.action==="preview"?{rows:b.rows.map(r=>({display_name:r.name,email:r.email,requested_role:r.role,result:"new_request"}))}:{created:b.rows.length,skipped:0}}
  }else return route.abort();
  return route.fulfill({status:200,headers,contentType:"application/json",body:JSON.stringify(body)});
 });
 await page.goto(base+"/app/gestao-usuarios.html");await page.locator("#workspace").waitFor();await page.waitForFunction(()=>!document.getElementById("institution").disabled);
 await page.locator("#institution").selectOption("b");await page.waitForFunction(()=>document.getElementById("scopeHint").textContent.includes("Matriz fictícia"));
 await page.locator("#tabImport").click();
 await page.locator("#file").setInputFiles({name:"profissionais.csv",mimeType:"text/csv",buffer:Buffer.from("nome;email;perfil;departamento;cargo\nPessoa Teste;teste@example.invalid;Coordenação;Ensino;Coordenador\n")});
 await page.locator("#preview").waitFor();assert.equal(await page.locator("#commit").isDisabled(),true);
 assert.equal(writes[0].id,"b");assert.equal(writes[0].rows[0].role,"manager");assert.equal(writes.length,1);
 await page.locator("#confirm").check();await page.locator("#commit").click();await page.waitForFunction(()=>document.getElementById("status").textContent.includes("Nenhum convite enviado"));
 assert.equal(writes[1].action,"import");assert.equal(writes[1].confirmed,true);assert.equal(writes[1].id,"b");
 await page.locator("#tabImport").click();await page.locator("#file").setInputFiles("/tmp/anna-people.xlsx");await page.locator("#preview").waitFor();
 assert.equal(writes[2].rows[0].email,"xlsx@example.invalid");assert.equal(writes[2].rows[0].role,"teacher");
 await page.locator("#file").setInputFiles("/tmp/anna-people-formula.xlsx");await page.waitForFunction(()=>document.getElementById("status").textContent.includes("fórmulas"));
 assert.equal(writes.length,3);assert.equal(await page.locator("#preview").isVisible(),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);await page.close();console.log("CSV, XLSX, confirmação e escopo:",width);
 }
}finally{await browser.close()}
