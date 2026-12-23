import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
const inst='10000000-0000-4000-8000-000000000001',lesson='20000000-0000-4000-8000-000000000001',id='30000000-0000-4000-8000-000000000001';
const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'America/New_York'});
let activity=null;
await page.route('https://esm.sh/**',r=>r.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"synthetic"},session:{access_token:"test.local.session"}}}),signOut:async()=>({})});'}));
await page.route('https://annaone.com.br/assets/**',r=>r.fulfill({contentType:'application/javascript',body:''}));
await page.route('https://anna-classroom-api.onrender.com/**',async r=>{
 const req=r.request(),path=new URL(req.url()).pathname;
 const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-institution-id,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
 if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
 let status=200,data={items:[]};
 if(path==='/v1/access')data={authorized:true,institutions:[{id:inst,name:'Escola fictícia',administrator:true}]};
 else if(path==='/v1/overview')data={stats:{}};
 else if(path==='/v1/lessons')data={items:[{id:lesson,title:'Aula de teste',class_name:'5º A'}]};
 else if(path==='/v1/assignments'&&req.method()==='POST'){
  const d=req.postDataJSON();assert.equal(d.due_at,'2027-01-20T11:30:00.000Z');activity={...d,id,lesson_title:'Aula de teste',student_visible:false};data={item:activity};status=201;
 }else if(path==='/v1/assignments')data={items:activity?[activity]:[]};
 await r.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(data)});
});
try{
 await page.goto('http://127.0.0.1:8080/public/');await page.locator('#classroom-app').waitFor({state:'visible'});
 await page.locator('[data-view=atividades]').click();
 const card=page.locator('article').filter({has:page.getByRole('heading',{name:'Criar atividade',exact:true})});
 await card.getByLabel('Aula',{exact:true}).selectOption(lesson);
 await card.getByLabel('Título',{exact:true}).fill('Prazo brasileiro');
 await card.getByLabel('Prazo (opcional, horário de Brasília)').fill('2027-01-20T08:30');
 await card.getByRole('button',{name:'Salvar atividade'}).click();
 await page.getByText('Prazo brasileiro',{exact:true}).waitFor();
 await page.getByText(/Prazo: 20\/01\/2027.*08:30/).waitFor();
 assert.equal(await page.locator('.notice').isVisible(),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 console.log('Fuso Brasília validado em navegador configurado com fuso diferente e layout compacto.');
}finally{await browser.close()}
