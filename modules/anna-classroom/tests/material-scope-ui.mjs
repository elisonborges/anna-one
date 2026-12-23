import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}:{})});
const base='http://127.0.0.1:8080/public/',a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',c='10000000-0000-4000-8000-000000000003',classId='20000000-0000-4000-8000-000000000001',assignment='30000000-0000-4000-8000-000000000001',id='40000000-0000-4000-8000-000000000001';
const page=await browser.newPage({viewport:{width:390,height:844}});
let material=null,studentRoutes=[];
await page.route('https://esm.sh/**',r=>r.fulfill({contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"synthetic"},session:{access_token:"test.local.session"}}}),signOut:async()=>({})});'}));
await page.route('https://annaone.com.br/assets/**',r=>r.fulfill({contentType:'application/javascript',body:''}));
page.on('dialog',d=>d.accept());
await page.route('https://anna-classroom-api.onrender.com/**',async r=>{
 const req=r.request(),u=new URL(req.url()),path=u.pathname,inst=req.headers()['x-institution-id'];
 const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-institution-id,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
 if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
 let status=200,data={items:[]};
 if(inst===c)studentRoutes.push(path);
 if(path==='/v1/access')data={authorized:true,institutions:[{id:b,name:'Escola professor',administrator:false,student:false},{id:a,name:'Escola administração',administrator:true,student:false},{id:c,name:'Escola estudante',administrator:false,student:true}]};
 else if(path==='/v1/classes')data={items:[{id:classId,name:'5º A',school_year:2027}]};
 else if(path==='/v1/teaching-assignments')data={items:[{id:assignment,class_id:classId,class_name:'5º A',school_year:2027,subject:'Ciências',active:true}]};
 else if(path==='/v1/overview')data={stats:{}};
 else if(path==='/v1/materials'&&req.method()==='POST'){
  const d=req.postDataJSON();assert.equal(inst,b);assert.equal(d.teaching_assignment_id,assignment);assert.equal(d.url,'https://example.invalid/livro.pdf');assert.equal(d.expected_version,material?.version??0);
  material={...d,id,state:'draft',version:(material?.version??0)+1,class_name:'5º A',subject:'Ciências'};status=material.version===1?201:200;data={item:{id}};
 }else if(path==='/v1/materials/action'){
  const d=req.postDataJSON();assert.equal(d.expected_version,material.version);assert.equal(d.confirmed,true);
  if(d.action==='submit'){assert.equal(inst,b);material.state='pending';}
  else if(d.action==='publish'){assert.equal(inst,a);material.state='published';}
  else if(d.action==='withdraw'){assert.equal(inst,a);material.state='withdrawn';}
  else throw Error('unexpected transition');
  data={version:++material.version};
 }else if(path==='/v1/materials/history')data={items:[{action:'published',version:4,title:material.title,description:material.description,url:material.url,occurred_at:'2026-12-22T23:30:00Z'}]};
 else if(path==='/v1/materials'||path==='/v1/student/materials'){
  const student=path.includes('/student/');if(student)assert.equal(inst,c);
  const visible=material&&(!student||material.state==='published')&&(!u.searchParams.get('q')||material.title.includes(u.searchParams.get('q')));
  data={items:visible?[material]:[],has_more:false};
 }
 await r.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(data)});
});
try{
 await page.goto(base);await page.locator('#classroom-app').waitFor({state:'visible'});
 await page.locator('[data-view=biblioteca]').click();
 await page.locator('[name=scope_id]').selectOption(assignment);
 await page.locator('[name=kind]').selectOption('ebook');
 await page.getByLabel('Título do material',{exact:true}).fill('Leitura complementar');
 await page.getByLabel('Texto ou descrição',{exact:true}).fill('Material fictício');
 await page.getByLabel('Endereço HTTPS').fill('https://example.invalid/livro.pdf');
 await page.getByRole('button',{name:'Salvar rascunho'}).click();
 await page.getByText('Leitura complementar',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Editar',exact:true}).click();
 await page.getByLabel('Título do material',{exact:true}).fill('Leitura revisada');
 await page.getByRole('button',{name:'Salvar alterações'}).click();
 await page.getByText('Leitura revisada',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Publicar',exact:true}).count(),0);
 await page.getByRole('button',{name:'Enviar à administração'}).click();
 await page.getByText(/Aguardando liberação/).waitFor();assert.equal(material.state,'pending');
 await page.locator('#classroom-institution').selectOption(a);
 await page.getByRole('button',{name:'Publicar',exact:true}).click();
 await page.getByText(/· Publicado/).waitFor();assert.equal(material.state,'published');
 await page.getByRole('button',{name:'Histórico',exact:true}).click();await page.getByText('Histórico preservado').waitFor();
 await page.locator('#classroom-institution').selectOption(c);
 await page.locator('[data-view=meus-materiais]').waitFor({state:'visible'});
 assert.equal(await page.locator('[data-view=biblioteca]').isVisible(),false);
 await page.locator('[data-view=meus-materiais]').click();
 await page.getByText('Leitura revisada',{exact:true}).waitFor();
 const link=page.getByRole('link',{name:'Abrir material ↗'});
 assert.equal(await link.getAttribute('rel'),'noopener noreferrer');assert.equal(await link.getAttribute('href'),'https://example.invalid/livro.pdf');
 assert.equal(await page.getByRole('button',{name:'Histórico',exact:true}).count(),0);
 await page.getByLabel('Pesquisar materiais').fill('inexistente');await page.getByRole('button',{name:'Pesquisar',exact:true}).click();await page.getByText('Nenhum material encontrado.').waitFor();
 assert.ok(studentRoutes.every(x=>['/v1/student/activities','/v1/student/materials'].includes(x)));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 console.log('Biblioteca móvel: edição docente, publicação administrativa, histórico, busca e acesso estudante aprovados.');
}finally{await browser.close()}
