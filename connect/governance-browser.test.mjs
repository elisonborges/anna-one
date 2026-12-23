import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import chrome from '@sparticuz/chromium';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname,join} from 'node:path';
const server=createServer(async(req,res)=>{try{const p=new URL(req.url,'http://localhost').pathname;const content=await readFile(join(process.cwd(),p));res.setHeader('Content-Type',({'.html':'text/html','.mjs':'text/javascript','.json':'application/json','.svg':'image/svg+xml'})[extname(p)]||'text/plain');res.end(content)}catch{res.writeHead(404);res.end('not found')}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try{
 browser=await chromium.launch({executablePath:await chrome.executablePath(),args:chrome.args,headless:true});
 const base='http://127.0.0.1:'+server.address().port;

const orgA='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',orgB='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',c='agenda-display';
for(const profile of ['master','admin','blocked']){
 for(const width of [1440,390,320]){
 const page=await browser.newPage({viewport:{width,height:900}});let allowed=profile==='admin',revision=allowed?1:0,requestState='none',history=[],posts=0,errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.route('https://esm.sh/**',route=>route.fulfill({contentType:'text/javascript',body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"fixture"},session:{access_token:"a.b.c"}}})})',headers:{'access-control-allow-origin':'*'}}));
 await page.route('https://tnvghprwltbziivlxeod.supabase.co/**',route=>{
  const u=new URL(route.request().url()),mode=u.searchParams.get('mode'),org=u.searchParams.get('institution_id'),method=route.request().method();
  const response=(json,status=200)=>route.fulfill({json,status,headers:{'access-control-allow-origin':'*'}});
  if(mode==='governance_master'&&profile!=='master')return response({error:'forbidden'},403);
  if(mode==='governance_master'&&!org&&method==='GET')return response({institutions:[{id:orgA,name:'A'},{id:orgB,name:'B'}]});
  if(mode==='governance_context')return response({authorized:allowed,institutions:allowed?[{id:orgA,name:'A'}]:[]});
  if(method==='POST'){posts++;const x=route.request().postDataJSON();assert.equal(x.institution_id,orgA);assert.equal(x.contract,c);assert.equal(x.expected_revision,revision);if(x.action==='grant')allowed=true;if(x.action==='revoke')allowed=false;if(x.action==='request_activation')requestState='activation';if(x.action==='withdraw')requestState='none';revision++;history.unshift({contract_code:c,action:x.action,actor_role:profile==='master'?'master':'institution_admin',revision,changed_at:'2026-12-23T19:00:00Z'});return response({ok:true,result:{revision}})}
  if(mode==='governance_institution'&&!allowed)return response({error:'grant_required'},403);
  return response({rows:[{contract_code:c,allowed,revision,request_state:requestState}],history,native_activation:false})
 });
 await page.goto(base+'/connect/governance.html');
 if(profile==='blocked'){await page.getByText('Acesso não liberado',{exact:false}).waitFor();assert.equal(await page.locator('#workspace').isVisible(),false);assert.equal(posts,0)}
 else if(profile==='master'){await page.getByText('Master autorizado',{exact:true}).waitFor();await page.locator('#institution').selectOption(orgA);await page.getByRole('button',{name:'Liberar acompanhamento'}).click();await page.getByRole('button',{name:'Revogar acompanhamento'}).waitFor();assert.equal(posts,1);await page.getByRole('button',{name:'Revogar acompanhamento'}).click();await page.getByRole('button',{name:'Liberar acompanhamento'}).waitFor();assert.equal(posts,2);assert.ok(await page.getByText('Acompanhamento revogado',{exact:false}).count())}
 else{await page.getByRole('button',{name:'Solicitar ativação'}).click();await page.getByText('Solicitação de ativação',{exact:true}).waitFor();assert.equal(posts,1);assert.equal(await page.getByRole('button',{name:'Liberar acompanhamento'}).count(),0);await page.getByRole('button',{name:'Retirar solicitação'}).click();await page.getByRole('button',{name:'Solicitar ativação'}).waitFor();assert.equal(posts,2);allowed=false;await page.getByRole('button',{name:'Atualizar'}).click();await page.getByText('Seu acesso à governança não está mais liberado.',{exact:true}).waitFor();assert.equal(await page.locator('#workspace').isVisible(),false)}
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);await page.close()
 }
}
console.log('9 browser scenarios passed (Master, admin, blocked; three widths).');
}finally{await browser?.close();server.close()}
