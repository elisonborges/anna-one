import {chromium} from 'playwright-core';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url)),web=root+'web/',prefix='/services/anna-gestao-comercial/web/';
const assets=new Set(['index.html','app.js','style.css','logo.svg','preview-api.mjs','backup.mjs','weighted-label.mjs','continuity.mjs','commercial-draft.mjs']);
const types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',svg:'image/svg+xml'};
const http=createServer(async(req,res)=>{const path=new URL(req.url,'http://127.0.0.1').pathname,file=path.slice(prefix.length)||'index.html';if(!path.startsWith(prefix)||!assets.has(file)){res.writeHead(404);res.end();return}res.writeHead(200,{'Content-Type':types[file.split('.').at(-1)]});res.end(await readFile(web+file))});
await new Promise(r=>http.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
async function start(p){p.on('dialog',d=>d.type()==='prompt'?d.accept('Correção fictícia de teste'):d.accept());await p.locator('#nav-auto').click();await p.getByText('Integração desativada.',{exact:true}).waitFor();await p.locator('#auto-enable').click();await p.getByText(/Integração fictícia ativa/).waitFor();}
async function previewReserve(p){await p.locator('#auto-preview').click();await p.getByText('Disponível nesta consulta. Confirme para reservar.',{exact:true}).waitFor();await p.locator('#auto-reserve').click();await p.locator('#auto-batches').getByText(/OS-.* · Reservada/).waitFor();assert.match(await p.locator('#auto-state').textContent(),/1 reserva\(s\) ativa/);}
async function finance(p,expectedCode=null){
 await p.locator('#auto-fin-preview').click();await p.getByText(/Conferido. Informe/).waitFor();if(expectedCode)assert.match(await p.locator('#auto-fin-status').textContent(),new RegExp(expectedCode));
 await p.locator('#auto-fin-dinheiro').fill('30,00');await p.locator('#auto-fin-pix_manual').fill('45,00');await p.locator('#auto-fin-received').fill('35,00');
 await p.locator('#auto-fin-settle').click();await p.locator('#auto-fin-history').getByText(/Recebido/).waitFor();await p.getByText(/Recebimento confirmado/).waitFor();assert.match(await p.locator('#auto-fin-status').textContent(),/5,00/);
 await p.locator('#nav-cash').click();assert.match(await p.locator('#report').textContent(),/Recebimentos OS.*75,00/);await p.locator('#nav-auto').click();await p.locator('#auto-fin-history').getByRole('button',{name:'Estornar'}).click();await p.locator('#auto-fin-history').getByText(/Estornado/).waitFor();await p.locator('#nav-cash').click();assert.match(await p.locator('#report').textContent(),/Estornos OS.*75,00/);await p.locator('#nav-auto').click();
}
try{
 for(const width of [390,768,1440]){
  const p=await browser.newPage({viewport:{width,height:800}}),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto('http://127.0.0.1:'+http.address().port+prefix);await p.getByText('Prévia online pronta. Você já pode experimentar.',{exact:true}).waitFor();await start(p);await p.locator('#auto-sample').click();await p.waitForFunction(()=>document.querySelector('#auto-packet').value.includes('anna.auto.materials-draft.v1'));await previewReserve(p);
  await p.locator('#auto-batches').getByRole('button',{name:'Liberar'}).click();await p.locator('#auto-batches').getByText(/OS-.* · Liberada/).waitFor();
  await p.locator('#auto-sample').click();await p.waitForFunction(()=>document.querySelector('#auto-packet').value.includes('anna.auto.materials-draft.v1'));await previewReserve(p);
  await p.locator('#auto-batches').getByRole('button',{name:'Consumir'}).click();await p.locator('#auto-batches').getByText(/OS-.* · Consumida/).waitFor();await p.locator('#auto-fin-sample').click();await p.waitForFunction(()=>document.querySelector('#auto-fin-packet').value.includes('anna.auto.financial-draft.v1'));await finance(p);
  await p.locator('#auto-enable').click();await p.getByText('Integração desativada.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(errors,[]);await p.close();console.log('Prévia fictícia '+width+'px: reserva, liberação, consumo e opção desativada.');
 }
 const dir=await mkdtemp(join(tmpdir(),'anna-auto-local-ui-')),db=join(dir,'pilot.sqlite'),py=process.env.PYTHON||'python';
 const script="import sys,json,uuid; from core import Database; k=lambda:str(uuid.uuid4()); d=Database(sys.argv[1]); d.initialize(); p=d.save_product(k(),dict(sku='AUTO-DEMO-0001',name='Peça fictícia 0001',cost=2000,price=4500,unit='un')); d.adjust(k(),dict(id=p['id'],delta=1000,reason='Peça de teste')); print(json.dumps(dict(schema='anna.auto.materials-draft.v1',source='anna-auto',organizationId='anna-one-piloto',unitId='loja-ficticia',status='draft_only',stockReserved=False,stockConsumed=False,orderCode='OS-AABBCC01',idempotencyKey='anna-auto:'+k()+':1:materials',items=[dict(sku=p['sku'],title=p['name'],qtyMillis=1000,productId=p['id'],referenceId=k(),priceCents=4500,availability='confirm_in_stock')])))";
 const packet=execFileSync(py,['-c',script,db],{cwd:root,encoding:'utf8'}).trim();
 const child=spawn(py,['-u','server.py','--data',db,'--port','0','--no-browser'],{cwd:root,stdio:['ignore','pipe','pipe']});
 try{
  const url=await new Promise((resolve,reject)=>{let b='';const t=setTimeout(()=>reject(Error('server startup timeout')),15000);child.stdout.on('data',v=>{b+=v;const m=b.match(/http:\/\/127\.0\.0\.1:\d+\/#acesso=[A-Za-z0-9_-]+/);if(m){clearTimeout(t);resolve(m[0])}});child.once('exit',c=>{clearTimeout(t);reject(Error('server stopped '+c))})});
  const p=await browser.newPage({viewport:{width:1024,height:800}}),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(url);await p.getByText('Piloto local pronto.',{exact:true}).waitFor();await start(p);await p.locator('#auto-packet').fill(packet);await previewReserve(p);
  await p.locator('#auto-batches').getByRole('button',{name:'Consumir'}).click();await p.locator('#auto-batches').getByText(/OS-AABBCC01 · Consumida/).waitFor();await p.locator('#nav-cash').click();await p.locator('#opening').fill('0,00');await p.locator('#open').click();await p.getByText('Caixa aberto · local',{exact:true}).waitFor();await p.locator('#nav-auto').click();const raw=JSON.parse(packet),draft={schema:'anna.auto.financial-draft.v1',source:'anna-auto',organizationId:raw.organizationId,unitId:raw.unitId,orderCode:raw.orderCode,idempotencyKey:raw.idempotencyKey.slice(0,-10),status:'draft_only',currency:'BRL',paymentStatus:'not_registered',fiscalStatus:'not_issued',items:[{code:'service',title:'Mão de obra (simulação)',quantityMillis:1000,unitPriceCents:3000,sku:null,productId:null,referenceId:null},...raw.items.map(x=>({code:'catalog_part',title:x.title,quantityMillis:x.qtyMillis,unitPriceCents:x.priceCents,sku:x.sku,productId:x.productId,referenceId:x.referenceId}))],totalCents:7500};await p.locator('#auto-fin-packet').fill(JSON.stringify(draft));await finance(p,'OS-AABBCC01');await p.locator('#auto-enable').click();await p.getByText('Integração desativada.',{exact:true}).waitFor();assert.deepEqual(errors,[]);await p.close();console.log('PDV local SQLite e interface: importação, reserva, consumo e desativação.');
 }finally{child.kill();await new Promise(r=>child.once('close',r));await rm(dir,{recursive:true,force:true})}
}finally{await browser.close();await new Promise(r=>http.close(r))}
