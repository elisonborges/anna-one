import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
const base='http://127.0.0.1:8080/public/',scopeA='10000000-0000-4000-8000-000000000001',scopeB='10000000-0000-4000-8000-000000000002';
const classA='20000000-0000-4000-8000-000000000001',classB='20000000-0000-4000-8000-000000000002',teacher='30000000-0000-4000-8000-000000000001',a1='40000000-0000-4000-8000-000000000001',a2='40000000-0000-4000-8000-000000000002';
const page=await browser.newPage({viewport:{width:390,height:844}});let active=true,created=false,lessonPayload=null;
page.on('dialog',d=>d.accept());
await page.route('https://esm.sh/**',r=>r.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"synthetic"},session:{access_token:"test.local.session"}}}),signOut:async()=>({})});'}));
await page.route('https://annaone.com.br/assets/**',r=>r.fulfill({contentType:'application/javascript',body:''}));
await page.route('https://anna-classroom-api.onrender.com/**',async r=>{
 const req=r.request(),path=new URL(req.url()).pathname,inst=req.headers()['x-institution-id'];
 const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-institution-id,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
 if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
 let status=200,data={items:[]};
 if(path==='/v1/access')data={authorized:true,institutions:[{id:scopeA,name:'Escola A',administrator:true},{id:scopeB,name:'Escola B',administrator:false}]};
 else if(path==='/v1/classes')data={items:[{id:inst===scopeA?classA:classB,name:inst===scopeA?'5º A':'5º B',school_year:2027}]};
 else if(path==='/v1/overview')data={stats:{}};
 else if(path==='/v1/teacher-directory'){assert.equal(inst,scopeA);data={items:[{id:teacher,display_name:'Docente fictício',email:'docente@example.invalid'}]};}
 else if(path==='/v1/teaching-assignments'&&req.method()==='POST'){assert.equal(inst,scopeA);assert.deepEqual(req.postDataJSON(),{teacher_id:teacher,class_id:classA,subject:'Robótica'});created=true;status=201;data={item:{id:a1}};}
 else if(path==='/v1/teaching-assignments/status'){assert.equal(inst,scopeA);assert.deepEqual(req.postDataJSON(),{id:a1,active:false});active=false;data={changed:true};}
 else if(path==='/v1/teaching-assignments')data={items:inst===scopeA?(created?[{id:a1,class_id:classA,teacher_id:teacher,class_name:'5º A',school_year:2027,subject:'Robótica',teacher_name:'Docente fictício',active}]:[]):[{id:a2,class_id:classB,teacher_id:teacher,class_name:'5º B',school_year:2027,subject:'Ciências',active:true}]};
 else if(path==='/v1/teaching-assignments/history'){assert.equal(inst,scopeA);data={items:created?[{assignment_id:a1,subject:'Robótica',class_name:'5º A',occurred_at:'2026-12-22T23:00:00Z',actor_id:teacher,action:active?'created':'revoked'}]:[]};}
 else if(path==='/v1/lessons'&&req.method()==='POST'){assert.equal(inst,scopeB);lessonPayload=req.postDataJSON();status=201;data={item:{id:'lesson'}};}
 await r.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(data)});
});
try{
 await page.goto(base);await page.locator('#classroom-app').waitFor({state:'visible'});
 await page.locator('[data-view="atribuicoes"]').click();
 await page.getByRole('heading',{name:'Vincular professor'}).waitFor();
 await page.getByLabel('Professor',{exact:true}).selectOption(teacher);
 await page.getByLabel('Turma',{exact:true}).selectOption(classA);
 await page.getByLabel('Disciplina',{exact:true}).fill('Robótica');
 await page.getByRole('button',{name:'Salvar vínculo'}).click();
 await page.getByRole('button',{name:'Revogar vínculo'}).waitFor();
 assert.ok(created);await page.getByRole('button',{name:'Revogar vínculo'}).click();
 await page.getByRole('button',{name:'Reativar vínculo'}).waitFor();assert.equal(active,false);
 await page.locator('#classroom-institution').selectOption(scopeB);
 await page.getByRole('heading',{name:'Minhas turmas e disciplinas'}).waitFor();
 assert.equal(await page.getByRole('heading',{name:'Vincular professor'}).count(),0);
 assert.equal(await page.getByRole('button',{name:'Salvar vínculo'}).count(),0);
 assert.equal(await page.locator('[data-view=turmas]').isVisible(),false);
 await page.locator('[data-view=aulas]').click();
 await page.getByLabel('Turma e disciplina').selectOption(a2);
 assert.equal(await page.locator('[name=scope_id] option').count(),2);
 await page.getByLabel('Título da aula').fill('Aula fictícia');
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/v1/lessons')&&r.request().method()==='POST'),page.getByRole('button',{name:'Salvar aula'}).click()]);
 assert.deepEqual(lessonPayload,{class_id:classB,teaching_assignment_id:a2,title:'Aula fictícia',description:''});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 console.log('Interface mobile: atribuição, revogação, histórico, troca de perfil e planejamento restrito aprovados.');
}finally{await browser.close()}
