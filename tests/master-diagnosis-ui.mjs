import {chromium} from 'playwright';import assert from 'node:assert/strict';import {CONTRACTS} from '../app/master-governance.mjs';
const base='http://127.0.0.1:8080',browser=await chromium.launch(),A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002',M='00000000-0000-4000-8000-000000000003';
const orgs=[{id:A,name:'AnnA One fictícia',status:'active',organization_kind:'independent'},{id:B,name:'Filial fictícia',status:'active',organization_kind:'branch'}],org=id=>orgs.find(x=>x.id===id);
const m={id:M,code:'agenda',name:'Agenda',status:'available',enabled:true,commercial_enabled:false,effective_enabled:true,parent_allowed:true};
const token='x.'+Buffer.from(JSON.stringify({sub:'fixture',exp:Date.now()/1000+3600})).toString('base64url')+'.x';
const sdk='export function createAuthClient(){return {getSession:async()=>({data:{user:{id:"fixture",name:"Master fictício",email:"fixture@example.invalid"},session:{access_token:'+JSON.stringify(token)+'}}})}}';
const pending={id:'r1',email:'nao-exibir@example.invalid',invitation_status:'issued',expires_at:'2020-01-01T00:00:00Z'};
async function fixture(width,opt={}){
 const page=await browser.newPage({viewport:{width,height:900}});const calls=[],errors=[];let deny=false,switchAfter=false;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://**/*',async route=>{
  const u=new URL(route.request().url()),method=route.request().method(),headers={'access-control-allow-origin':base,'access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,OPTIONS','content-type':'application/json; charset=utf-8'};
  if(method==='OPTIONS')return route.fulfill({status:204,headers});
  if(u.hostname==='esm.sh')return route.fulfill({status:200,contentType:'application/javascript',headers:{...headers,'content-type':'application/javascript'},body:sdk});
  if(!u.hostname.includes('workers.dev')&&!u.hostname.includes('supabase.co'))return route.abort();
  calls.push({method,path:u.pathname,query:u.search});assert.equal(method,'GET');
  let d={items:[]},status=200;
  if(u.pathname==='/health/db')d={database:'connected'};
  else if(u.pathname==='/v1/admin/authorize')d={authenticated:true,admin_authorized:!deny&&!switchAfter};
  else if(u.pathname==='/v1/admin/institutions')d={items:orgs};
  else if(u.pathname==='/v1/master-invitation')d={invitation:null};
  else if(u.pathname==='/v1/admin/modules')d={items:[m]};
  else if(u.pathname==='/v1/admin/institution-admin-invitations')d={items:[{id:'inv-a',institution_id:A,status:'pending',email:'ocultar@example.invalid'},{id:'inv-b',institution_id:B,status:'accepted',email:'outra@example.invalid'}]};
  else if(u.pathname.endsWith('/modules')&&u.pathname.includes('/institutions/')){const id=u.pathname.split('/')[4];d={institution:org(opt.cross&&id===A?B:id),modules:[{...m,enabled:id===A,effective_enabled:opt.conflict&&id===A?false:id===A}]};if(id===A&&opt.delay)await new Promise(r=>setTimeout(r,400));}
  else if(u.pathname==='/v1/admin/organization-users'){const id=u.searchParams.get('institution_id');d={institution:org(opt.crossPeople&&id===A?B:id),people:[{id:'u1',active:true,email:'nao-exibir@example.invalid'}],pending:id===A?[pending]:[]};}
  else if(u.pathname.endsWith('/commercial-sources')){if(opt.fail){status=503;d={error:'unavailable'}}else d={scope:'institution',individual_access:false,limit:200,items:[]};}
  else if(u.hostname.includes('supabase.co')&&u.searchParams.has('mode')){const id=u.searchParams.get('institution_id'),mode=u.searchParams.get('mode');if(mode==='governance_master'){d={institution:org(id),native_activation:false,rows:Object.keys(CONTRACTS).map((contract_code,i)=>({contract_code,allowed:id===A&&i===0,request_state:i===0&&id===A?'activation':'none',revision:0}))};if(opt.denyAfter)switchAfter=true;}else{d={institution:org(id),source:'native_controls',checked_at:'2026-12-26T15:00:00Z',rows:Object.keys(CONTRACTS).map((contract_code,i)=>({contract_code,state:i===0?'unavailable':'observed',enabled:false,can_change:false,can_enable:false}))};}}
  else if(u.pathname==='/v1/admin/user-modules'){const id=u.searchParams.get('institution_id'),email=u.searchParams.get('email');if(!email)d={items:[]};else d={institution_id:id,institution_status:'active',user:{id:'u1',email,active:false,role:'teacher'},modules:[{id:M,code:'agenda',user_enabled:true,effective:true,institution_enabled:true}]};}
  return route.fulfill({status,headers,body:JSON.stringify(d)});
 });
 await page.goto(base+'/app/admin-master-preview.html#diagnostico-master');await page.locator('#diagnosis-institution').waitFor({timeout:15000});
 return {page,calls,errors,deny:()=>deny=true};
}
const select=async(f,id)=>{await f.page.locator('#diagnosis-institution').selectOption(id);await f.page.getByRole('button',{name:'Consultar diagnóstico',exact:true}).click()};
try{
 for(const width of [390,768,1024,1363,1600]){
  const f=await fixture(width,{conflict:true});const p=f.page;assert.ok(!f.calls.some(x=>x.path.endsWith('/commercial-sources')));
  await select(f,A);await p.getByText(/6\/6 consultas centrais confirmadas/).waitFor();
  const host=p.locator('#diagnosis-workspace');
  assert.ok(await host.getByText('Convites profissionais vencidos',{exact:true}).isVisible());assert.ok(await host.getByText('Convites administrativos',{exact:true}).isVisible());
  assert.ok(await host.getByText(/Informações de concessão/).isVisible());
  assert.equal(await host.getByText(/nao-exibir@example.invalid|ocultar@example.invalid/).count(),0);
  assert.ok(!f.calls.some(x=>x.query.includes('governance_native_master')));
  await p.getByRole('button',{name:'Consultar fontes reais'}).click();await p.getByText(/Estado real consultado em/).waitFor();assert.ok(await host.getByText(/Fonte indisponível/).isVisible());
  await p.getByRole('textbox',{name:'Login para conferência individual'}).fill('aluno@example.invalid');
  await p.getByRole('button',{name:'Conferir login'}).click();await p.getByText(/Condições individuais conferidas/).waitFor();
  assert.ok(await host.getByText(/Não comprova acesso indevido realizado/).isVisible());
  await p.locator('#diagnosis-filter').selectOption('review');assert.equal(await host.getByText('Convites profissionais vencidos',{exact:true}).count(),0);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.deepEqual(f.errors,[]);await p.close();console.log('Diagnóstico '+width+'px: evidências, filtro, convite, login e fontes.');
 }
 const cross=await fixture(390,{cross:true,crossPeople:true,fail:true});await select(cross,A);
 await cross.page.getByText(/3\/6 consultas centrais confirmadas/).waitFor();assert.ok(await cross.page.getByText('Matriz de acesso',{exact:true}).isVisible());assert.equal(await cross.page.getByText('Convites profissionais vencidos',{exact:true}).count(),0);await cross.page.close();
 const race=await fixture(1024,{delay:true});await select(race,A);await select(race,B);await race.page.getByText(/Filial fictícia · .*6\/6 consultas centrais confirmadas/).waitFor();await race.page.waitForTimeout(450);assert.equal(await race.page.getByText('Convites profissionais vencidos',{exact:true}).count(),0);await race.page.close();
 const refused=await fixture(768);refused.deny();await select(refused,A);await refused.page.getByText(/Autorização Master não confirmada/).waitFor();assert.ok(!refused.calls.some(x=>x.path.endsWith('/commercial-sources')));await refused.page.close();
 const revoked=await fixture(768,{denyAfter:true});await select(revoked,A);await revoked.page.getByText(/Autorização Master não confirmada/).waitFor();assert.equal(await revoked.page.locator('#diagnosis-workspace table').count(),0);await revoked.page.close();
 const logout=await fixture(768);await select(logout,A);await logout.page.getByText(/6\/6 consultas centrais confirmadas/).waitFor();await logout.page.evaluate(()=>{const channel=new BroadcastChannel('anna-portal-session-v1');channel.postMessage('signed-out');setTimeout(()=>channel.close(),50)});await logout.page.locator('#diagnostico-master').waitFor({state:'hidden'});assert.equal(await logout.page.locator('#diagnosis-workspace table').count(),0);await logout.page.close();
 console.log('Retorno cruzado, falha parcial, corrida, revogação antes/depois da consulta e logout: aprovados. Nenhuma escrita.');
}finally{await browser.close()}
