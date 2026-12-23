import {chromium} from 'playwright';import {fileURLToPath} from 'node:url';import {readFileSync,existsSync} from 'node:fs';import {resolve,extname} from 'node:path';import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const site='https://annaone.com.br',root='11111111-1111-4111-8111-111111111111',branch='22222222-2222-4222-8222-222222222222',repo=fileURLToPath(new URL('../../',import.meta.url)).replace(/\/$/,'');
async function scenario(master,width){
 const page=await browser.newPage({viewport:{width,height:800}});const errors=[],calls=[];page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(()=>{sessionStorage.setItem('anna_sd_session',JSON.stringify({token:'abc.def.ghijklmnopqrstuvwxyz',portalToken:'abc.def.ghi',email:'test@example.invalid',expiresAt:Date.now()+900000}));});
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url()),p=url.pathname;
  if(url.hostname==='anna-service-desk-api.elisonborg.workers.dev'){
   const headers={'access-control-allow-origin':site,'access-control-allow-headers':'authorization,x-portal-authorization,content-type,x-unit-id,x-tenant-id','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'};
   if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
   const scope=route.request().headers()['x-unit-id']||'';calls.push([p,scope]);
   const scopes=[{unit_id:root,tenant_id:root,name:'Matriz fictícia',tenant_name:'Matriz fictícia',role:master?'master':'manager'},{unit_id:branch,tenant_id:root,name:'Filial fictícia',tenant_name:'Matriz fictícia',role:master?'master':'requester'}];
   let data={companies:[],administrators:[],events:[],units:[],tickets:[],members:[]};
   const ticket=(id,unit)=>({id,public_protocol:id,title:'Chamado '+id,description:'Descrição fictícia',category_label:'Suporte',priority:'normal',status:'open',created_at:'2026-12-22T22:00:00Z',unit_name:unit,tenant_name:'Matriz fictícia'});
   if(p.endsWith('/auth/profile'))data={master,scopes,profile:scope==='all'&&master?'master':scopes.find(x=>x.unit_id===scope)?.role||'selection_required'};
   else if(p.endsWith('/tickets')||p.endsWith('/technical/queue'))data={tickets:scope==='all'?[ticket('A','Matriz fictícia'),ticket('B','Filial fictícia')]:scope===root?[ticket('A','Matriz fictícia')]:scope===branch?[ticket('B','Filial fictícia')]:[]};
   else if(p.endsWith('/units'))data={units:scopes.filter(x=>x.unit_id===scope).map(x=>({id:x.unit_id,name:x.name,tenant_code:x.tenant_name}))};
   else if(p.endsWith('/admin/branding'))data={tenants:[]};
   else if(p.endsWith('/master/portal-organizations'))data={organizations:[]};
   else if(p.endsWith('/history'))data={history:[]};
   return route.fulfill({status:200,headers,body:JSON.stringify(data)});
  }
  if(url.origin===site){let path=resolve(repo,'.'+(p.endsWith('/')?p+'index.html':p));if(!path.startsWith(repo+'/')||!existsSync(path))return route.fulfill({status:404,body:''});return route.fulfill({status:200,contentType:({'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml'}[extname(path)]||'text/plain'),body:readFileSync(path)});}
  return route.fulfill({status:404,body:''});
 });
 await page.goto(site+'/service-desk/');await page.waitForFunction(()=>document.documentElement.dataset.sdAuthorized==='true');
 assert.equal(await page.getByText('Ambiente demonstrativo.',{exact:true}).count(),0);assert.equal(await page.getByText('Visualizar como',{exact:true}).count(),0);
 if(master){await page.locator('#real-tickets-body').getByText('Chamado A').waitFor();assert.equal(await page.locator('#sd-scope').inputValue(),'all');assert.equal(await page.locator('#real-tickets-body tr').count(),2);assert.equal(await page.locator('#new-top').isVisible(),false);await page.getByRole('button',{name:'Painel Técnico'}).click();await page.getByRole('button',{name:/A · Chamado A/}).click();await page.getByRole('heading',{name:'Histórico'}).waitFor();assert.equal(await page.getByRole('button',{name:'Salvar situação'}).count(),0);}
 else {assert.equal(await page.locator('#sd-scope').inputValue(),'');assert.equal(calls.filter(c=>c[0].endsWith('/tickets')).length,0);assert.equal(await page.locator('[data-view="reais"]').isVisible(),false);}
 await page.locator('#sd-scope').selectOption(root);await page.locator('#real-tickets-body').getByText('Chamado A').waitFor();assert.equal(await page.locator('#real-tickets-body tr').count(),1);assert.equal(await page.locator('#real-unit').inputValue(),root);assert.equal(await page.locator('#new-top').isVisible(),true);
 await page.locator('#sd-scope').selectOption(branch);await page.locator('#real-tickets-body').getByText('Chamado B').waitFor();assert.equal(await page.locator('#real-tickets-body tr').count(),1);assert.equal(await page.locator('#real-unit').inputValue(),branch);if(!master)assert.equal(await page.locator('#technical-nav').isVisible(),false);
 assert.equal(await page.locator('#real-tickets-body').getByText('Chamado A').count(),0);assert.ok(calls.some(c=>c[0].endsWith('/tickets')&&c[1]===branch));assert.deepEqual(errors,[]);console.log(`${master?'Master':'Usuário multi-organização'} ${width}px: seleção, consulta, perfil por unidade, isolamento visual, sem simulação: OK`);await page.close();
}
try{await scenario(false,390);await scenario(true,1280);}finally{await browser.close()}
