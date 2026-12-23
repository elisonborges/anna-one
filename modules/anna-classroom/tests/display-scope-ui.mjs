import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
const base='http://127.0.0.1:8080/public/',a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',c='10000000-0000-4000-8000-000000000003',d='10000000-0000-4000-8000-000000000004',cl='20000000-0000-4000-8000-000000000001',activity='30000000-0000-4000-8000-000000000001',channel='40000000-0000-4000-8000-000000000001',screen='50000000-0000-4000-8000-000000000001';
const page=await browser.newPage({viewport:{width:390,height:844}});let enabled=false,notice=null;
await page.route('https://esm.sh/**',r=>r.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"synthetic"},session:{access_token:"test.local.session"}}}),signOut:async()=>({})});'}));
await page.route('https://annaone.com.br/assets/**',r=>r.fulfill({contentType:'application/javascript',body:''}));
page.on('dialog',x=>x.accept());
await page.route('https://anna-classroom-api.onrender.com/**',async r=>{
 const req=r.request(),path=new URL(req.url()).pathname,inst=req.headers()['x-institution-id'];
 const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-institution-id,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
 if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
 let status=200,data={items:[]};
 if(path==='/v1/access')data={authorized:true,institutions:[{id:a,name:'Master',administrator:true,student:false},{id:b,name:'Admin',administrator:true,student:false},{id:c,name:'Docente',administrator:false,student:false},{id:d,name:'Estudante',administrator:false,student:true}]};
 else if(path==='/v1/overview')data={stats:{}};
 else if(path==='/v1/display/policy'){assert.equal(inst,a);enabled=req.postDataJSON().enabled;data={enabled};}
 else if(path==='/v1/display/revoke'){assert.equal(inst,a);assert.equal(req.postDataJSON().id,notice.id);notice.status='revoked';notice.revoked_at=new Date().toISOString();data={revoked:true};}
 else if(path==='/v1/display'&&req.method()==='POST'){
  assert.equal(inst,a);const body=req.postDataJSON();assert.equal(body.class_id,cl);assert.equal(body.assignment_id,activity);assert.equal(body.template,'avaliacoes');assert.equal(body.channel_id,channel);assert.equal(body.screen_id,screen);assert.equal(body.confirmed,true);assert.equal(body.starts_at,'2027-01-20T08:00-03:00');
  assert.deepEqual(Object.keys(body).sort(),['assignment_id','channel_id','class_id','confirmed','ends_at','event_date','event_time','id','screen_id','starts_at','template'].sort());
  notice={...body,class_name:'5º A',status:'scheduled'};data={item:{id:notice.id}};status=201;
 }else if(path==='/v1/display'){assert.ok([a,b].includes(inst));data={master:inst===a,module_enabled:true,enabled:inst===a&&enabled,classes:[{id:cl,name:'5º A',school_year:2027}],activities:[{id:activity,title:'Atividade fictícia',class_id:cl,class_name:'5º A'}],notices:inst===a&&notice?[notice]:[]};}
 await r.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(data)});
});
try{
 await page.goto(base);await page.locator('#classroom-app').waitFor({state:'visible'});
 await page.locator('[data-view=telas]').click();await page.getByText('Integração desabilitada.',{exact:false}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Confirmar e programar'}).count(),0);
 await page.getByRole('button',{name:'Habilitar integração',exact:true}).click();
 await page.getByLabel('Modelo institucional').selectOption('avaliacoes');
 await page.getByLabel('Turma (opcional para aviso institucional)').selectOption(cl);
 await page.getByLabel('Atividade liberada (opcional)').selectOption(activity);
 const link='https://agenda.annaone.com.br/display/?institution_id='+a+'&channel_id='+channel+'&screen_id='+screen;
 await page.getByLabel('Link de agendamento do Display (opcional)').fill(link);
 await page.getByLabel('Data do evento').fill('2027-01-20'); // blur imports the scoped identifiers
 assert.equal(await page.getByLabel('ID do canal').inputValue(),channel);
 assert.equal(await page.getByLabel('ID da tela').inputValue(),screen);
 await page.getByLabel('Horário do evento (opcional)').fill('08:30');
 await page.getByLabel('Exibir a partir de (Brasília)').fill('2027-01-20T08:00');
 await page.getByLabel('Encerrar exibição (Brasília)').fill('2027-01-20T10:00');
 await page.getByLabel('Confirmo a divulgação institucional, sem dados pessoais, na tela selecionada.').check();
 await page.getByRole('button',{name:'Confirmar e programar'}).click();
 await page.getByText(/Programado/).waitFor();assert.equal(notice.template,'avaliacoes');
 await page.getByRole('button',{name:'Retirar aviso'}).click();await page.getByText(/Retirado/).waitFor();
 await page.locator('#classroom-institution').selectOption(b);
 await page.getByText('Integração desabilitada.',{exact:false}).waitFor();assert.equal(await page.getByRole('button',{name:'Habilitar integração',exact:true}).count(),0);
 await page.locator('#classroom-institution').selectOption(c);
 await page.locator('[data-view=telas]').waitFor({state:'hidden'});
 await page.locator('#classroom-institution').selectOption(d);
 await page.locator('[data-view=minhas-atividades]').waitFor({state:'visible'});
 assert.equal(await page.locator('[data-view=telas]').isVisible(),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 console.log('Interface móvel: integração Master, escopo, importação de IDs, prévia, publicação e retirada aprovados.');
}finally{await browser.close()}
