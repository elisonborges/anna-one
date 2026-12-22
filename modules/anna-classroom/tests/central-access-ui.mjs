import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
const base='http://127.0.0.1:8080/public/';
const token='test.local.session',scopeA='10000000-0000-4000-8000-000000000001',scopeB='10000000-0000-4000-8000-000000000002';
const page=await browser.newPage();
let authorized=true,active=true,requests=[];
await page.route('https://esm.sh/**',r=>r.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"synthetic"},session:{access_token:"'+token+'"}}}),signOut:async()=>({})});'}));
await page.route('https://annaone.com.br/assets/**',r=>r.fulfill({contentType:'application/javascript',body:''}));
await page.route('https://anna-classroom-api.onrender.com/**',async r=>{
 const req=r.request(),path=new URL(req.url()).pathname,inst=req.headers()['x-institution-id'];
 requests.push({path,inst});
 const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-institution-id,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
 if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
 let status=200,data={};
 if(path==='/v1/access'){status=authorized?200:403;data={authorized,institutions:[{id:scopeA,name:'Escola A',administrator:true},{id:scopeB,name:'Escola B',administrator:false}]};}
 else if(path==='/v1/classes'){status=active?200:403;data={items:[]};}
 else if(path==='/v1/overview'){assert.equal(inst,scopeA);data={stats:{classes:2,students:0,enrollments:0,lessons:0,assignments:0}};}
 else data={items:[]};
 await r.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(data)});
});
try{
 await page.goto(base);
 await page.locator('#classroom-app').waitFor({state:'visible'});
 assert.equal(await page.locator('#classroom-institution option').count(),2);
 assert.equal(await page.locator('#classroom-institution').inputValue(),scopeA);
 assert.equal(await page.locator('input[type=password]').count(),0);
 assert.equal(await page.locator('[data-view=turmas]').isVisible(),true);
 await page.locator('#classroom-institution').selectOption(scopeB);
 await page.waitForFunction(()=>document.querySelector('.top small').textContent.includes('Escola B'));
 assert.equal(await page.locator('[data-view=turmas]').isVisible(),false);
 assert.ok(requests.some(r=>r.path==='/v1/classes'&&r.inst===scopeB));
 active=false;
 await page.locator('#classroom-institution').selectOption(scopeA);
 await page.locator('#auth-gate').waitFor({state:'visible'});
 assert.equal(await page.locator('#classroom-app').isVisible(),false);
 assert.equal(await page.locator('#auth-portal-link').getAttribute('href'),'https://annaone.com.br/app/login-neon.html?next=classroom');
 authorized=false;await page.reload();
 await page.getByText('O Master ainda não liberou o Classroom para esta conta.').waitFor();
 assert.equal(await page.locator('#classroom-app').isVisible(),false);
 console.log('Seleção multi-instituição, perfis, revogação, ausência de login local e acesso negado: aprovados.');
}finally{await browser.close()}
