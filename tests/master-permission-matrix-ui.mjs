import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
const base='http://127.0.0.1:8080',browser=await chromium.launch({headless:true});
const masterHtml=readFileSync('app/admin-master-preview.html','utf8');
const css=masterHtml.match(/<style id="master-permission-matrix-style">([\s\S]*?)<\/style>/)[1];
const fixture=String.raw`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:12px;font:14px Arial} ${css}</style></head><body><select id="org"><option value="">Selecione</option><option value="a">AnnA fictícia</option><option value="b">Filial fictícia</option></select><div id="status"></div><form id="lookup"><input id="email" type="email" required><button id="lookup-submit">Consultar login</button></form><p id="lookup-status"></p><div id="host"></div><script type="module">
import {mountModuleMatrix} from '/app/master-permission-matrix.mjs';
const orgs={a:{id:'a',name:'AnnA fictícia',status:'active'},b:{id:'b',name:'Filial fictícia',status:'active'}},base={id:'m1',code:'labpc',name:'LabPC',status:'available',enabled:false,commercial_enabled:false,effective_enabled:false,parent_allowed:true};
let grants={a:false,b:true};window.fixtureWrites=0;window.fixtureConfirm=true;window.fixtureDelay=false;window.fixtureContradiction=false;window.fixtureReads=[];
const payload=id=>({institution:orgs[id],modules:[{...base,enabled:grants[id],effective_enabled:grants[id],parent_allowed:id==='a'},{...base,id:'m2',code:'anna-display',name:'AnnA Display',enabled:grants[id],commercial_enabled:true,effective_enabled:true,parent_allowed:id==='a'},{...base,id:'m3',code:'service-desk',name:'Service Desk'},{...base,id:'m4',code:'agenda',name:'Agenda',parent_allowed:false}]});
async function read(path){window.fixtureReads.push(path);if(path.includes('?')){const p=new URLSearchParams(path.split('?')[1]);return {institution_id:p.get('institution_id'),institution_status:'active',user:{id:'u',email:p.get('email'),active:true,role:'institution_admin'},modules:payload(p.get('institution_id')).modules.map(m=>({id:m.id,code:m.code,user_enabled:false,institution_enabled:m.effective_enabled,effective:false}))};}
 const id=path.split('/')[4];if(window.fixtureDelay&&id==='a')await new Promise(r=>setTimeout(r,300));return payload(id);}
 let separateDisplayManual=true;
 const origin=payload; // act on the manual source of the selected exact module, not the commercial source.
 const get=async p=>{const d=await read(p);if(p.startsWith('/v1/admin/institutions/')){const item=d.modules.find(x=>x.id==='m2');item.enabled=separateDisplayManual;}return d;};
 async function write(p,b){window.fixtureWrites++;const id=p.split('/')[4];if(b.module_id==='m1')grants[id]=b.enabled;else if(b.module_id==='m2')separateDisplayManual=b.enabled;return {ok:true};}
 const $=id=>document.getElementById(id);mountModuleMatrix({document,select:$('org'),host:$('host'),status:$('status'),read:get,write,confirmChange:()=>window.fixtureConfirm,individualForm:{form:$('lookup'),email:$('email'),status:$('lookup-status'),submit:$('lookup-submit')}});
</script></body></html>`;
try{
 for(const width of [390,768,1024,1363,1600]){
  const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route(base+'/__master_permission_fixture',r=>r.fulfill({status:200,contentType:'text/html; charset=utf-8',body:fixture}));
  await page.goto(base+'/__master_permission_fixture');await page.locator('.pm-tools').waitFor();
  const sel=page.locator('#org'),row=code=>page.locator('tr[data-module-code="'+code+'"]');
  // A late response from organization A may not replace the selected organization B.
  await page.evaluate(()=>{window.fixtureDelay=true;});await sel.selectOption('a');await sel.selectOption('b');
  try{await page.getByText(/Filial fictícia · Ativa/).waitFor({timeout:5000});}catch(e){console.log('Fixture read state:',await page.evaluate(()=>({reads:window.fixtureReads,body:document.body.innerText,selected:document.querySelector('#org').value})),errors);throw e;}await page.waitForTimeout(350);
  assert.match(await page.locator('.pm-matrix>p').innerText(),/Filial fictícia/);assert.match(await row('labpc').innerText(),/Bloqueio da matriz/);
  await page.evaluate(()=>{window.fixtureDelay=false;});await sel.selectOption('a');await page.getByText(/AnnA fictícia · Ativa/).waitFor();
  assert.equal(await row('service-desk').getByRole('button').isEnabled(),false);assert.equal(await row('agenda').getByRole('button').isEnabled(),false);
  await page.evaluate(()=>{window.fixtureConfirm=false;});await row('labpc').getByRole('button',{name:'Conceder manual'}).click();assert.equal(await page.evaluate(()=>window.fixtureWrites),0);
  await page.evaluate(()=>{window.fixtureConfirm=true;});await row('labpc').getByRole('button',{name:'Conceder manual'}).click();await page.getByText(/Origem manual concedida e conferida/).waitFor();assert.match(await row('labpc').innerText(),/Condição institucional atendida/);
  await row('anna-display').getByRole('button',{name:'Revogar manual'}).click();await page.getByText(/Origem manual revogada e conferida/).waitFor();const cols=await row('anna-display').locator('td').allTextContents();assert.equal(cols[1],'Não');assert.equal(cols[2],'Sim');assert.match(cols[4],/Condição institucional atendida/);
  await page.locator('#email').fill('fixture@example.invalid');await page.getByRole('button',{name:'Consultar login'}).click();await page.getByText(/Administrador institucional · vínculo ativo/).waitFor();assert.match(await row('labpc').innerText(),/Herança legada/);assert.match(await row('agenda').innerText(),/Bloqueio da matriz/);
  await page.locator('#email').fill('outro@example.invalid');assert.equal(await page.getByText('Condição do login',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.fixtureWrites),2);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  assert.deepEqual(errors,[]);await page.close();console.log('Matriz Master '+width+' px: consulta, corrida entre instituições, confirmação, revogação seletiva, perfil e layout OK.');
 }
 // Real legacy entry point, mocked network and authenticated identity; no real login or API write.
 const fixtureJwt='x.'+Buffer.from(JSON.stringify({sub:'master-fixture',exp:Date.now()/1000+3600})).toString('base64url')+'.x';
 const page=await browser.newPage({viewport:{width:390,height:850}});let individual=false,writes=0,viewer='fixture@example.invalid',selected='a';
 await page.route('https://**/*',async route=>{
  const u=new URL(route.request().url()),headers={'access-control-allow-origin':base,'access-control-allow-headers':'authorization,content-type','access-control-allow-credentials':'true','access-control-allow-methods':'GET,PUT,OPTIONS'};
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
  if(u.hostname==='esm.sh')return route.fulfill({status:200,headers,contentType:'application/javascript',body:'export function createAuthClient(){return {getSession:async()=>({data:{user:{id:"master-fixture",email:"master@example.invalid"},session:{access_token:'+JSON.stringify(fixtureJwt)+'}}})}}'});
  let data;
  if(u.pathname.endsWith('/admin/authorize'))data={authenticated:true,admin_authorized:true};
  else if(u.pathname.endsWith('/admin/user-modules')&&!u.search)data={items:[{id:'a',name:'Organização A'},{id:'b',name:'Organização B'}]};
  else if(u.pathname.endsWith('/admin/user-modules')){
   selected=u.searchParams.get('institution_id');viewer=u.searchParams.get('email');if(route.request().method()==='PUT'){writes++;assert.equal(selected,'a');assert.equal(viewer,'fixture@example.invalid');individual=route.request().postDataJSON().enabled;data={saved:true};}
   else data={institution_id:selected,institution_status:'active',user:{id:'user-'+viewer,email:viewer,role:'teacher',active:true},modules:[{id:'m1',code:'labpc',name:'LabPC',status:'available',institution_enabled:true,user_enabled:individual,effective:individual}]};
  }else return route.abort();
  return route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify(data)});
 });
 await page.goto(base+'/app/gestao-acessos-por-login.html');await page.getByText(/Escolha a instituição e informe o login existente/).waitFor();
 await page.locator('#institution').selectOption('a');await page.locator('#email').fill('fixture@example.invalid');await page.getByRole('button',{name:'Consultar módulos do login'}).click();await page.getByRole('button',{name:'Conceder individual'}).waitFor();
 page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'Conceder individual'}).click();assert.equal(writes,0);
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Conceder individual'}).click();await page.getByText(/Concessão individual registrada e conferida/).waitFor();assert.equal(individual,true);assert.equal(writes,1);
 await page.locator('#email').fill('outro@example.invalid');assert.equal(await page.getByRole('button',{name:'Revogar individual'}).isVisible(),false);assert.equal(writes,1);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await page.close();console.log('Permissões por login: confirmação, cancelamento, leitura pós-gravação fictícia, invalidação do contexto e mobile OK.');
}finally{await browser.close();}
