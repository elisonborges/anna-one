import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,extname} from 'node:path';
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const site='https://annaone.com.br',base=site+'/service-desk/',code='AO-26-000002',unit='11111111-1111-4111-8111-111111111111',repo=fileURLToPath(new URL('../../',import.meta.url)).replace(/\/$/,'');
const ticket={protocol:code,unit_id:unit,title:'Chamado fictício',description:'Descrição do solicitante',status:'pending',category:'Outros',created_at:'2026-12-22T22:00:00Z',unit_name:'AnnA One',tenant_name:'AnnA One',events:[{kind:'pending',public_message:'Atualização autorizada',created_at:'2026-12-22T22:01:00Z'}],replies:[]};
const session={token:'fixture-local-token-long.header.signature',portalToken:'fixture.portal.jwt',email:'fixture@example.invalid',expiresAt:Date.now()+900000};
const headers={'access-control-allow-origin':site,'access-control-allow-headers':'authorization,x-portal-authorization,content-type,x-unit-id','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
async function pageFor(mode,width){
 const page=await browser.newPage({viewport:{width,height:800}});const calls=[];let errors=[];page.on('pageerror',e=>errors.push(e.message));
 if(mode==='signed'||mode==='denied'||mode==='invalid')await page.addInitScript(s=>sessionStorage.setItem('anna_sd_session',JSON.stringify(s)),session);
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());const p=url.pathname;
  if(url.hostname==='esm.sh')return route.fulfill({status:200,headers:{'access-control-allow-origin':'*','content-type':'application/javascript'},body:`export function createAuthClient(){return {getSession:async()=>sessionStorage.getItem('fixtureCentralSession')?{data:{user:{email:'fixture@example.invalid'},session:{access_token:'fixture.portal.jwt'}}}:{data:null},signIn:{email:async()=>{sessionStorage.setItem('fixtureCentralSession','1');return {data:{user:{email:'fixture@example.invalid'}}};}}};}`});
  if(url.hostname==='anna-service-desk-api.elisonborg.workers.dev'){
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});calls.push([p,url.search,route.request().method()]);
   if(p==='/api/v1/auth/portal')return route.fulfill({status:200,headers,body:JSON.stringify({access_token:'fixture-local-token-long.header.signature',expires_in:900})});
   if(p==='/api/v1/ticket-view'){assert.equal(route.request().headers().authorization,'Bearer fixture-local-token-long.header.signature');assert.equal(url.searchParams.get('protocol'),code);return route.fulfill({status:mode==='denied'?404:200,headers,body:JSON.stringify(mode==='denied'?{error:'ticket_unavailable'}:ticket)});}
   if(p==='/api/v1/auth/profile')return route.fulfill({status:200,headers,body:JSON.stringify({master:false,profile:route.request().headers()['x-unit-id']===unit?'requester':'selection_required',scopes:[{unit_id:unit,name:'AnnA One',tenant_name:'AnnA One',role:'requester'}]})});
   if(p==='/api/v1/tickets')return route.fulfill({status:200,headers,body:JSON.stringify({tickets:[{...ticket,id:unit,client_protocol:code,public_protocol:'INTERNAL-TEST',category_label:'Outros',priority:'normal'}],total:1,page:1})});
   if(p.endsWith('/lifecycle'))return route.fulfill({status:200,headers,body:JSON.stringify({events:ticket.events,replies:[],can_reply:true})});
   if(p.endsWith('/units'))return route.fulfill({status:200,headers,body:JSON.stringify({units:[{id:unit,name:'AnnA One',tenant_code:'AnnA One'}]})});
   if(p.endsWith('/catalog'))return route.fulfill({status:200,headers,body:JSON.stringify({items:[],can_manage:false})});
   if(p.endsWith('/notifications'))return route.fulfill({status:200,headers,body:JSON.stringify({items:[],unread:0})});
   return route.fulfill({status:403,headers,body:'{}'});
  }
  if(url.origin===site){const path=resolve(repo,'.'+(p.endsWith('/')?p+'index.html':p));if(!path.startsWith(repo+'/')||!existsSync(path))return route.fulfill({status:404,body:''});return route.fulfill({status:200,contentType:({'.html':'text/html','.css':'text/css','.js':'application/javascript','.mjs':'application/javascript','.svg':'image/svg+xml'}[extname(path)]||'text/plain'),body:readFileSync(path)});}
  return route.fulfill({status:404,body:''});
 });
 return {page,calls,errors};
}
try{
 for(const [mode,width] of [['signed',390],['logged-out',1280],['denied',390],['invalid',390]]){
  const {page,calls,errors}=await pageFor(mode,width);
  await page.goto(base+'chamado.html?protocolo='+encodeURIComponent(mode==='invalid'?'https://outside.invalid':code));
  if(mode==='logged-out'){
   await page.waitForURL('**/app/login-neon.html?next=service-desk&protocolo='+code);
   await page.getByText('Informe seu e-mail e senha.',{exact:true}).waitFor();
   await page.getByLabel('E-mail',{exact:true}).fill('fixture@example.invalid');
   await page.getByLabel('Senha',{exact:true}).fill('synthetic-test-password');
   await page.getByRole('button',{name:'Entrar',exact:true}).click();
  }
  if(mode==='signed'||mode==='logged-out'){
   await page.getByRole('heading',{name:'Chamado '+code,exact:true}).waitFor();await page.getByText('Atualização autorizada',{exact:true}).waitFor();
   assert.equal(await page.getByText('Descrição do solicitante',{exact:true}).count(),1);assert.equal(await page.getByText('INTERNAL-TEST',{exact:true}).count(),0);
   assert.equal(await page.getByRole('button').count(),0);assert.equal(await page.getByRole('link',{name:'Abrir chamado no Service Desk',exact:true}).isVisible(),true);
   assert.equal(calls.filter(x=>x[0]==='/api/v1/ticket-view').length,1);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   if(mode==='signed'){
    await page.getByRole('link',{name:'Abrir chamado no Service Desk',exact:true}).click();
    await page.getByRole('heading',{name:'Detalhes do chamado',exact:true}).waitFor();
    assert.equal(await page.getByText('Código interno (técnico)',{exact:true}).count(),0);
   }
  }else{
   await page.getByText(mode==='denied'?'Chamado não localizado ou indisponível para esta conta. Confira o protocolo ou entre pelo Portal com a conta autorizada.':'Protocolo inválido. Abra o Service Desk para localizar o chamado.',{exact:true}).waitFor();
   assert.equal(await page.getByText('Atualização autorizada',{exact:true}).count(),0);
   if(mode==='invalid')assert.equal(calls.length,0);
  }
  assert.deepEqual(errors,[]);console.log('Link direto '+mode+' '+width+'px: OK');await page.close();
 }
}finally{await browser.close();}
