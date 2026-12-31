import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url)),prefix='/services/anna-gestao-comercial/web/';
const files={'':'index.html','app.js':'app.js','style.css':'style.css','logo.svg':'logo.svg','preview-api.mjs':'preview-api.mjs','backup.mjs':'backup.mjs','weighted-label.mjs':'weighted-label.mjs','continuity.mjs':'continuity.mjs'};
const mime={html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',svg:'image/svg+xml'};
const previewServer=createServer(async(req,res)=>{const path=new URL(req.url,'http://localhost').pathname,n=path.startsWith(prefix)&&files[path.slice(prefix.length)];if(!n){res.writeHead(404);res.end();return}res.writeHead(200,{'Content-Type':mime[n.split('.').at(-1)]+'; charset=utf-8'});res.end(await readFile(join(root,'web',n)))});
await new Promise(r=>previewServer.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
try{for(const width of [390,1366])for(const preview of [false,true]){
 const dir=await mkdtemp(join(tmpdir(),'anna-gc-continuity-')), child=preview?null:spawn(process.env.PYTHON||'python',['server.py','--data',join(dir,'pilot.sqlite'),'--port','0','--no-browser'],{cwd:root,stdio:['ignore','pipe','pipe']});
 let page;try{
 const url=preview?'http://127.0.0.1:'+previewServer.address().port+prefix:await new Promise((resolve,reject)=>{let buf='';const t=setTimeout(()=>reject(Error('server startup timeout')),15000);child.stdout.on('data',d=>{buf+=d;const m=buf.match(/http:\/\/127\.0\.0\.1:\d+\/#acesso=[A-Za-z0-9_-]+/);if(m){clearTimeout(t);resolve(m[0])}});child.once('exit',c=>{clearTimeout(t);reject(Error('server stopped '+c))});child.stderr.on('data',d=>console.error(String(d)))});
 page=await browser.newPage({viewport:{width,height:800}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(url);await page.getByText(preview?'Prévia online pronta. Você já pode experimentar.':'Piloto local pronto.',{exact:true}).waitFor();
 if(preview){await page.locator('#clear').click()}else{await page.locator('#nav-cash').click();await page.locator('#opening').fill('0');await page.locator('#open').click();await page.getByText('Caixa aberto.',{exact:true}).waitFor();await page.locator('#nav-sale').click()}
 await page.locator('#search').fill('7890003');await page.locator('#search').press('Enter');await page.locator('#cart').getByText('Água 500 ml',{exact:true}).waitFor();await page.locator('#contingency-panel summary').click();await page.waitForFunction(()=>document.querySelector('#catalog-snapshot-status').textContent.includes('produtos · Cópia'));
 if(preview){await page.locator('#preview-outage').click()}else{await page.route('**/api/state',r=>r.abort());await page.locator('#connection-check').click()}
 await page.waitForFunction(()=>document.querySelector('#contingency-status').textContent.includes('indisponível'));assert(await page.locator('#start-payment').isDisabled());await page.locator('#search').fill('7890001');await page.locator('#search').press('Enter');await page.locator('#cart').getByText('Arroz 1 kg',{exact:true}).waitFor();assert(await page.locator('#start-payment').isDisabled());
 await page.locator('#draft-park').click();await page.getByText(/guardado. Nenhuma venda foi registrada/).waitFor();assert.equal(await page.locator('#cart tr').count(),0);const id=await page.evaluate(preview=>{const s=preview?sessionStorage:localStorage;const k=Object.keys(s).find(k=>k.startsWith('anna.gc.contingency.draft.v1.'));return JSON.parse(s.getItem(k)).id},preview);assert(await page.locator('#draft-list').getByRole('button',{name:'Recuperar'}).isDisabled());
 if(preview){await page.locator('#preview-outage').click()}else{await page.unroute('**/api/state');await page.locator('#connection-check').click()}
 await page.locator('#draft-list').getByRole('button',{name:'Recuperar'}).click();await page.getByText(/Rascunho recuperado/).waitFor();await page.locator('#start-payment').click();
 if(!preview){await page.route('**/api/sale',async route=>{const response=await route.fetch();assert.equal(response.status(),200);await route.abort()});await page.locator('#checkout').click();await page.getByText(/Sem comunicação local/).waitFor();assert(await page.locator('#retry').isVisible());await page.unroute('**/api/sale');await page.reload();await page.locator('#retry').waitFor();await page.locator('#pending-evidence').waitFor({state:'visible'});const downloaded=page.waitForEvent('download');await page.locator('#pending-evidence').click();const evidence=JSON.parse(await readFile(await (await downloaded).path(),'utf8'));assert.equal(evidence.id,id);assert.equal(evidence.kind,'sale');assert(!('data' in evidence));await page.locator('#retry').click();await page.getByText(/Operação anterior recuperada/).waitFor()}else{await page.locator('#checkout').click();await page.getByText(/Venda gravada/).waitFor()}
 assert.match(await page.locator('#receipt-details').textContent(),new RegExp(id.slice(0,8).toUpperCase()));assert.match(await page.locator('#receipt-details').textContent(),/Arroz 1 kg/);assert.equal(await page.evaluate(preview=>Object.keys(preview?sessionStorage:localStorage).filter(k=>k.startsWith('anna.gc.contingency.draft.v1.')).length,preview),0);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);console.log(width+'px '+(preview?'prévia':'PDV local')+': consulta de catálogo offline, rascunho e confirmação única');
 }finally{await page?.close();if(child){child.kill();await new Promise(r=>child.once('exit',r))}await rm(dir,{recursive:true,force:true})}
}}finally{await browser.close();await new Promise(r=>previewServer.close(r))}
