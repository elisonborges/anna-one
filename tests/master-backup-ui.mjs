import {chromium} from 'playwright';import assert from 'node:assert/strict';
const base='http://127.0.0.1:8080',browser=await chromium.launch(),jwt='x.'+Buffer.from(JSON.stringify({sub:'fixture',exp:Date.now()/1000+3600})).toString('base64url')+'.x';
const sdk='export function createAuthClient(){return {getSession:async()=>({data:{user:{id:"fixture",name:"Master fictício",email:"fixture@example.invalid"},session:{access_token:'+JSON.stringify(jwt)+'}}})}}';
async function test(width){
 const page=await browser.newPage({viewport:{width,height:900}});const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://**/*',async route=>{
  const u=new URL(route.request().url()),method=route.request().method(),headers={'access-control-allow-origin':base,'access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,OPTIONS','content-type':'application/json'};
  if(method==='OPTIONS')return route.fulfill({status:204,headers});
  if(u.hostname==='esm.sh')return route.fulfill({status:200,contentType:'application/javascript',headers:{...headers,'content-type':'application/javascript'},body:sdk});
  if(!u.hostname.includes('workers.dev')&&!u.hostname.includes('supabase.co'))return route.abort();
  assert.equal(method,'GET');
  const d=u.pathname==='/health/db'?{database:'connected'}:u.pathname==='/v1/admin/authorize'?{authenticated:true,admin_authorized:true}:u.pathname==='/v1/master-invitation'?{invitation:null}:{items:[]};
  return route.fulfill({status:200,headers,body:JSON.stringify(d)});
 });
 await page.goto(base+'/app/admin-master-preview.html#continuidade-master');
 const host=page.locator('#continuidade-master');await host.waitFor({timeout:15000});
 assert.ok(await host.getByText('4. Substituição de chave',{exact:true}).isVisible());
 assert.equal(await host.locator('input,textarea,form').count(),0);
 assert.ok(await host.getByRole('link',{name:'Abrir guia de backup e recuperação'}).isVisible());
 assert.ok(await host.getByRole('link',{name:'Abrir utilitário local'}).isVisible());
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.evaluate(()=>{const channel=new BroadcastChannel('anna-portal-session-v1');channel.postMessage('signed-out');setTimeout(()=>channel.close(),50)});
 await host.waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);
 await page.close();console.log('Backup UI '+width+'px: painel compactado, sem campos de segredo, bloqueado após encerramento.');
}
try{for(const width of [390,768,1024,1363,1600])await test(width)}finally{await browser.close()}
