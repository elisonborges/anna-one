import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
try {for(const width of [320,390,768,1440]){
 const dir=await mkdtemp(join(tmpdir(),'anna-gc-ui-'));const child=spawn(process.env.PYTHON||'python',['server.py','--data',join(dir,'pilot.sqlite'),'--port','0','--no-browser'],{cwd:root,stdio:['ignore','pipe','pipe']});let url;
 try{
 url=await new Promise((resolve,reject)=>{let buf='';let t=setTimeout(()=>reject(Error('server startup timeout')),10000);child.stdout.on('data',d=>{buf+=d;const m=buf.match(/http:\/\/127\.0\.0\.1:\d+\/#acesso=[A-Za-z0-9_-]+/);if(m){clearTimeout(t);resolve(m[0])}});child.once('exit',c=>{clearTimeout(t);reject(Error('server stopped '+c))});child.stderr.on('data',d=>console.error(String(d)));});
 let p=await browser.newPage({viewport:{width,height:800}}),errors=[],external=[];p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:'))external.push(r.url())});p.on('dialog',d=>d.accept());
 await p.goto(url);await p.getByText('Piloto local pronto.',{exact:true}).waitFor();assert(await p.locator('#checkout').isDisabled());await p.locator('#nav-cash').click();await p.locator('#opening').fill('100,00');await p.locator('#open').click();await p.getByText('Caixa aberto.',{exact:true}).waitFor();await p.locator('#nav-sale').click();
 await p.locator('#search').fill('7890003');await p.locator('#catalog').getByText('Água 500 ml',{exact:true}).waitFor();await p.locator('#catalog .item').filter({hasText:'Água 500 ml'}).getByRole('button',{name:'Adicionar'}).click();await p.locator('#received').fill('5,00');
 // Simulate response loss after the original sale commits; reload and replay exact id.
 let lost=false;await p.route('**/api/sale',async route=>{if(lost)return route.continue();lost=true;const response=await route.fetch();assert.equal(response.status(),200);await route.abort()});
 await p.locator('#checkout').click();await p.getByText('Sem comunicação local. Nenhuma conclusão confirmada; repita a mesma operação.',{exact:true}).waitFor();await p.reload();await p.locator('#retry').waitFor();await p.locator('#retry').click();await p.getByText(/Operação anterior recuperada/).waitFor();
 await p.locator('#nav-cash').click();await p.locator('#refresh').click();await p.getByText('Leitura parcial atualizada sem fechar o caixa.',{exact:true}).waitFor();assert.match(await p.locator('#report').innerText(),/102,50/);assert.match(await p.locator('#report').innerText(),/Vendas\s+1/);
 await p.locator('#counted').fill('102,00');await p.locator('#close').click();await p.getByText('Caixa fechado; diferença preservada.',{exact:true}).waitFor();assert.match(await p.locator('#report').innerText(),/0,50/);
 await p.locator('#nav-products').click();await p.locator('#product-search').fill('7890003');await p.locator('#product-list').getByText('Água 500 ml',{exact:true}).waitFor();assert.match(await p.locator('#product-list').innerText(),/Estoque -1/);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await p.close();console.log(width+'px: venda local, estoque negativo, recuperação sem duplicar e fechamento OK');
 }finally{child.kill();await new Promise(r=>child.once('close',r));await rm(dir,{recursive:true,force:true})}
}}finally{await browser.close()}
