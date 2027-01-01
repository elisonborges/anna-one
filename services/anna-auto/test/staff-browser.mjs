import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const base='http://127.0.0.1:8080',browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
const unitId=crypto.randomUUID(),assignmentId=crypto.randomUUID(),intakeId=crypto.randomUUID(),labels={reception:'Recepcionista',owner:'Proprietário / administrador',mechanic:'Mecânico',cashier:'Caixa'};
try{
 for(const width of [360,390,768,1024,1440])for(const role of Object.keys(labels)){
  const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));let status='assigned',calls=0;
  await page.route('https://**/*',async r=>{
   const u=new URL(r.request().url()),headers={'access-control-allow-origin':base,'access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,POST,OPTIONS'};
   if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
   if(u.hostname==='esm.sh')return r.fulfill({status:200,headers,contentType:'application/javascript',body:'export function createAuthClient(){return {getSession:async()=>({data:{user:{id:"fixture",email:"staff@example.invalid"},session:{access_token:"x.eyJzdWIiOiJmaXh0dXJlIiwiZXhwIjo0MTAyNDQ0ODAwfQ.x"}}})}}'});
   if(!u.hostname.includes('anna-auto'))return r.abort();let data;
   if(u.pathname.endsWith('/workspace'))data={pilot:true,publicAccess:false,role,roleLabel:labels[role],unitId,unitName:'Oficina fictícia',preview:false,operationsEnabled:true,readOnly:role==='cashier',staffWrites:role!=='cashier',data:{reception:[],appointments:[],mechanics:[],cashier:[]},details:['owner','reception'].includes(role)?{unit:{id:unitId,boxes:2},customers:[],vehicles:[],appointments:[],intakes:[]}:null,inspections:[],workshop:role==='owner'?[]:null,team:role==='owner'?{staff:[],labor:[]}:null,entries:role==='mechanic'?[{assignmentId,revision:1,workshopRevision:4,status,title:'Mão de obra',code:'OS-123',orderStatus:'working'}]:role==='cashier'?[{intakeId,code:'OS-123',status:'delivered'}]:[]};
   else if(u.pathname.endsWith('/customer')){const p=r.request().postDataJSON();assert.equal(role,'reception');assert.equal(p.label,'Cliente fictício 77');assert.equal(p.unitId,unitId);calls++;data={saved:true};}
   else if(u.pathname.endsWith('/labor')){const p=r.request().postDataJSON();assert.equal(p.assignmentId,assignmentId);assert.equal(p.action,'start');calls++;status='working';data={saved:true};}
   else if(u.pathname.endsWith('/financial-draft')){assert.equal(u.searchParams.get('intake'),intakeId);calls++;data={canPost:false,financialDraft:{status:'draft_only',orderCode:'OS-123',totalCents:7500}};}
   else throw Error(u.pathname);
   return r.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto(base+'/app/auto/equipe/');await page.getByText('Área de trabalho fictícia liberada.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  if(role==='reception'){await page.getByText('Cadastrar cliente',{exact:true}).click();await page.getByLabel('Número fictício do cliente').fill('77');await page.getByRole('button',{name:'Salvar cliente'}).click();await page.getByText('Área de trabalho fictícia liberada.',{exact:true}).waitFor();assert.equal(calls,1);assert.equal(await page.getByRole('heading',{name:'Oficina e ordens de serviço'}).count(),0);}
  if(role==='owner'){await page.getByRole('heading',{name:'Oficina e ordens de serviço'}).waitFor();await page.getByRole('heading',{name:'Equipe',exact:true}).waitFor();}
  if(role==='mechanic'){await page.getByRole('button',{name:'Iniciar',exact:true}).click();await page.getByRole('button',{name:'Pausar',exact:true}).waitFor();assert.equal(calls,1);assert.equal(await page.getByText('Cadastrar cliente',{exact:true}).count(),0);}
  if(role==='cashier'){const [file]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Baixar rascunho financeiro'}).click()]);assert.equal(file.suggestedFilename(),'rascunho-OS-123.json');assert.equal(calls,1);assert.equal(await page.getByText('Cadastrar cliente',{exact:true}).count(),0);}
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(errors,[]);await page.close();console.log(role,width,'OK');
 }
}finally{await browser.close()}
