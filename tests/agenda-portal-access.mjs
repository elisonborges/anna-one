import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
const target='https://annaone.com.br/app/agenda-acesso.html', gateway='https://agenda.annaone.com.br/login.html';
for(const file of ['app/index.html','app/home-preview.html','app/modulo-preview.html']){
 const code=readFileSync(file,'utf8');
 assert.ok(code.includes(target),file);
 assert.ok(!code.includes(gateway),file);
}
const login=readFileSync('app/login-neon.html','utf8');
assert.ok(login.includes("params.get('next')==='agenda'?'./agenda-acesso.html'"));
for(const x of ['master','flow','nexus']) assert.ok(login.includes("params.get('next')==='"+x+"'"));
const old=readFileSync('agenda/index.html','utf8');
assert.ok(old.includes('../app/agenda-acesso.html'));
assert.ok(!/contenteditable|neonauth|apirest|PRÉVIA PÚBLICA/.test(old));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
try{
 const base='http://127.0.0.1:8081';
 const page=await browser.newPage({viewport:{width:390,height:800}});
 let authCalls=0;
 await page.route('https://**/*',async r=>{
  const url=r.request().url();
  if(url.startsWith('https://esm.sh/')){authCalls++;return r.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'application/javascript',body:'export function createAuthClient(){return {getSession:async()=>({data:{user:{id:"test"}}})}}'})}
  if(url===gateway)return r.fulfill({status:200,contentType:'text/html',body:'<h1>Agenda Gateway</h1>'});
  return r.abort();
 });
 await page.goto(base+'/app/login-neon.html?next=agenda');await page.waitForURL(gateway);assert.ok(await page.getByRole('heading',{name:'Agenda Gateway'}).isVisible());assert.equal(authCalls,1);
 await page.goto(base+'/app/agenda-acesso.html');await page.waitForURL(gateway);
 await page.goto(base+'/agenda/');await page.waitForURL(gateway);
 for(const width of [390,1440]){
  await page.setViewportSize({width,height:900});await page.goto(base+'/app/modulo-preview.html?modulo=agenda');await page.locator('.agenda-v2 #services .service').first().waitFor();assert.equal(await page.locator('.agenda-v2 #services .service').count(),8);assert.ok(await page.getByText('Diário de Classe 2027',{exact:true}).isVisible());assert.ok(await page.getByText('Backup e histórico',{exact:true}).isVisible());assert.equal(await page.locator('#actions a').first().getAttribute('href'),target);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }
 console.log('Portal → login oficial → Agenda; links e alias antigo aprovados.');
}finally{await browser.close()}
