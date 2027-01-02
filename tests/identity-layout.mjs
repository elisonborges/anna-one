import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const root=resolve(new URL('..',import.meta.url).pathname);
const mime={'.html':'text/html','.mjs':'text/javascript','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{try{const f=resolve(root,'.'+new URL(req.url,'http://127.0.0.1').pathname);if(!f.startsWith(root+'/'))throw Error();res.setHeader('Content-Type',mime[extname(f)]||'text/plain');res.end(await readFile(f))}catch{res.statusCode=404;res.end('not found')}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
const mock=`export function createAuthClient(){return {getSession:async()=>({data:{user:null}}),signIn:{email:async()=>({error:{status:401,code:'INVALID_PASSWORD'}})},requestPasswordReset:async()=>({data:{success:true}}),resetPassword:async()=>({data:{success:true}})}}`;
try{for(const [width,height] of [[1366,768],[1024,600],[390,844],[360,640],[320,568]]){
 const page=await browser.newPage({viewport:{width,height}});
 await page.route('https://esm.sh/**',route=>route.fulfill({contentType:'application/javascript',headers:{'access-control-allow-origin':origin},body:mock}));
 await page.route('https://*.neon.tech/**',route=>route.abort());
 const layout=async()=>assert.deepEqual(await page.evaluate(()=>{const m=document.querySelector('main').getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,center:Math.abs(m.x+m.width/2-innerWidth/2)<2,header:!!document.querySelector('header'),footer:!!document.querySelector('footer')}}),{overflow:false,center:true,header:true,footer:true});
 await page.goto(origin+'/app/login-neon.html');await page.waitForFunction(()=>!document.querySelector('#enter').disabled);await layout();
 await page.locator('#email').fill('fixture@example.invalid');await page.locator('#password').fill('fictitious-only');await page.locator('#enter').click();await page.waitForFunction(()=>document.querySelector('#message').classList.contains('error'));
 assert.match(await page.locator('#message').textContent(),/inválidos/);
 await page.getByRole('link',{name:'Esqueci minha senha'}).click();await page.waitForFunction(()=>!document.querySelector('#submit').disabled);await layout();
 await page.locator('#email').fill('fixture@example.invalid');await page.locator('#submit').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Se a conta estiver cadastrada'));
 assert.equal(await page.locator('#submit').isDisabled(),true);
 await page.goto(origin+'/app/password-recovery.html?token=fixture-token-123');await page.waitForFunction(()=>!document.querySelector('#submit').disabled);await layout();
 assert.match(await page.locator('#recovery-step').textContent(),/Etapa 2/);
 await page.locator('#password').fill('fixture-first');await page.locator('#confirm').fill('fixture-second');await page.locator('#submit').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('coincidir'));
 await page.locator('#confirm').fill('fixture-first');await page.locator('#submit').click();await page.waitForFunction(()=>document.querySelector('#status').classList.contains('done'));assert.equal(await page.locator('#form').isVisible(),false);await layout();
 for(const route of ['convite-institucional.html','convite-profissional.html']){await page.goto(origin+'/app/'+route);await layout();assert.equal(await page.locator('#invite-step').isVisible(),true);assert.equal(await page.locator('#signup').isVisible(),false);}
 console.log('PASS',width,height,'login error, recovery, reset disagreement/success, responsive');await page.close();
}}finally{await browser.close();server.close()}
