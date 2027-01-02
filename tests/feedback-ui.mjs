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
 const [dl]=await Promise.all([page.waitForEvent('download'),page.locator('#draft').click()]);assert.equal(dl.suggestedFilename(),'AnnA_One_relato.eml');const draft=await readFile(await dl.path(),'utf8');assert.match(draft,/To: suporte@annaone\.com\.br/);assert.match(draft,/filename="teste.pdf"/);
 await page.locator('#clear-files').click();assert.equal(await page.locator('#file-list li').count(),0);
 await page.locator('#files').setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('MZ')});await page.getByText(/imagens JPG\/PNG ou PDF válidos/).waitFor();await page.locator('#clear-files').click();
 await page.locator('#privacy').uncheck();await page.locator('#draft').click();assert.equal(await page.locator('#notice').isVisible(),true);
 assert.deepEqual(remote,[]);await page.close();console.log('PASS',width,height,'formulário, anexo, rascunho, sem envio automático');
}}finally{await browser.close();server.close()}
