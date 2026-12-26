import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const base='http://127.0.0.1:8080',browser=await chromium.launch();
const A='org-a',B='org-b',C='org-c';
const codes=['anna-flow','nexus','agenda','turmas-e-alunos','inventario','anna-recepcao','service-desk','anna-analytics','anna-display'];
const jwt=id=>'x.'+Buffer.from(JSON.stringify({sub:id,exp:4102444800})).toString('base64url')+'.x';
const sdk=`export function createAuthClient(){return {getSession:async()=>{const r=await fetch('https://fixture.example.invalid/session',{cache:'no-store'});return r.json()}}}`;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function fixture(width=1024){
 const page=await browser.newPage({viewport:{width,height:900}}),calls=[],errors=[];
 const state={actor:'teacher',tokenActor:null,master:false,central:false,individual:false,sd:false,analytics:false,connect:false,connectId:A,admin:false,flow:false,nexus:false,flowMaster:null,changeDuringRead:false,denyNative:false};
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://**/*',async r=>{
  const u=new URL(r.request().url()),method=r.request().method(),headers={'access-control-allow-origin':base,'access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-credentials':'true'};
  if(method==='OPTIONS')return r.fulfill({status:204,headers});
  if(u.hostname==='esm.sh')return r.fulfill({status:200,headers,contentType:'application/javascript',body:sdk});
  let d,status=200;
  if(u.hostname==='fixture.example.invalid')d={data:{user:{id:state.actor,email:state.actor+'@example.invalid'},session:{access_token:jwt(state.tokenActor||state.actor)}}};
  else if(u.pathname==='/v1/admin/authorize'){calls.push({path:u.pathname,method});d={authenticated:true,admin_authorized:state.master};if(state.changeDuringRead){state.changeDuringRead=false;state.actor='other';}}
  else if(u.pathname==='/v1/institution/me')d={authorized:true,institutions:[{id:A,name:'AnnA One fictícia',role:state.admin?'institution_admin':'teacher'},{id:B,name:'Outra fictícia',role:'teacher'}],modules:state.central&&state.individual?codes.map(code=>({code,name:code})):[]};
  else if(u.pathname==='/api/v1/auth/access')d={authorized:state.sd};
  else if(u.pathname==='/v1/portal/context')d={authenticated:true,master:false,institutions:state.analytics?[{id:A,role:'consultation',permissions:{report:true}}]:[]};
  else if(u.searchParams.get('mode')==='governance_context')d={authorized:state.connect,institutions:[{id:state.connectId}]};
  else if(u.pathname==='/v1/flow/context'){calls.push({path:u.pathname,method});d={authenticated:true,scope:'flow-context-v1',master:state.flowMaster??state.master,institutions:state.flow?[{institution_id:A,name:'AnnA One fictícia'},{institution_id:B,name:'Outra fictícia'}]:[]};}
  else if(u.pathname==='/v1/nexus/context'){calls.push({path:u.pathname,method});d={authenticated:true,scope:'nexus-context-v1',master:state.master,institutions:state.nexus?[{id:A,name:'AnnA One fictícia'}]:[]};}
  else if(u.pathname==='/api/portal-flow/session'||u.pathname==='/api/portal-nexus/session'){
   calls.push({path:u.pathname,method,body:r.request().postDataJSON(),token:r.request().headers().authorization});
   if(state.denyNative){status=403;d={error:'denied'};}else d={redirect:u.pathname.includes('flow')?'/operator.html':'/'};
  }else if(['flow.annaone.com.br','nexus.annaone.com.br'].includes(u.hostname)&&r.request().isNavigationRequest())return r.fulfill({status:200,contentType:'text/html',body:'<h1>Destino fictício</h1>'});
  else return r.abort();
  return r.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(d)});
 });
 return {page,state,calls,errors};
}
const waitHub=p=>p.locator('#hub-access-retry').waitFor({state:'visible'});
const card=(p,c)=>p.locator('[data-module-code="'+c+'"]');
const visible=async(p,c)=>card(p,c).isVisible();
const refresh=async p=>{await p.locator('#hub-access-retry').click();await waitHub(p)};
try{
 for(const width of [390,768,1024,1363,1600]){
  const {page:p,state:s,calls,errors}=await fixture(width);
  await p.goto(base+'/app/');await waitHub(p);
  for(const code of codes)assert.equal(await visible(p,code),false,code+' sem concessão');
  s.central=true;await refresh(p);for(const c of codes)assert.equal(await visible(p,c),false,c+' sem individual');
  s.individual=true;await refresh(p);
  for(const c of codes.slice(0,6))assert.equal(await visible(p,c),true,c+' concessão central');
  for(const c of codes.slice(6))assert.equal(await visible(p,c),false,c+' controle dedicado/Master');
  s.sd=true;s.analytics=true;s.admin=true;s.connect=true;s.connectId=C;await refresh(p);
  assert.equal(await visible(p,'service-desk'),true);assert.equal(await visible(p,'anna-analytics'),true);
  assert.equal(await p.locator('#connect-governance-nav').evaluate(e=>getComputedStyle(e).display!=='none'),false,'resposta de instituição não administrada');
  s.connectId=A;await refresh(p);assert.equal(await p.locator('#connect-governance-nav').evaluate(e=>getComputedStyle(e).display!=='none'),true);
  s.individual=false;s.sd=false;s.analytics=false;s.connect=false;await refresh(p);
  for(const c of codes)assert.equal(await visible(p,c),false,c+' revogado');
  s.master=true;await refresh(p);assert.equal(await p.locator('[data-module="AnnA Business"]').isVisible(),true);
  s.changeDuringRead=true;await refresh(p);assert.equal(await p.locator('[data-module="AnnA Business"]').isVisible(),false,'troca de identidade durante consulta');
  s.tokenActor='teacher';const before=calls.length;await refresh(p);assert.equal(calls.length,before,'JWT incompatível bloqueado antes da consulta');
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
  await p.close();console.log('Hub '+width+'px: concessão, revogação, isolamento, controles próprios, troca de conta e JWT incompatível.');
 }
 for(const width of [390,1280]){
  const f=await fixture(width),p=f.page,s=f.state;
  await p.goto(base+'/app/flow-acesso.html');await p.locator('#login').waitFor();assert.equal(await p.locator('#choices').isVisible(),false);
  s.flow=true;await p.reload();await p.locator('#choices').waitFor();await p.locator('#institution').selectOption(B);
  s.flow=false;await p.locator('#enter').click();await p.locator('#login').waitFor();assert.equal(f.calls.filter(x=>x.method==='POST').length,0,'Flow revogado antes da entrada');
  s.flow=true;await p.reload();await p.locator('#choices').waitFor();await p.locator('#institution').evaluate(e=>{e.add(new Option('Fora do escopo','org-c'));e.value='org-c'});
  await p.locator('#enter').click();await p.locator('#login').waitFor();assert.equal(f.calls.filter(x=>x.method==='POST').length,0,'Flow organização forjada');
  await p.reload();await p.locator('#choices').waitFor();await p.locator('#institution').selectOption(A);s.actor='other';
  await p.locator('#enter').click();await p.locator('#login').waitFor();assert.equal(f.calls.filter(x=>x.method==='POST').length,0,'Flow troca de conta');
  s.actor='teacher';await p.reload();await p.locator('#choices').waitFor();await p.locator('#institution').selectOption(B);await p.locator('#enter').click();await p.waitForURL('https://flow.annaone.com.br/operator.html');
  assert.deepEqual(f.calls.filter(x=>x.method==='POST').map(x=>x.body),[{institutionId:B}]);
  s.nexus=false;await p.goto(base+'/app/nexus-acesso.html');await p.locator('#login').waitFor();assert.equal(await p.locator('#choices').isVisible(),false);
  s.nexus=true;s.tokenActor='other';await p.reload();await p.locator('#login').waitFor();assert.equal(f.calls.filter(x=>x.path==='/api/portal-nexus/session').length,0);
  s.tokenActor=null;s.denyNative=true;await p.reload();await p.locator('#login').waitFor();assert.equal(await p.locator('#choices').isVisible(),false);
  s.denyNative=false;await p.reload();await p.waitForURL('https://nexus.annaone.com.br/');assert.equal(f.calls.filter(x=>x.path==='/api/portal-nexus/session').length,2);
  assert.deepEqual(f.errors,[]);await p.close();console.log('Flow/Nexus '+width+'px: bloqueios, sessão própria e destinos fictícios aprovados.');
 }
}finally{await browser.close()}
