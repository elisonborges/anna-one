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
 for(const variant of ['nonmaster','api-denied','permission-revoked']){
 const page=await browser.newPage({viewport:{width:390,height:900}});let master=variant!=='nonmaster',revoked=false,calls=0,errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install();
 await page.route('https://esm.sh/**',route=>route.fulfill({contentType:'text/javascript',body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"fixture"},session:{access_token:"a.b.c"}}})})',headers:{'access-control-allow-origin':'*'}}));
 await page.route('https://anna-one-auditoria.elisonborg.workers.dev/**',route=>route.fulfill({json:{admin_authorized:master&&!revoked},headers:{'access-control-allow-origin':'*'}}));
 await page.route('https://tnvghprwltbziivlxeod.supabase.co/**',route=>{const url=new URL(route.request().url());const mode=url.searchParams.get('mode');calls++;return route.fulfill({status:revoked?403:200,json:revoked?{error:'forbidden'}:mode==='diagnostic'?{checks:{authorization:{status:'ok'}},overall:'ready'}:mode==='health'?{services:[]}:mode==='occurrence_summary'?{counts:{open:0,in_progress:0,resolved:0,reopened:0},total:0,latest:[]}:{},headers:{'access-control-allow-origin':'*'}})});
 await page.goto(base+'/connect/admin.html');
 if(!master){await page.getByText('Acesso restrito',{exact:true}).waitFor();assert.equal(calls,0)}
 else{
  await page.getByRole('tab',{name:'Integrações'}).waitFor();
  await page.getByText('4 de 4',{exact:true}).count();await page.locator('#overview-health-status').getByText('Resumo consultado',{exact:false}).waitFor();
  revoked=true;
  if(variant==='api-denied'){await page.getByRole('button',{name:'Atualizar resumo'}).click();await page.getByText('Sessão ou autorização encerrada',{exact:true}).waitFor()}
  else{await page.clock.fastForward(61000);await page.getByText('Autorização não confirmada',{exact:true}).waitFor()}
  assert.equal(await page.locator('#private').getAttribute('aria-hidden'),'true');assert.equal(await page.locator('#private').locator('*').count(),0);assert.equal(await page.getByRole('button',{name:'Tentar novamente'}).isVisible(),true);
 }
 assert.deepEqual(errors,[]);await page.close();
 }
 console.log('3 security browser scenarios passed: non-Master, API revocation, periodic revocation.');
}finally{await browser?.close();server.close()}