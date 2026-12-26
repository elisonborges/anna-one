import {chromium} from 'playwright';import assert from 'node:assert/strict';
const base='http://127.0.0.1:8080',browser=await chromium.launch(),jwt='x.'+Buffer.from(JSON.stringify({sub:'fixture',exp:Date.now()/1000+3600})).toString('base64url')+'.x';
const sdk='export function createAuthClient(){return {getSession:async()=>({data:{user:{id:"fixture",name:"Master fictício",email:"fixture@example.invalid"},session:{access_token:'+JSON.stringify(jwt)+'}}})}}';
async function fixture(width,authorized){
 const page=await browser.newPage({viewport:{width,height:900}}),calls=[],errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://**/*',async route=>{
  const u=new URL(route.request().url()),method=route.request().method(),headers={'access-control-allow-origin':base,'access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,OPTIONS','content-type':'application/json'};
  if(method==='OPTIONS')return route.fulfill({status:204,headers});
  if(u.hostname==='esm.sh')return route.fulfill({status:200,contentType:'application/javascript',headers:{...headers,'content-type':'application/javascript'},body:sdk});
  if(!u.hostname.includes('workers.dev')&&!u.hostname.includes('supabase.co'))return route.abort();
  calls.push({method,path:u.pathname});assert.equal(method,'GET');
  let d=u.pathname==='/health/db'?{database:'connected'}:u.pathname==='/v1/admin/authorize'?{authenticated:true,admin_authorized:authorized}:u.pathname==='/v1/master-invitation'?{invitation:null}:{items:[]};
  return route.fulfill({status:200,headers,body:JSON.stringify(d)});
 });
 await page.goto(base+'/app/admin-master-preview.html#homologacao-master');
 return {page,calls,errors};
}
try{
 for(const width of [390,768,1024,1363,1600]){
  const {page:p,calls,errors}=await fixture(width,true),host=p.locator('#homologacao-master');
  await host.waitFor({timeout:15000});assert.ok(await host.getByText('4. Evidências e aceite',{exact:true}).isVisible());
  assert.equal(await host.locator('input,textarea,form,button').count(),0,'roteiro não grava nem registra aceite');
  assert.ok(await host.getByRole('link',{name:'Roteiro e matriz de aceite'}).isVisible());
  assert.ok(await host.getByRole('link',{name:'Conferir testes técnicos'}).isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await host.getByRole('link',{name:'Central de diagnóstico'}).click();await p.locator('#diagnostico-master').waitFor();assert.equal(await host.isVisible(),false);
  await p.goBack();await host.waitFor();
  await p.evaluate(()=>{const b=new BroadcastChannel('anna-portal-session-v1');b.postMessage('signed-out');setTimeout(()=>b.close(),50)});
  await host.waitFor({state:'hidden'});assert.deepEqual(errors,[]);assert.ok(calls.every(x=>x.method==='GET'));
  await p.close();console.log('Homologação '+width+'px: navegação, roteiro sem escrita e logout OK.');
 }
 const f=await fixture(1024,false);await f.page.waitForFunction(()=>document.querySelector('#master-identity').textContent.includes('não')||document.querySelector('#status').textContent.includes('não'));
 assert.equal(await f.page.locator('#homologacao-master').isVisible(),false);await f.page.close();console.log('Perfil sem Master: roteiro fora de acesso.');
}finally{await browser.close()}
