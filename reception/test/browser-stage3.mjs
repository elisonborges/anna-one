import {chromium} from 'playwright-core';import chrome from '@sparticuz/chromium';import fs from 'node:fs';import assert from 'node:assert/strict';
const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),js=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const token='a.'+Buffer.from(JSON.stringify({exp:Date.now()/1000+3600})).toString('base64url')+'.b';
const browser=await chromium.launch({headless:true,executablePath:await chrome.executablePath(),args:chrome.args});
for(const width of [1440,390,320]){
 const p=await browser.newPage({viewport:{width,height:900}});let err=[],requests=[];p.on('pageerror',e=>err.push(e.message));p.on('dialog',d=>d.accept());
 let settings={enabled:false,minutes:15,revision:0},reviews=[{id:'r1',aluno:'Aluno fictício',responsavel:'Responsável fictício',status:'pendente',operational_status:'pendente',mine:false,motivo:'Teste',created_at:'2026-12-23T10:00:00Z'}],incidents=[],history=[{id:'h1',aluno:'Aluno fictício',responsavel:'Responsável fictício',status:'pendente',status_operacional:'pendente',criada_em:'2026-12-23T10:00:00Z'}];
 await p.route('**/*',async route=>{const u=new URL(route.request().url()),path=u.pathname,method=route.request().method();
 if(u.hostname==='esm.sh')return route.fulfill({contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:"test"},session:{access_token:'+JSON.stringify(token)+'}}}),signOut:async()=>{}});'});
 if(path==='/reception/')return route.fulfill({contentType:'text/html',body:html});
 if(path==='/reception/app.js')return route.fulfill({contentType:'text/javascript',body:js});
 if(path.startsWith('/api/')){
 const cors={'Access-Control-Allow-Origin':'https://annaone.com.br','Access-Control-Allow-Headers':'Authorization, Content-Type, X-Organization-Id','Access-Control-Allow-Methods':'GET,POST,PATCH,OPTIONS'};
 if(method==='OPTIONS')return route.fulfill({status:204,headers:cors});
 let data={pendentes:0,confirmadas:0,emitidas:0,expiradas:0},body=route.request().postDataJSON();requests.push({path,method,body});
 if(path==='/api/context')data={organizations:[{id:'A',name:'Escola A',role:'admin',master:true}]};
 if(path==='/api/me')data={user:{nome:'Usuário teste',perfil:'admin',master:true}};
 if(path==='/api/conferencias'&&method==='GET')data={settings,items:reviews};
 if(path==='/api/conferencias/config'&&method==='PATCH'){settings={enabled:body.enabled,minutes:body.minutes,revision:1};data={ok:true}}
 if(path==='/api/conferencias/r1'&&method==='PATCH'){reviews[0].status=reviews[0].operational_status=body.action==='approve'?'aprovada':'cancelada';data={ok:true}}
 if(path==='/api/conferencias/r1/eventos')data=[{action:'aprovada',actor:'Admin fictício',created_at:'2026-12-23T10:00:00Z'}];
 if(path==='/api/validar')data={aluno:'Aluno fictício',responsavel:'Responsável fictício',turma:'1A',expira_em:new Date(Date.now()+3600000).toISOString(),validavel:true,challenge:'proof-for-test'};
 if(path==='/api/ocorrencias'&&method==='POST'){incidents.unshift({id:'o'+(incidents.length+1),category:body.category,blocked:!!body.challenge,actor:'Admin fictício',created_at:'2026-12-23T10:00:00Z'});data={ok:true}}
 if(path==='/api/ocorrencias'&&method==='GET')data={items:incidents,hasMore:false};
 if(path==='/api/ocorrencias/o1/resolver'){incidents.find(x=>x.id==='o1').resolution=body.reason;data={ok:true}}
 if(path==='/api/historico')data=history;
 if(path==='/api/liberacoes/h1/cancelar'){history[0].status=history[0].status_operacional='cancelada';data={ok:true}}
 return route.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify(data)});
 }
 return route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"></svg>'});
 });
 await p.goto('https://annaone.com.br/reception/');await p.locator('#dashboard').waitFor({state:'visible'});
 await p.locator('#btnConferencias').click();await p.getByText('Novas conferências adicionais desativadas nesta organização.').waitFor({state:'visible'});
 await p.locator('#reviewConfig summary').click();await p.locator('#reviewEnabled').check();await p.locator('#reviewConfigForm button').click();await p.getByText('Conferência adicional habilitada nesta organização.').waitFor({state:'visible'});
 await p.getByLabel('Identidade conferida',{exact:true}).check();await p.getByLabel('Documentação conferida',{exact:true}).check();await p.getByRole('button',{name:'Aprovar',exact:true}).click();
 await p.getByText(/Aprovada · Solicitada/).waitFor({state:'visible'});assert(requests.some(x=>x.body?.identidade===true&&x.body?.documentacao===true));
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await p.locator('#btnPortaria').click();await p.locator('#lookupCode').fill('AAAAAAAAAAAA');await p.locator('#lookup button').click();await p.locator('#linkedIncident').waitFor({state:'visible'});await p.locator('#linkedCategory').selectOption('identidade_divergente');await p.getByRole('button',{name:'Registrar e cancelar saída'}).click();await p.getByText('Ocorrência registrada e liberação cancelada.').waitFor({state:'visible'});
 assert(requests.some(x=>x.body?.challenge==='proof-for-test'&&x.body?.category==='identidade_divergente'));assert.equal(await p.locator('#detail').isVisible(),false);
 await p.locator('#btnHistorico').click();await p.getByRole('button',{name:'Cancelar liberação'}).waitFor({state:'visible'});await p.getByLabel('Motivo do cancelamento',{exact:true}).selectOption('desistencia');await p.getByRole('button',{name:'Cancelar liberação'}).click();await p.getByText(/Cancelada ·/).waitFor({state:'visible'});
 await p.locator('#btnOcorrencias').click();await p.locator('#incidentList').getByText('Identidade divergente',{exact:true}).waitFor({state:'visible'});await p.getByLabel('Encaminhamento da ocorrência').selectOption('encaminhada_administracao');await p.getByRole('button',{name:'Resolver ocorrência'}).click();await p.getByText(/Resolvida:/).waitFor({state:'visible'});
 await p.locator('#incidentCategory').selectOption('falha_operacional');await p.getByRole('button',{name:'Registrar ocorrência',exact:true}).click();await p.getByText('Ocorrência registrada sem vínculo.').waitFor({state:'visible'});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.deepEqual(err,[]);console.log('PASS',width,'configuração, aprovação, ocorrência vinculada, cancelamento e resolução; sem overflow');await p.close();
}
await browser.close();
