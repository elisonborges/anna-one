import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
const base='http://127.0.0.1:8080/public/',a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',stud='20000000-0000-4000-8000-000000000001',user='30000000-0000-4000-8000-000000000001',link='40000000-0000-4000-8000-000000000001',activity='50000000-0000-4000-8000-000000000001',quiz='50000000-0000-4000-8000-000000000002';
const page=await browser.newPage({viewport:{width:390,height:844}});
page.on('dialog',d=>d.accept());
let linked=false,published=false,quizSubmitted=false,textSubmitted=false,studentRevoked=false,studentCalls=[];
await page.route('https://esm.sh/**',r=>r.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"synthetic"},session:{access_token:"test.local.session"}}}),signOut:async()=>({})});'}));
await page.route('https://annaone.com.br/assets/**',r=>r.fulfill({contentType:'application/javascript',body:''}));
await page.route('https://anna-classroom-api.onrender.com/**',async r=>{
 const req=r.request(),path=new URL(req.url()).pathname,inst=req.headers()['x-institution-id'];
 const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-institution-id,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
 if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
 let status=200,data={items:[]};
 if(inst===b)studentCalls.push(path);
 if(path==='/v1/access')data={authorized:true,institutions:[{id:a,name:'Escola A',administrator:true,student:false},{id:b,name:'Escola B',administrator:false,student:true}]};
 else if(path==='/v1/classes'){assert.equal(inst,a);data={items:[]};}
 else if(path==='/v1/overview')data={stats:{}};
 else if(path==='/v1/students')data={items:[{id:stud,display_name:'Estudante fictício'}]};
 else if(path==='/v1/enrollments')data={items:[{student_id:stud,class_id:'turma'}]};
 else if(path==='/v1/student-directory')data={items:[{id:user,display_name:'Conta fictícia',email:'student@example.invalid'}]};
 else if(path==='/v1/student-accounts'&&req.method()==='POST'){assert.deepEqual(req.postDataJSON(),{student_id:stud,user_id:user,confirmed:true});linked=true;status=201;data={item:{id:link}};}
 else if(path==='/v1/student-accounts')data={items:linked?[{id:link,student_id:stud,user_id:user,active:true,student_name:'Estudante fictício',account_name:'Conta fictícia'}]:[]};
 else if(path==='/v1/student-accounts/history')data={items:linked?[{student_name:'Estudante fictício',action:'created',occurred_at:'2026-12-22T23:00:00Z'}]:[]};
 else if(path==='/v1/assignments')data={items:[{id:activity,title:'Texto da turma',lesson_title:'Aula',student_visible:published}]};
 else if(path==='/v1/assignments/visibility'){assert.equal(inst,a);assert.deepEqual(req.postDataJSON(),{assignment_id:activity,visible:true,confirmed:true});published=true;data={changed:true};}
 else if(path==='/v1/student/activities'){
  assert.equal(inst,b);
  if(studentRevoked){status=403;data={error:'Acesso negado'};}
  else data={items:[{id:activity,title:'Texto da turma',class_name:'5º B',subject:'Ciências',instructions:'Escreva uma resposta.',can_submit:!textSubmitted,submitted_at:textSubmitted?'2026-12-22T23:00:00Z':null,grade:null},{id:quiz,title:'Quiz da turma',class_name:'5º B',questions:[{prompt:'1+1=2?',type:'boolean',options:['Sim','Não']}],can_submit:!quizSubmitted,submitted_at:quizSubmitted?'2026-12-22T23:00:00Z':null,grade:null}]};
 }else if(path==='/v1/student/submissions'){
  assert.equal(inst,b);const body=req.postDataJSON();
  if(body.assignment_id===activity){assert.deepEqual(body,{assignment_id:activity,answer:'Resposta fictícia'});textSubmitted=true;}
  else{assert.deepEqual(body,{assignment_id:quiz,quiz_answers:[0]});quizSubmitted=true;}
  data={item:{id:'submitted'}};status=201;
 }
 await r.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(data)});
});
try{
 await page.goto(base);await page.locator('#classroom-app').waitFor({state:'visible'});
 await page.locator('[data-view="estudantes"]').click();
 await page.getByRole('heading',{name:'Vincular conta do estudante'}).waitFor();
 await page.getByLabel('Estudante matriculado').selectOption(stud);
 await page.getByLabel('Conta central autorizada').selectOption(user);
 await page.locator('[name=confirmed]').check();
 await page.getByRole('button',{name:'Vincular conta'}).click();
 await page.getByRole('button',{name:'Revogar acesso'}).waitFor();assert.ok(linked);
 await page.locator('[data-view=atividades]').click();
 await page.getByRole('button',{name:'Disponibilizar aos estudantes'}).click();
 await page.getByRole('button',{name:'Retirar dos estudantes'}).waitFor();assert.ok(published);
 await page.locator('#classroom-institution').selectOption(b);
 await page.getByRole('heading',{name:'Minhas atividades'}).waitFor();
 assert.equal(await page.locator('[data-view=estudantes]').isVisible(),false);
 assert.equal(await page.locator('[data-view=turmas]').isVisible(),false);
 assert.equal(await page.locator('[data-view=atribuicoes]').isVisible(),false);
 assert.equal(await page.locator('[data-view=atividades]').isVisible(),false);
 const textCard=page.locator('article').filter({has:page.getByRole('heading',{name:'Texto da turma'})});
 await textCard.getByLabel('Sua resposta').fill('Resposta fictícia');await textCard.locator('[name=confirmed]').check();
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/v1/student/submissions')&&r.request().method()==='POST'),textCard.getByRole('button',{name:'Enviar entrega'}).click()]);
 await textCard.getByText(/Entrega registrada/).waitFor();assert.ok(textSubmitted);
 const quizCard=page.locator('article').filter({has:page.getByRole('heading',{name:'Quiz da turma'})});
 await quizCard.locator('[name=q0]').selectOption('0');await quizCard.locator('[name=confirmed]').check();
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/v1/student/submissions')&&r.request().method()==='POST'),quizCard.getByRole('button',{name:'Enviar entrega'}).click()]);
 await quizCard.getByText(/Entrega registrada/).waitFor();assert.ok(quizSubmitted);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 // Wait for the hashchange-triggered authorized reload to finish before
 // changing the mocked grant; otherwise the outstanding GET may revoke the
 // session before the refresh button is clicked.
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/v1/student/activities')&&r.request().method()==='GET'&&r.status()===200),page.evaluate(()=>location.hash='turmas')]);
 await page.getByRole('heading',{name:'Minhas atividades'}).waitFor();
 await page.getByText(/Entrega registrada/).first().waitFor();
 assert.ok(studentCalls.every(path=>['/v1/student/activities','/v1/student/submissions'].includes(path)));
 studentRevoked=true;
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/v1/student/activities')&&r.status()===403),page.getByRole('button',{name:'Atualizar dados'}).click()]);
 await page.locator('#auth-gate').waitFor({state:'visible'});assert.equal(await page.locator('#classroom-app').isVisible(),false);
 console.log('Interface móvel: vínculo, aprovação, resposta textual, quiz, privacidade e revogação aprovados.');
}finally{await browser.close()}
