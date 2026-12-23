import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
const a='10000000-0000-4000-8000-000000000001',cl='20000000-0000-4000-8000-000000000001';
const page=await browser.newPage({viewport:{width:1280,height:900}});
let role='admin',deny=false,accessChecks=0;
await page.route('https://esm.sh/**',r=>r.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"synthetic"},session:{access_token:"test.local.session"}}}),signOut:async()=>({})});'}));
await page.route('https://annaone.com.br/assets/**',r=>r.fulfill({contentType:'application/javascript',body:''}));
await page.route('https://anna-classroom-api.onrender.com/**',async r=>{
 const p=new URL(r.request().url()).pathname,headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-institution-id,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
 if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
 let status=200,data={items:[]};
 if(p==='/v1/access'){accessChecks++;status=role==='none'?403:200;data={authorized:role!=='none',institutions:role==='none'?[]:[{id:a,name:'Escola fictícia',administrator:role==='admin',student:false}]};}
 else if(p==='/v1/classes'||p==='/v1/students'||p==='/v1/enrollments'){status=deny?403:200;data={items:p==='/v1/classes'?[{id:cl,name:'Turma fictícia',school_year:2027}]:[]};}
 else if(p==='/v1/overview')data={stats:{classes:1}};
 else if(p==='/v1/lessons'&&role==='none')status=403;
 await r.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(data)});
});
try{
 await page.goto('http://127.0.0.1:8080/public/');await page.locator('#classroom-app').waitFor({state:'visible'});
 await page.locator('[data-view=turmas]').click();await page.getByText('Turma fictícia',{exact:true}).waitFor();
 role='teacher';deny=true;
 await page.getByRole('button',{name:'Atualizar dados'}).click();
 await page.locator('[data-view=turmas]').waitFor({state:'hidden'});
 assert.equal(await page.locator('#auth-gate').isVisible(),false);
 assert.equal(await page.getByText('Turma fictícia',{exact:true}).count(),0);
 // A revoked user cannot leave stale data in the workspace.
 role='none';
 await page.locator('[data-view=aulas]').click();
 await page.locator('#auth-gate').waitFor({state:'visible'});
 assert.equal(await page.locator('#classroom-app').isVisible(),false);
 assert.equal(await page.locator('#module-cards').innerText(),'');
 assert.equal(await page.locator('#classroom-institution option').count(),0);
 assert.ok(accessChecks>=3);
 console.log('Revalidação após 403: mudança admin/professor e revogação total sem dados antigos na interface.');
}finally{await browser.close()}
