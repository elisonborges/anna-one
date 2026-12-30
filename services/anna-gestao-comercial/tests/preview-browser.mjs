import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const web=fileURLToPath(new URL('../web/',import.meta.url)),prefix='/services/anna-gestao-comercial/web/';
const files={'':'index.html','index.html':'index.html','app.js':'app.js','style.css':'style.css','logo.svg':'logo.svg','preview-api.mjs':'preview-api.mjs'};
const types={'html':'text/html; charset=utf-8','js':'text/javascript; charset=utf-8','mjs':'text/javascript; charset=utf-8','css':'text/css; charset=utf-8','svg':'image/svg+xml'};
let backendRequests=0;
const server=createServer(async(req,res)=>{let url=new URL(req.url,'http://127.0.0.1');if(!url.pathname.startsWith(prefix)){backendRequests++;res.writeHead(404);res.end();return}const f=files[url.pathname.slice(prefix.length)];if(!f){res.writeHead(404);res.end();return}res.writeHead(200,{'Content-Type':types[f.split('.').at(-1)]});res.end(await readFile(web+f))});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port, browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
try{for(const width of [390,1024,1366]){
 const p=await browser.newPage({viewport:{width,height:width===1024?600:768}}),requests=[],errors=[];p.on('request',r=>requests.push(r.url()));p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
 await p.goto(base+prefix);await p.getByText('Prévia online pronta. Você já pode experimentar.',{exact:true}).waitFor();assert.match(await p.locator('#edition').textContent(),/Prévia online/);assert(await p.locator('#preview-reset').isVisible());assert.equal(await p.locator('#cart tr').count(),2);assert.match(await p.locator('#total').textContent(),/15,98/);
 await p.locator('#search').fill('7890003');await p.locator('#search').press('Enter');await p.locator('#cart').getByText('Água 500 ml',{exact:true}).waitFor();assert.match(await p.locator('#total').textContent(),/18,48/);
 await p.locator('#start-payment').click();await p.locator('#received').fill('20,00');await p.locator('#checkout').click();await p.getByText(/Venda gravada/).waitFor();assert.match(await p.locator('#last-sale-title').textContent(),/18,48/);
 await p.locator('#nav-cash').click();await p.locator('#report').getByText('Dinheiro esperado',{exact:true}).waitFor();assert.match(await p.locator('#report').textContent(),/118,48/);
 await p.locator('#nav-reports').click();await p.locator('#report-products').getByText('Água 500 ml',{exact:true}).waitFor();assert.match(await p.locator('#report-negatives').textContent(),/Saldo -1/);
 await p.locator('#nav-purchases').click();await p.locator('#supplier').fill('Fornecedor fictício');await p.locator('#purchase-search').fill('7890003');await p.locator('#purchase-catalog .item').filter({hasText:'Água 500 ml'}).getByRole('button',{name:'Incluir'}).click();await p.locator('#purchase-save').click();await p.getByText(/Entrada registrada/).waitFor();await p.locator('#purchase-history-list').getByText('Fornecedor fictício',{exact:true}).waitFor();
 await p.locator('#nav-products').click();await p.locator('#product-search').fill('7890003');await p.locator('#product-list .item').filter({hasText:'Água 500 ml'}).getByRole('button',{name:'Editar'}).click();assert.match(await p.locator('#selected-product').textContent(),/Saldo 0/);
 await p.reload();await p.getByText('Prévia online pronta. Você já pode experimentar.',{exact:true}).waitFor();assert.equal(await p.locator('#cart tr').count(),0);await p.locator('#preview-reset').click();await p.getByText('Prévia online pronta. Você já pode experimentar.',{exact:true}).waitFor();assert.equal(await p.locator('#cart tr').count(),2);
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);assert(requests.every(x=>x.startsWith(base+prefix)),JSON.stringify(requests.filter(x=>!x.startsWith(base+prefix))));assert.equal(backendRequests,0);
 await p.close();console.log(width+'px: prévia interativa, venda, compras, caixa, relatório e reset; zero chamadas externas/backend');
}}finally{await browser.close();await new Promise(r=>server.close(r))}
