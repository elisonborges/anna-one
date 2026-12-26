import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PILOT,CONTRACTS} from '../app/master-governance.mjs';
const base='http://127.0.0.1:8080',browser=await chromium.launch({headless:true}),B='00000000-0000-4000-8000-000000000002',mid='00000000-0000-4000-8000-000000000003',allocation='00000000-0000-4000-8000-000000000004';
const orgs=[{id:PILOT,name:'AnnA One fictícia',status:'active',organization_kind:'independent'},{id:B,name:'Filial fictícia',status:'active',organization_kind:'branch'}],org=id=>orgs.find(x=>x.id===id);
const m={id:mid,code:'anna-display',name:'AnnA Display',enabled:true,commercial_enabled:false,effective_enabled:true,status:'available',parent_allowed:true};
const sdkToken='x.'+Buffer.from(JSON.stringify({sub:'fixture',exp:Date.now()/1000+3600})).toString('base64url')+'.x';
const sdk='export function createAuthClient(){return {getSession:async()=>({data:{user:{id:"fixture",name:"Master fictício",email:"fixture@example.invalid"},session:{access_token:'+JSON.stringify(sdkToken)+'}}})}}';
async function fixture(width,options={}){
 const page=await browser.newPage({viewport:{width,height:900}}),calls=[];let deny=false;
 const err=[];page.on('pageerror',e=>err.push(e.message));
 await page.route('https://**/*',async route=>{
  const u=new URL(route.request().url()),method=route.request().method(),headers={'access-control-allow-origin':base,'access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,OPTIONS','content-type':'application/json; charset=utf-8'};
  if(method==='OPTIONS')return route.fulfill({status:204,headers});
  if(u.hostname==='esm.sh')return route.fulfill({status:200,contentType:'application/javascript',headers:{...headers,'content-type':'application/javascript'},body:sdk});
  if(!u.hostname.includes('workers.dev')&&!u.hostname.includes('supabase.co'))return route.abort();
  calls.push({path:u.pathname,query:u.search,method});assert.equal(method,'GET');
  let d={items:[]},http=200;
  if(u.pathname==='/health/db')d={database:'connected'};
  else if(u.pathname==='/v1/admin/authorize')d={authenticated:true,admin_authorized:!deny};
  else if(u.pathname==='/v1/admin/institutions')d={items:orgs};
  else if(u.pathname==='/v1/master-invitation')d={invitation:null};
  else if(u.pathname.endsWith('/modules')&&u.pathname.includes('/institutions/')){const id=u.pathname.split('/')[4];d={institution:org(id),modules:[{...m,enabled:id===PILOT,effective_enabled:id===PILOT}]};if(id===PILOT&&options.delay)await new Promise(r=>setTimeout(r,350));}
  else if(u.pathname.endsWith('/commercial-sources')){const id=u.pathname.split('/')[4];if(options.fail&&id===PILOT){http=503;d={error:'unavailable'}}else d={scope:'institution',individual_access:false,limit:200,items:id===PILOT?[{allocation_id:allocation,institution_id:options.cross?B:id,module_id:mid,module_code:'anna-display',eligible:true,active:false,last_action:null,decided_at:null,scope_kind:'institution',channel_id:null,screen_id:null,manual_enabled:true,institution_enabled:true}]:[]};}
  else if(u.hostname.includes('supabase.co')&&u.searchParams.has('mode')){const id=u.searchParams.get('institution_id'),mode=u.searchParams.get('mode');if(mode==='governance_master')d={institution:org(id),native_activation:false,rows:Object.keys(CONTRACTS).map((contract_code,i)=>({contract_code,allowed:id===PILOT&&i===0,request_state:i===0&&id===PILOT?'activation':'none',revision:0}))};else if(mode==='governance_native_master')d={institution:org(id),source:'native_controls',checked_at:'2026-12-26T15:00:00Z',rows:Object.keys(CONTRACTS).map((contract_code,i)=>({contract_code,state:i===0?'linked':i===5?'unit_control':'observed',enabled:false,can_enable:false,can_change:true}))};}
  else if(u.pathname==='/v1/admin/modules')d={items:[m]};
  return route.fulfill({status:http,headers,body:JSON.stringify(d)});
 });
 await page.goto(base+'/app/admin-master-preview.html#governanca-master');await page.locator('#governance-institution').waitFor({timeout:15000});return {page,calls,err,deny:()=>deny=true};
}
const go=async(f,id)=>{await f.page.locator('#governance-institution').selectOption(id);await f.page.getByRole('button',{name:'Consultar governança',exact:true}).click()};
try{
 for(const width of [390,768,1024,1363,1600]){
  const f=await fixture(width);const p=f.page;assert.ok(!f.calls.some(x=>x.path.endsWith('/commercial-sources')));
  await go(f,PILOT);await p.getByText(/Consultas centrais confirmadas/).waitFor();
  assert.ok(await p.getByText('Elegível · decisão Master pendente',{exact:true}).isVisible());assert.ok(await p.getByText('Acompanhamento liberado',{exact:true}).isVisible());
  assert.ok(!f.calls.some(x=>x.query.includes('governance_native_master')));
  await p.getByRole('button',{name:'Consultar estado real das integrações',exact:true}).click();await p.getByText('Estado real consultado. Nenhum comando enviado.',{exact:true}).waitFor();
  assert.ok(await p.getByText('Correspondência registrada',{exact:true}).isVisible());assert.ok(await p.getByText('Controle por unidade no Service Desk',{exact:true}).isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(f.err,[]);await p.close();console.log('Master governança '+width+'px: origens, Connect e consulta nativa sem escrita.');
 }
 const race=await fixture(1024,{delay:true});await go(race,PILOT);await race.page.locator('#governance-institution').selectOption(B);await race.page.getByRole('button',{name:'Consultar governança',exact:true}).click();await race.page.getByText(/Filial fictícia · Consultas centrais confirmadas/).waitFor();await race.page.waitForTimeout(450);assert.equal(await race.page.getByText(allocation,{exact:false}).count(),0);assert.ok(await race.page.getByText(/Fora do piloto comercial/).isVisible());await race.page.close();
 for(const options of [{fail:true},{cross:true}]){const f=await fixture(390,options);await go(f,PILOT);await f.page.getByText(/Consulta parcial/).waitFor();assert.ok(await f.page.getByText(/Consulta comercial indisponível/).isVisible());assert.equal(await f.page.getByText(allocation,{exact:false}).count(),0);await f.page.close();}
 const denied=await fixture(768);denied.deny();await go(denied,PILOT);await denied.page.getByText(/Acesso Master não confirmado/).waitFor();assert.ok(!denied.calls.some(x=>x.path.endsWith('/commercial-sources')));await denied.page.close();
 const html=readFileSync('app/admin-master-preview.html','utf8');assert.ok(html.includes('Confira e confirme separadamente a sincronização Nexus'));assert.ok(!html.includes("if(nexusSelected?.master_institution_id===id){await nexusRequest"));assert.ok(html.includes('Vínculo ou permissão mudou. Reconsulte antes de confirmar.'));
 console.log('Escopo cruzado, troca de instituição, falha parcial, revogação de Master e sincronização Nexus explícita: aprovados.');
}finally{await browser.close()}
