import {chromium} from 'playwright-core';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),js=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const token='a.'+Buffer.from(JSON.stringify({exp:Date.now()/1000+3600})).toString('base64url')+'.b';
const chromiumPath=process.env.CHROMIUM_PATH;const packaged=chromiumPath?null:(await import('@sparticuz/chromium')).default;const browser=await chromium.launch({headless:true,executablePath:chromiumPath||await packaged.executablePath(),args:packaged?packaged.args:['--no-sandbox','--disable-dev-shm-usage']});
try{
for(const width of [1440,768,390,320]){
 const p=await browser.newPage({viewport:{width,height:900}});const errors=[],requests=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
 const policies=[{kind:'flow',enabled:false,available:false,revision:0},{kind:'display',enabled:false,available:false,revision:0}];const flow=[],display=[];
 await p.route('**/*',async route=>{const u=new URL(route.request().url()),path=u.pathname,method=route.request().method();
  if(u.hostname==='esm.sh')return route.fulfill({contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"test"},session:{access_token:'+JSON.stringify(token)+'}}}),signOut:async()=>{}});'});
  if(path==='/reception/')return route.fulfill({contentType:'text/html',body:html});
  if(path==='/reception/app.js')return route.fulfill({contentType:'text/javascript',body:js});
  if(path.startsWith('/api/')){
    const cors={'Access-Control-Allow-Origin':'https://annaone.com.br','Access-Control-Allow-Headers':'Authorization, Content-Type, X-Organization-Id','Access-Control-Allow-Methods':'GET,POST,PATCH,OPTIONS'};
    if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const body=route.request().postDataJSON();requests.push({path,method,body});
    let data={pendentes:0,confirmadas:0,emitidas:0,expiradas:0};
    if(path==='/api/context')data={organizations:[{id:'A',name:'Escola fictícia',role:'admin',master:true}]};
    if(path==='/api/me')data={user:{nome:'Administrador fictício',perfil:'admin',master:true}};
    if(path==='/api/alunos')data=[{id:'a',nome:'Aluno Alpha fictício',turma:'1A'},{id:'b',nome:'Aluno Beta fictício',turma:'2B'}];
    if(path.startsWith('/api/responsaveis/'))data=[{id:'r',nome:'Responsável fictício',disponivel:true,exige_conferencia:false}];
    if(path==='/api/liberacoes'&&method==='POST'){await new Promise(r=>setTimeout(r,350));data={id:'rel',code:'ABCDEF123456',expira_em:'2027-01-01T13:00:00Z'}}
    if(path==='/api/validar')data={aluno:'Aluno Beta fictício',responsavel:'Responsável fictício',turma:'2B',expira_em:'2027-01-01T13:00:00Z',validavel:true,challenge:'proof-test'};
    if(path==='/api/confirmar')data={ok:true};
    if(path==='/api/integracoes')data={master:true,manager:true,policies,flow,display};
    if(path==='/api/integracoes/politica'){const x=policies.find(x=>x.kind===body.kind);x.enabled=x.available=body.enabled;x.revision++;data={ok:true}}
    if(path==='/api/integracoes/flow-unidades')data={items:[{id:'1',name:'Unidade fictícia'}]};
    if(path==='/api/integracoes/flow'&&method==='POST'){flow.push({...body,status:'pending',mine:true,created_at:'2027-01-01T12:00:00Z'});data={ok:true}}
    if(path==='/api/integracoes/display-telas')data={items:[{channel_id:'canal',screen_id:'tela',channel_name:'Canal fictício',screen_name:'Tela fictícia'}]};
    if(path==='/api/integracoes/display'&&method==='POST'){display.push({...body,status:'scheduled'});data={ok:true}}
    return route.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify(data)});
  }
  return route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"></svg>'});
 });
 await p.goto('https://annaone.com.br/reception/');await p.locator('#dashboard').waitFor({state:'visible'});
 const checkWidth=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow '+width);
 await checkWidth();assert.match(await p.locator('#user').innerText(),/Master/);
 await p.locator('#btnApoio').click();await p.locator('#search').fill('aluno');await p.getByRole('button',{name:/Aluno Alpha/}).click();await p.locator('#issue').waitFor({state:'visible'});
 await p.locator('#motivo').fill('Motivo de Alpha');await p.locator('#presencial').check();
 await p.locator('#search').fill('outro');await p.getByRole('button',{name:/Aluno Beta/}).click();await p.locator('#issue').waitFor({state:'visible'});
 assert.equal(await p.locator('#motivo').inputValue(),'');assert.equal(await p.locator('#presencial').isChecked(),false);
 await p.locator('#motivo').fill('Motivo de Beta');await p.locator('#presencial').check();await p.locator('#issueButton').click();await p.locator('#search').waitFor({state:'visible'});
 assert.equal(await p.locator('#search').isDisabled(),true);await p.locator('#btnPortaria').click();assert.equal(await p.locator('#apoio').isVisible(),true);
 await p.locator('#receipt').waitFor({state:'visible'});assert.equal(await p.locator('#code').innerText(),'ABCDEF123456');assert.match(await p.locator('#receiptExpiry').innerText(),/01\/01\/2027/);
 assert.equal(requests.filter(x=>x.path==='/api/liberacoes').length,1);assert.equal(requests.find(x=>x.path==='/api/liberacoes').body.aluno_id,'b');
 await p.emulateMedia({media:'print'});await p.evaluate(()=>{window.print=()=>{window.printProbe={code:getComputedStyle(document.querySelector('#receipt')).display,login:getComputedStyle(document.querySelector('#loginBox')).display,search:getComputedStyle(document.querySelector('#apoio>label')).display,buttons:getComputedStyle(document.querySelector('#receipt .receipt-actions')).display}}});await p.locator('#printReceipt').evaluate(el=>el.click());const print=await p.evaluate(()=>window.printProbe);assert.equal(print.code,'block');assert.equal(print.login,'none');assert.equal(print.search,'none');assert.equal(print.buttons,'none');await p.emulateMedia({media:'screen'});await checkWidth();
 await p.locator('#btnPortaria').click();assert.equal(await p.locator('#code').textContent(),'');await p.locator('#lookupCode').fill('ABCDEF123456');await p.locator('#lookup button').click();await p.locator('#confirm').waitFor({state:'visible'});await p.locator('#checked').check();await p.locator('#btnResumo').click();await p.locator('#btnPortaria').click();assert.equal(await p.locator('#lookupCode').inputValue(),'');assert.equal(await p.locator('#checked').isChecked(),false);assert.equal(await p.locator('#fields').textContent(),'');
 await p.locator('#lookupCode').fill('ABCDEF123456');await p.locator('#lookup button').click();await p.locator('#confirm').waitFor({state:'visible'});await p.locator('#checked').check();await p.locator('#confirm button').click();await p.getByText('Saída registrada com sucesso').waitFor();assert.equal(requests.find(x=>x.path==='/api/confirmar').body.challenge,'proof-test');
 await p.locator('#btnIntegracoes').click();await p.getByText('Desativada',{exact:true}).first().waitFor();await checkWidth();
 await p.locator('#integrationPolicies article').first().getByRole('button',{name:'Habilitar'}).click();await p.locator('#flowIntegration').waitFor({state:'visible'});await p.locator('#flowIntegration summary').click();await p.locator('#loadFlowUnits').click();await p.locator('#flowSend').waitFor({state:'visible'});await p.locator('#flowSend button').click();await p.getByText('Encaminhamento enviado à caixa Flow. Não foi emitida senha.').waitFor();assert.equal(requests.find(x=>x.path==='/api/integracoes/flow').body.unit_id,'1');
 await p.locator('#integrationPolicies article').nth(1).getByRole('button',{name:'Habilitar'}).click();await p.locator('#displayIntegration').waitFor({state:'visible'});await p.locator('#displayIntegration summary').click();await p.locator('#loadDisplayTargets').click();await p.locator('#displaySend').waitFor({state:'visible'});await p.locator('#displayStarts').fill('2027-01-01T09:00');await p.locator('#displayEnds').fill('2027-01-01T10:00');await p.locator('#displayConfirmed').check();await p.locator('#displaySend button').click();await p.getByText('Aviso programado. Exibição depende da tela vinculada e autorizada.').waitFor();assert.equal(requests.find(x=>x.path==='/api/integracoes/display').body.starts_at,'2027-01-01T09:00-03:00');await checkWidth();assert.deepEqual(errors,[]);
 console.log('PASS',width,'troca de aluno limpa conferência; emissão única; impressão mínima; portaria; Flow e Display; sem overflow.');await p.close();
}
}finally{await browser.close()}
