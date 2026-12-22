import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
const base='http://127.0.0.1:8080/public/',a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',c='10000000-0000-4000-8000-000000000003',activity='20000000-0000-4000-8000-000000000001',submission='30000000-0000-4000-8000-000000000001';
const page=await browser.newPage({viewport:{width:390,height:844}});
let state='unreviewed',version=0,criteria=[{label:'Desempenho na atividade',max_points:100}],scores=null,feedback=null,grade=null;
const studentRoutes=[];
await page.route('https://esm.sh/**',r=>r.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"synthetic"},session:{access_token:"test.local.session"}}}),signOut:async()=>({})});'}));
await page.route('https://annaone.com.br/assets/**',r=>r.fulfill({contentType:'application/javascript',body:''}));
await page.route('https://anna-classroom-api.onrender.com/**',async r=>{
 const req=r.request(),path=new URL(req.url()).pathname,inst=req.headers()['x-institution-id'];
 const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-institution-id,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
 if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
 let status=200,data={items:[]};
 if(inst===c)studentRoutes.push(path);
 if(path==='/v1/access')data={authorized:true,institutions:[{id:b,name:'Escola professor',administrator:false,student:false},{id:a,name:'Escola administração',administrator:true,student:false},{id:c,name:'Escola estudante',administrator:false,student:true}]};
 else if(path==='/v1/classes'){assert.notEqual(inst,c);data={items:[]};}
 else if(path==='/v1/overview')data={stats:{}};
 else if(path==='/v1/rubrics'&&req.method()==='POST'){assert.equal(inst,b);criteria=req.postDataJSON().criteria;assert.deepEqual(criteria,[{label:'Conteúdo',max_points:60},{label:'Organização',max_points:40}]);data={changed:true};}
 else if(path==='/v1/rubrics')data={items:[{assignment_id:activity,title:'Atividade fictícia',lesson_title:'Aula',criteria,locked:version>0}]};
 else if(path==='/v1/evaluations/save'){assert.equal(inst,b);const d=req.postDataJSON();assert.equal(d.expected_version,0);assert.deepEqual(d.scores,[55,35]);scores=d.scores;feedback=d.feedback;version++;state='draft';data={version};}
 else if(path==='/v1/evaluations/action'){
  const d=req.postDataJSON();assert.equal(d.confirmed,true);
  if(d.action==='submit'){assert.equal(inst,b);assert.equal(d.expected_version,1);state='pending_release';}
  else if(d.action==='release'){assert.equal(inst,a);assert.equal(d.expected_version,2);state='released';grade=90;}
  else throw Error('unexpected action');
  version++;data={version};
 }
 else if(path==='/v1/evaluations/history')data={items:[{action:'released',version:3,grade:90,feedback,occurred_at:'2026-12-22T23:00:00Z'}]};
 else if(path==='/v1/evaluations')data={items:[{submission_id:submission,assignment_id:activity,submitted_at:'2026-12-22T23:00:00Z',student_name:'Estudante fictício',assignment_title:'Atividade fictícia',class_name:'5º A',subject:'Ciências',answer:'Resposta fictícia',official_grade:grade,official_feedback:grade===null?null:feedback,draft_grade:scores?90:null,draft_feedback:feedback,scores,criteria,state,version}]};
 else if(path==='/v1/student/activities')data={items:[]};
 else if(path==='/v1/student/receipts'){assert.equal(inst,c);data={items:[{id:submission,title:'Atividade retirada',submitted_at:'2026-12-22T23:00:00Z',grade,feedback,visible:false}]};}
 await r.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(data)});
});
try{
 await page.goto(base);await page.locator('#classroom-app').waitFor({state:'visible'});
 assert.equal(await page.locator('[data-view=correcoes]').isVisible(),true);
 assert.equal(await page.locator('[data-view=turmas]').isVisible(),false);
 await page.locator('[data-view=correcoes]').click();
 await page.locator('[name=assignment_id]').selectOption(activity);
 await page.locator('[name=criteria_text]').fill('Conteúdo | 60\nOrganização | 40');
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/v1/rubrics')&&r.request().method()==='POST'),page.getByRole('button',{name:'Salvar critérios'}).click()]);
 await page.locator('[name=submission_id]').selectOption(submission);
 await page.getByLabel('Conteúdo (máx. 60)').fill('55');
 await page.getByLabel('Organização (máx. 40)').fill('35');
 await page.getByLabel('Devolutiva',{exact:true}).fill('Ótimo progresso, revise os exemplos.');
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/v1/evaluations/save')&&r.request().method()==='POST'),page.getByRole('button',{name:'Salvar correção'}).click()]);
 await page.locator('[name=action]').selectOption('submit');
 assert.equal(await page.locator('[name=action] option[value=release]').count(),0);
 await page.locator('[name=confirmed]').check();
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/v1/evaluations/action')&&r.request().method()==='POST'),page.getByRole('button',{name:'Executar ação'}).click()]);
 assert.equal(state,'pending_release');assert.equal(grade,null);
 await page.locator('#classroom-institution').selectOption(a);
 await page.locator('[name=submission_id]').selectOption(submission);
 await page.locator('[name=action]').selectOption('release');
 await page.locator('[name=confirmed]').check();
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/v1/evaluations/action')&&r.request().method()==='POST'),page.getByRole('button',{name:'Executar ação'}).click()]);
 await page.getByText('Nota oficial vigente: 90 / 100').waitFor();assert.equal(grade,90);
 await page.getByRole('button',{name:'Consultar histórico'}).click();await page.getByText('Liberada · v3').waitFor();
 await page.locator('#classroom-institution').selectOption(c);
 await page.locator('[data-view=minhas-entregas]').waitFor({state:'visible'});
 assert.equal(await page.locator('[data-view=correcoes]').isVisible(),false);
 await page.locator('[data-view=minhas-entregas]').click();
 await page.getByText('Nota: 90 / 100').waitFor();
 assert.equal(await page.getByText('Atividade retirada',{exact:true}).count(),1);
 assert.ok(studentRoutes.every(x=>['/v1/student/activities','/v1/student/receipts'].includes(x)));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 console.log('Interface móvel: rubrica, correção docente, liberação administrativa, histórico e recibo do estudante aprovados.');
}finally{await browser.close()}
