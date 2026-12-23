import {chromium} from 'playwright-core';import chrome from '@sparticuz/chromium';import fs from 'node:fs';import assert from 'node:assert/strict';
const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),js=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const token='a.'+Buffer.from(JSON.stringify({exp:Date.now()/1000+3600})).toString('base64url')+'.b';
const browser=await chromium.launch({headless:true,executablePath:await chrome.executablePath(),args:chrome.args});
for(const width of [1440,390,320]){
 const p=await browser.newPage({viewport:{width,height:900}});let errors=[],requests=[];
 p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
 const ar={id:'auth-id',aluno_id:'aluno',responsavel_id:'resp',autorizada:true,exige_conferencia:false,referencia_documental:'DOC FICTICIO',valida_de:'2027-01-01',valida_ate:'2027-12-31',policy_revision:'2'};
 await p.route('**/*',async r=>{const u=new URL(r.request().url());
  if(u.hostname==='esm.sh')return r.fulfill({contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"test"},session:{access_token:'+JSON.stringify(token)+'}}}),signOut:async()=>{}});'});
  if(u.pathname==='/reception/')return r.fulfill({contentType:'text/html',body:html});
  if(u.pathname==='/reception/app.js')return r.fulfill({contentType:'text/javascript',body:js});
  if(u.pathname.startsWith('/api/')){
    const cors={'Access-Control-Allow-Origin':'https://annaone.com.br','Access-Control-Allow-Headers':'Authorization, Content-Type, X-Organization-Id','Access-Control-Allow-Methods':'GET,POST,PATCH,OPTIONS'};
    if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:cors});
    let data={pendentes:0,confirmadas:0,emitidas:0,expiradas:0},status=200;
    const path=u.pathname,method=r.request().method(),body=r.request().postDataJSON();requests.push({path,method,body});
    if(path==='/api/context')data={organizations:[{id:'A',name:'Escola A',role:'admin',master:true}]};
    if(path==='/api/me')data={user:{nome:'Usuário teste',perfil:'admin',master:true}};
    if(path==='/api/cadastros')data={turmas:[{id:'turma',identificacao:'1A',ano_letivo:2027,turno:'Manhã'}],alunos:[{id:'aluno',nome:'Aluno fictício'}],responsaveis:[{id:'resp',nome:'Responsável fictício'}],autorizacoes:[ar]};
    if(path==='/api/autorizacoes-cadastro'&&method==='PATCH'){ar.autorizada=body.action==='approve';ar.policy_revision=String(Number(ar.policy_revision)+1);data=ar;}
    if(path==='/api/auditoria')data={items:[{entity_type:'autorizacoes_retirada',entity_id:'auth-id',action:'alteracao',reason:'seguranca',details:{revisao:2,autorizada:false},actor:'Administrador fictício',occurred_at:'2026-12-23T10:00:00Z'}],hasMore:false};
    if(path==='/api/validar'){if(body.code==='AAAAAAAAAAAA')data={aluno:'Aluno fictício',responsavel:'Responsável fictício',turma:'1A',expira_em:new Date(Date.now()+3600000).toISOString(),validavel:true,challenge:'proof-for-test'};else{data={error:'Código indisponível'};status=404}}
    if(path==='/api/confirmar'){assert.equal(body.challenge,'proof-for-test');data={ok:true}}
    return r.fulfill({status,contentType:'application/json',headers:cors,body:JSON.stringify(data)});
  }
  return r.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"></svg>'});
 });
 await p.goto('https://annaone.com.br/reception/');await p.locator('#dashboard').waitFor({state:'visible'});
 await p.locator('#btnCadastros').click();await p.getByRole('button',{name:'Revogar autorização'}).waitFor({state:'visible'});
 await p.getByLabel('Motivo da revogação').selectOption('seguranca');await p.getByRole('button',{name:'Revogar autorização'}).click();
 await p.getByRole('button',{name:'Autorizar retirada'}).waitFor({state:'visible'});assert(requests.some(r=>r.body?.action==='revoke'&&r.body.revision==='2'&&r.body.reason==='seguranca'));
 await p.getByRole('button',{name:'Revisar vínculo'}).click();assert.equal(await p.locator('#formVinculo input[name=valida_de]').inputValue(),'2027-01-01');assert.equal(await p.locator('#cadAluno').isDisabled(),true);
 await p.locator('#cancelReview').click();
 await p.locator('#btnAuditoria').click();await p.getByText('Autorização · Alteração · Segurança').waitFor({state:'visible'});
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await p.locator('#btnPortaria').click();await p.locator('#lookupCode').fill('AAAAAAAAAAAA');await p.locator('#lookup button').click();await p.locator('#confirm').waitFor({state:'visible'});
 assert.equal(await p.locator('#fields').innerText().then(x=>x.includes('Motivo')),false);
 await p.locator('#lookupCode').fill('BBBBBBBBBBBB');assert.equal(await p.locator('#confirm').isVisible(),false);await p.locator('#lookup button').click();await p.locator('#message').filter({hasText:'Código indisponível'}).waitFor({state:'visible'});assert.equal(await p.locator('#fields').innerText(),'');
 await p.locator('#lookupCode').fill('AAAAAAAAAAAA');await p.locator('#lookup button').click();await p.locator('#confirm').waitFor({state:'visible'});await p.locator('#checked').check();await p.locator('#confirm button').click();await p.getByText('Saída registrada com sucesso').waitFor({state:'visible'});assert.equal(await p.locator('#confirm').isVisible(),false);
 assert.deepEqual(errors,[]);console.log('PASS',width,'revisão com datas, revogação, auditoria, validação/limpeza, sem overflow');await p.close();
}
await browser.close();
