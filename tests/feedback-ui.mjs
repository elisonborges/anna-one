import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const root=resolve(new URL('..',import.meta.url).pathname);
const server=createServer(async(req,res)=>{try{const f=resolve(root,'.'+new URL(req.url,'http://127.0.0.1').pathname);if(!f.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',({'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[extname(f)]||'text/plain');res.end(await readFile(f))}catch{res.statusCode=404;res.end('not found')}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
try{for(const [width,height] of [[1366,768],[1024,600],[390,844],[360,640],[320,568]]){
 const page=await browser.newPage({viewport:{width,height},acceptDownloads:true});const remote=[];await page.route('**/*',r=>{if(r.request().url().startsWith(origin))return r.continue();remote.push(r.request().url());return r.abort()});
 await page.goto(origin+'/app/feedback.html?modulo=guia');await page.waitForFunction(()=>document.querySelector('#module').value==='guia');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.locator('#type').selectOption('bug');await page.locator('#title').fill('Botão fictício de teste');await page.locator('#description').fill('Relato sintético para validar o formulário.');await page.locator('#privacy').check();await page.locator('#files').setInputFiles({name:'teste.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nfixture')});await page.getByText('teste.pdf · 1 KB').waitFor();
 const [dl]=await Promise.all([page.waitForEvent('download'),page.locator('#draft').click()]);assert.equal(dl.suggestedFilename(),'AnnA_One_relato.eml');const draft=await readFile(await dl.path(),'utf8');assert.match(draft,/To: feedback@annaone\.com\.br/);assert.match(draft,/filename="teste.pdf"/);
 await page.locator('#clear-files').click();assert.equal(await page.locator('#file-list li').count(),0);
 await page.locator('#files').setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('MZ')});await page.getByText(/imagens JPG\/PNG ou PDF válidos/).waitFor();await page.locator('#clear-files').click();
 await page.locator('#privacy').uncheck();await page.locator('#draft').click();assert.equal(await page.locator('#notice').isVisible(),true);
 assert.deepEqual(remote,[]);await page.close();console.log('PASS',width,height,'formulário, anexo, rascunho, sem envio automático');
}
 const page=await browser.newPage({viewport:{width:390,height:844}});let sends=0,challengeLoads=0;
 await page.route('https://annaone.com.br/**',async r=>{const f=resolve(root,'.'+new URL(r.request().url()).pathname);const ct=({'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[extname(f)]||'text/plain';return r.fulfill({status:200,contentType:ct,body:await readFile(f)})});
 await page.route('https://anna-feedback.elisonborg.workers.dev/**',async r=>{if(r.request().url().endsWith('/health'))return r.fulfill({json:{service:'anna-feedback',direct:true},headers:{'Access-Control-Allow-Origin':'https://annaone.com.br'}});if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'https://annaone.com.br','Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type'}});sends++;const d=r.request().postDataJSON();assert.equal(d.module,'guia');assert.equal(d.privacy,true);assert.equal(d.challenge,'fixture');assert.equal(d.attachments[0].name,'teste.pdf');return r.fulfill({status:202,json:{accepted:true,reference:d.requestId},headers:{'Access-Control-Allow-Origin':'https://annaone.com.br'}})});
 await page.route('https://challenges.cloudflare.com/**',r=>{challengeLoads++;return r.fulfill({contentType:'text/javascript',body:'window.turnstile={render:(_el,opts)=>{setTimeout(()=>opts.callback("fixture"),10);return "widget"},reset:()=>{}}'})});
 await page.goto('https://annaone.com.br/app/feedback.html?modulo=guia');await page.locator('#direct').waitFor();assert.equal(challengeLoads,0);
 await page.locator('#title').fill('Teste de entrega');await page.locator('#description').fill('Este é um relato sintético de validação.');await page.locator('#privacy').check();await page.locator('#files').setInputFiles({name:'teste.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7\nfixture')});await page.getByText('teste.pdf · 1 KB').waitFor();
 await page.locator('#direct').click();try{await page.getByRole('button',{name:'Confirmar envio'}).waitFor({timeout:12000})}catch(e){console.error('debug',challengeLoads,await page.locator('#notice').textContent(),await page.locator('#direct').textContent());throw e}assert.equal(sends,0);await page.getByRole('button',{name:'Confirmar envio'}).click();await page.getByText(/Relato aceito para envio/).waitFor();assert.equal(sends,1);assert.equal(await page.locator('#direct').isDisabled(),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);console.log('PASS envio direto simulado, proteção e anexo, sem duplicação');await page.close();
}finally{await browser.close();server.close()}
