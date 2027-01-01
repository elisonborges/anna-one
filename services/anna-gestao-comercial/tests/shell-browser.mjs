import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url));
const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
try{for(const width of [390,1366]){
 const dir=await mkdtemp(join(tmpdir(),'anna-gc-shell-')),child=spawn(process.env.PYTHON||'python',['server.py','--data',join(dir,'pilot.sqlite'),'--port','0','--no-browser'],{cwd:root,stdio:['ignore','pipe','pipe']});let ctx;
 try{
 const url=await new Promise((resolve,reject)=>{let buf='';const t=setTimeout(()=>reject(Error('startup timeout')),15000);child.stdout.on('data',d=>{buf+=d;const m=buf.match(/http:\/\/127\.0\.0\.1:\d+\/#acesso=[A-Za-z0-9_-]+/);if(m){clearTimeout(t);resolve(m[0])}});child.once('exit',c=>{clearTimeout(t);reject(Error('server stopped '+c))});child.stderr.on('data',d=>console.error(String(d)))});
 ctx=await browser.newContext({viewport:{width,height:800}});const p=await ctx.newPage();p.on('dialog',d=>d.accept());await p.goto(url);await p.getByText('Piloto local pronto.',{exact:true}).waitFor();assert(await p.locator('#preview-portal-return').isHidden());assert.equal(await p.locator('#footer-year').textContent(),String(new Date().getFullYear()));await p.waitForFunction(()=>navigator.serviceWorker.controller!==null);await p.waitForFunction(()=>document.querySelector('#catalog-snapshot-status').textContent.includes('produtos · Cópia'));
 const staticPaths=await p.evaluate(async()=>{const k=(await caches.keys()).find(k=>k.startsWith('anna-commerce-local-shell-'));return (await (await caches.open(k)).keys()).map(x=>new URL(x.url).pathname)});assert(staticPaths.includes('/app.js')&&staticPaths.includes('/continuity.mjs'));assert(!staticPaths.some(x=>x.startsWith('/api/')));
 await p.locator('#nav-cash').click();await p.locator('#opening').fill('0');await p.locator('#open').click();await p.getByText('Caixa aberto.',{exact:true}).waitFor();await p.locator('#nav-sale').click();await p.locator('#search').fill('7890003');await p.locator('#search').press('Enter');await p.locator('#cart').getByText('Água 500 ml',{exact:true}).waitFor();
 await ctx.setOffline(true);await p.locator('#contingency-panel summary').click();await p.locator('#connection-check').click();await p.waitForFunction(()=>document.querySelector('#contingency-status').textContent.includes('indisponível'));assert.equal(await p.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('anna.gc.contingency.draft.v1.')).length),1);
 await p.reload({waitUntil:'domcontentloaded'});await p.getByText(/Acesso offline da mesma sessão/).waitFor();assert(await p.locator('#start-payment').isDisabled());assert(await p.locator('#nav-brand').isHidden());await p.locator('#search').fill('7890001');await p.locator('#search').press('Enter');await p.locator('#cart').getByText('Arroz 1 kg',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('anna.gc.contingency.draft.v1.')).length),2);assert(await p.locator('#start-payment').isDisabled());
 const locked=await ctx.newPage();await locked.goto(url.split('#')[0],{waitUntil:'domcontentloaded'});await locked.locator('#auth-panel').waitFor();assert(await locked.locator('main').isHidden());await locked.close();
 await ctx.setOffline(false);await p.locator('#connection-check').click();await p.getByText(/Conexão local verificada/).waitFor();assert(await p.locator('#nav-brand').isVisible());assert.equal(await p.locator('#cart tr').count(),0);assert.equal(await p.locator('#draft-list').getByRole('button',{name:'Recuperar',exact:true}).count(),2);await p.locator('#draft-list').getByRole('button',{name:'Recuperar',exact:true}).first().click();await p.getByText(/Rascunho recuperado/).waitFor();await p.locator('#start-payment').click();await p.locator('#checkout').click();await p.getByText(/Venda gravada/).waitFor();assert.equal(await p.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('anna.gc.contingency.draft.v1.')).length),1);
 console.log(width+'px: recarregamento offline da mesma sessão, autosave, nova aba bloqueada e reconexão com revisão');
 }finally{await ctx?.close();child.kill();await new Promise(r=>child.once('exit',r));await rm(dir,{recursive:true,force:true})}
}}finally{await browser.close()}
