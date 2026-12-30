import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url)),prefix='/services/anna-gestao-comercial/web/';
const files={'':'index.html','app.js':'app.js','style.css':'style.css','logo.svg':'logo.svg','preview-api.mjs':'preview-api.mjs','backup.mjs':'backup.mjs','weighted-label.mjs':'weighted-label.mjs'};
const mime={html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',svg:'image/svg+xml'};
const previewServer=createServer(async(req,res)=>{const path=new URL(req.url,'http://localhost').pathname,n=path.startsWith(prefix)&&files[path.slice(prefix.length)];if(!n){res.writeHead(404);res.end();return}res.writeHead(200,{'Content-Type':mime[n.split('.').at(-1)]+'; charset=utf-8'});res.end(await readFile(join(root,'web',n)))});
await new Promise(r=>previewServer.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
try{for(const width of [390,1366])for(const preview of [false,true]){
 const dir=await mkdtemp(join(tmpdir(),'anna-gc-opening-')), child=preview?null:spawn(process.env.PYTHON||'python',['server.py','--data',join(dir,'pilot.sqlite'),'--port','0','--no-browser'],{cwd:root,stdio:['ignore','pipe','pipe']});
 let page;try{
 const url=preview?'http://127.0.0.1:'+previewServer.address().port+prefix:await new Promise((resolve,reject)=>{let buf='';const t=setTimeout(()=>reject(Error('server startup timeout')),15000);child.stdout.on('data',d=>{buf+=d;const m=buf.match(/http:\/\/127\.0\.0\.1:\d+\/#acesso=[A-Za-z0-9_-]+/);if(m){clearTimeout(t);resolve(m[0])}});child.once('exit',c=>{clearTimeout(t);reject(Error('server stopped '+c))});child.stderr.on('data',d=>console.error(String(d)))});
 page=await browser.newPage({viewport:{width,height:800}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(url);await page.getByText(preview?'Prévia online pronta. Você já pode experimentar.':'Piloto local pronto.',{exact:true}).waitFor();
 if(!preview){await page.locator('#nav-cash').click();await page.locator('#opening').fill('0');await page.locator('#open').click();await page.getByText('Caixa aberto.',{exact:true}).waitFor()}
 await page.locator('#nav-credit').click();await page.locator('#credit-name').fill('Cliente saldo anterior fictício');await page.locator('#credit-phone').fill('86999990000');await page.locator('#credit-create').click();await page.getByText('Cliente cadastrado.',{exact:true}).waitFor();await page.locator('#opening-credit-panel summary').click();await page.locator('#opening-credit-amount').fill('70,00');await page.locator('#opening-credit-reference').fill('Caderno conferido');await page.locator('#opening-credit-save').click();await page.getByText(/Saldo anterior registrado sem movimentar/).waitFor();assert.match(await page.locator('#credit-balance').textContent(),/70,00/);assert.match(await page.locator('#credit-open-items').textContent(),/Saldo anterior.*não informado/);
 await page.locator('#credit-amount').fill('20,00');await page.locator('#credit-settle').click();await page.waitForFunction(()=>document.querySelector('#credit-balance').textContent.includes('50,00'));assert.match(await page.locator('#credit-balance').textContent(),/50,00/);
 if(width===390){await page.locator('#opening-credit-panel summary').click();await page.locator('#opening-credit-corrected').fill('80,00');await page.locator('#opening-credit-reason').fill('Conferência fictícia');await page.locator('#opening-credit-correct').click();await page.waitForFunction(()=>document.querySelector('#credit-balance').textContent.includes('60,00'));await page.locator('#opening-credit-panel summary').click();await page.locator('#opening-credit-history').getByText('Conferência fictícia').waitFor();await page.locator('#opening-credit-corrected').fill('70,00');await page.locator('#opening-credit-reason').fill('Retificação fictícia');await page.locator('#opening-credit-correct').click();await page.waitForFunction(()=>document.querySelector('#credit-balance').textContent.includes('50,00'));}

 await page.locator('#credit-full').click();await page.locator('#credit-settle').click();await page.locator('#credit-settled-items').getByText(/Saldo anterior/).waitFor();assert.match(await page.locator('#credit-balance').textContent(),/0,00/);assert.match(await page.locator('#credit-settled-items').textContent(),/Saldo anterior.*Quitado/);assert.equal(await page.locator('#credit-receipts .item').count(),2);
 await page.locator('#credit-pending').check();await page.getByText('Nenhum cliente encontrado.',{exact:true}).waitFor();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);console.log(width+'px '+(preview?'prévia':'PDV local')+': saldo anterior R$70, recebimentos 20+50, quitado sem nova venda');
 }finally{await page?.close();if(child){child.kill();await new Promise(r=>child.once('exit',r))}await rm(dir,{recursive:true,force:true})}
}}finally{await browser.close();await new Promise(r=>previewServer.close(r))}
