'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),report=require('../journey-report-api'),mail=require('../report-mail'),digital=require('../digital-ticket-api'),journey=require('../journey-events'),auth=require('../auth-api');
const req=(body,method='POST',url='/api/journey-report')=>({method,url,headers:{},socket:{remoteAddress:'test'},async *[Symbol.asyncIterator](){if(body)yield JSON.stringify(body)}});
const send=(_,status,body)=>({status,body}),token=()=>crypto.randomBytes(32).toString('base64url'),jid='11111111-1111-4111-8111-111111111111',secret='report-test-secret-only-not-production-123456';
const withSecret=async fn=>{const old=process.env.FLOW_REPORT_KEY;process.env.FLOW_REPORT_KEY=secret;try{return await fn()}finally{if(old===undefined)delete process.env.FLOW_REPORT_KEY;else process.env.FLOW_REPORT_KEY=old}};
test('políticas de relatório validam prazo e desativação por padrão',()=>{
 const p={enabled:false,request_hours:24,link_minutes:30};assert.deepEqual(report.normalizePolicy(p),p);
 for(const x of [{request_hours:0},{request_hours:169},{link_minutes:61},{link_minutes:4},{enabled:'true'}])assert.throws(()=>report.normalizePolicy({...p,...x}),/inválida/)
});
test('e-mail e configuração de remetente validados; link usa HTTPS e fragmento',()=>{
 assert.equal(mail.normalizeEmail(' Pessoa@Example.test '),'pessoa@example.test');for(const e of ['a@example.test\nBcc:x@y.test','x@y','a@b..test','x@example.test,other@y.test','<a@example.test>'])assert.equal(mail.normalizeEmail(e),null);
 assert.equal(mail.config({RESEND_API_KEY:'valid_dummy_key',FLOW_REPORT_FROM:'Flow <flow@example.test>',FLOW_REPORT_PUBLIC_URL:'http://unsafe.test'}),null);
 const cfg=mail.config({RESEND_API_KEY:'valid_dummy_key',FLOW_REPORT_FROM:'Flow <flow@example.test>',FLOW_REPORT_PUBLIC_URL:'https://flow.example.test'});
 const t=token(),url=mail.link(t,cfg);assert.equal(new URL(url).hash,'#'+t);assert.equal(new URL(url).search,'');assert.equal(new URL(url).pathname,'/journey-report.html')
});
test('adaptador Resend usa idempotência e texto mínimo, sem dados do atendimento',async()=>{
 const cfg={key:'fake-test-key-not-live',from:'Flow <flow@example.test>',origin:'https://flow.example.test'},calls=[],fetcher=async(url,opts)=>{calls.push({url,opts});return {ok:true,json:async()=>({id:'mock-message'})}},id=crypto.randomUUID(),t=token();
 await mail.deliver('verification',{email:'ficticio@example.test',id,code:'12345678'},{cfg,fetcher});
 await mail.deliver('report',{email:'ficticio@example.test',id,token:t},{cfg,fetcher});
 assert.equal(calls[0].url,'https://api.resend.com/emails');assert.equal(calls[0].opts.headers['Idempotency-Key'],'anna-flow-verification/'+id);assert.equal(calls[1].opts.headers['Idempotency-Key'],'anna-flow-report/'+id);assert.match(JSON.parse(calls[0].opts.body).text,/12345678/);assert.match(JSON.parse(calls[1].opts.body).text,new RegExp(t));
 assert.doesNotMatch(calls[1].opts.body,/12345678|journeyId|A-1-001|documento/);
 await assert.rejects(mail.deliver('report',{email:'ficticio@example.test',id,token:t},{cfg,fetcher:async()=>({ok:false})}),/não confirmou/)
});
test('protocolo é criado atomicamente na conclusão digital e nunca na emissão',async()=>{
 const calls=[],db={query:async(s,p)=>{calls.push([s,p]);return {rows:[]}}},ticket={journeyId:jid,serviceId:3};
 await journey.record(db,{id:4,client_id:2},'issue',ticket,{},null);assert.equal(calls.length,1);
 await journey.record(db,{id:4,client_id:2},'finish',ticket,{},null);assert.match(calls.at(-1)[0],/flow_journey_protocols/);assert.match(calls.at(-1)[0],/FROM flow_digital_tickets WHERE journey_id=\$1 ON CONFLICT\(journey_id\) DO NOTHING/);assert.deepEqual(calls.at(-1)[1],[jid])
});
function fixture(){
 const t=token(),requestId=crypto.randomUUID(),email='ficticio@example.test',calls=[],messages=[],records=new Map(),scope={journey_id:jid,client_id:2,origin_unit_id:4,protocol_code:'FL-1234567890ABCDEF1234',code:'A-3-001',priority:'normal',created_at:new Date(Date.now()-3600000),completed_at:new Date(Date.now()-10000),request_hours:24,link_minutes:30},events=[{kind:'finish',occurred_at:scope.completed_at,institution:'Instituição',unit_name:'Unidade',service_name:'Serviço',destination_name:'Guichê'},{kind:'issue',occurred_at:scope.created_at,institution:'Instituição',unit_name:'Unidade',service_name:'Serviço',reason:'PRIVADO',actor_user_id:99}];
 const db={query:async(s,p)=>{calls.push([s,p]);
  if(s.startsWith('SELECT t.journey_id,t.client_id'))return {rowCount:p[0]===digital.hash(t)?1:0,rows:p[0]===digital.hash(t)?[scope]:[]};
  if(s.startsWith('SELECT * FROM flow_journey_report_requests')){const r=records.get(p[0]);return {rowCount:r?1:0,rows:r?[r]:[]}}
  if(s.startsWith('SELECT count(*)'))return {rows:[{total:records.size,journey_count:records.size,email_count:records.size}]};
  if(s.startsWith('INSERT INTO flow_journey_report_requests')){const e={id:p[0],journey_id:p[1],email_hash:p[2],verification_hash:p[3],created_at:new Date(),verification_expires_at:new Date(Date.now()+600000),attempts:0};records.set(p[0],e);return {rows:[{verification_expires_at:e.verification_expires_at}]}}
  if(s.startsWith('UPDATE flow_journey_report_requests SET verification_sent_at'))records.get(p[0]).verification_sent_at=new Date();
  if(s.startsWith('UPDATE flow_journey_report_requests SET attempts'))records.get(p[0]).attempts++;
  if(s.startsWith('UPDATE flow_journey_report_requests SET verified_at')){const e=records.get(p[0]);e.verified_at=new Date();e.download_hash=p[1];e.download_expires_at=new Date(Date.now()+1800000);return {rows:[{download_expires_at:e.download_expires_at}]}}
  if(s.startsWith('UPDATE flow_journey_report_requests SET report_sent_at'))records.get(p[0]).report_sent_at=new Date();
  if(s.startsWith('SELECT r.id,t.journey_id')){const r=[...records.values()].find(e=>e.download_hash===p[0]&&e.verified_at&&e.report_sent_at&&!e.revoked_at&&e.download_expires_at>new Date());return {rowCount:r?1:0,rows:r?[{id:r.id,...scope}]:[]}}
  if(s.startsWith('SELECT e.kind'))return {rows:events};
  return {rowCount:1,rows:[]}
 },release(){}};
 const pool={query:db.query,connect:async()=>db},mailer={ready:()=>true,deliver:async(kind,args)=>{messages.push({kind,...args});return true}};
 const body={ticketToken:t,requestId,email};
 return {pool,mailer,body,calls,messages,records,scope}
}
test('sem provedor não solicita e-mail nem acessa banco; sem jornada válida não envia',()=>withSecret(async()=>{
 const f=fixture(),blocked=await report.publicEndpoint(req({action:'request',...f.body}),{},{pool:{connect:async()=>{throw Error('DB indevido')}},send,mailer:{ready:()=>false}});
 assert.equal(blocked.status,503);
 const bad=await report.publicEndpoint(req({action:'request',...f.body,ticketToken:token()}),{},{pool:f.pool,send,mailer:f.mailer});assert.equal(bad.status,404);assert.equal(f.messages.length,0)
}));
test('solicitação é idempotente e não persiste e-mail nem código bruto; confirmação falha é registrada',()=>withSecret(async()=>{
 const f=fixture(),deps={pool:f.pool,send,mailer:f.mailer};const first=await report.publicEndpoint(req({action:'request',...f.body}),{},deps);assert.equal(first.status,200);assert.equal(f.messages.length,1);assert.equal(f.messages[0].kind,'verification');
 const code=f.messages[0].code;assert.match(code,/^\d{8}$/);assert.doesNotMatch(JSON.stringify(f.calls),/ficticio@example\.test/);assert.ok(!JSON.stringify(f.calls).includes('"'+code+'"'));
 const retry=await report.publicEndpoint(req({action:'request',...f.body}),{},deps);assert.equal(retry.status,200);assert.equal(f.messages.length,1);
 const wrong=code==='00000000'?'11111111':'00000000';assert.equal((await report.publicEndpoint(req({action:'verify',...f.body,code:wrong}),{},deps)).status,400);assert.equal(f.records.get(f.body.requestId).attempts,1);assert.equal(f.calls.at(-1)[0],'COMMIT');
 const wrongEmail=await report.publicEndpoint(req({action:'verify',...f.body,email:'intruso@example.test',code}),{},deps);assert.equal(wrongEmail.status,404);assert.equal(f.messages.length,1)
}));
test('somente verificação correta habilita link temporário; repetição não envia novamente; download sem PII',()=>withSecret(async()=>{
 const f=fixture(),deps={pool:f.pool,send,mailer:f.mailer};await report.publicEndpoint(req({action:'request',...f.body}),{},deps);
 const code=f.messages[0].code;const ok=await report.publicEndpoint(req({action:'verify',...f.body,code}),{},deps);assert.equal(ok.status,200);assert.equal(f.messages.length,2);assert.equal(f.messages[1].kind,'report');
 const raw=f.messages[1].token;assert.match(raw,/^[A-Za-z0-9_-]{43}$/);assert.ok(!JSON.stringify(f.calls).includes(raw));assert.ok(!JSON.stringify(ok.body).includes(raw));
 await report.publicEndpoint(req({action:'verify',...f.body,code}),{},deps);assert.equal(f.messages.length,2);
 const d=await report.publicEndpoint(req({action:'download',downloadToken:raw}),{},deps);assert.equal(d.status,200);assert.equal(d.body.protocol,f.scope.protocol_code);assert.equal(d.body.code,'A-3-001');assert.equal(d.body.timeline.length,2);assert.doesNotMatch(JSON.stringify(d.body),/PRIVADO|actor_user_id|journey_id|token_hash|ficticio@example/);
 f.records.get(f.body.requestId).revoked_at=new Date();assert.equal((await report.publicEndpoint(req({action:'download',downloadToken:raw}),{},deps)).status,404)
}));
test('cinco erros bloqueiam a verificação e não geram relatório',()=>withSecret(async()=>{
 const f=fixture(),deps={pool:f.pool,send,mailer:f.mailer};await report.publicEndpoint(req({action:'request',...f.body}),{},deps);const code=f.messages[0].code,wrong=code==='00000000'?'11111111':'00000000';
 for(let i=0;i<5;i++)assert.equal((await report.publicEndpoint(req({action:'verify',...f.body,code:wrong}),{},deps)).status,400);
 assert.equal((await report.publicEndpoint(req({action:'verify',...f.body,code}),{},deps)).status,404);assert.equal(f.records.get(f.body.requestId).attempts,5);assert.equal(f.messages.length,1)
}));
test('administrador de outra unidade e atendente não configuram relatórios',async()=>{
 const orig=auth.session,admin=auth.adminPageSession;try{auth.adminPageSession=async()=>null;auth.session=async()=>({role:'atendente',client_id:2,id:3});assert.equal((await report.settings(req(null,'GET','/api/journey-report-settings?unit=4'),{},{pool:{query:()=>{throw Error('consulta indevida')}},send})).status,403);
 auth.session=async()=>({role:'admin',client_id:2,id:3});assert.equal((await report.settings(req(null,'GET','/api/journey-report-settings?unit=99'),{},{pool:{query:async()=>({rowCount:0})},send})).status,403)
 }finally{auth.session=orig;auth.adminPageSession=admin}
});
test('jornada concluída apresenta protocolo mesmo se e-mail não configurado',async()=>{
 const old=process.env.RESEND_API_KEY;delete process.env.RESEND_API_KEY;
 try{const t=token(),db={query:async(s,p)=>{if(s.startsWith('SELECT journey_id'))return {rowCount:1,rows:[{journey_id:jid,code:'A-3-001',priority:'normal',created_at:new Date(),expires_at:new Date(Date.now()+600000)}]};if(s.startsWith('SELECT e.kind'))return {rows:[{kind:'finish',occurred_at:new Date(),institution:'Instituição',unit_name:'Unidade'}]};if(s.startsWith('SELECT p.protocol_code'))return {rowCount:1,rows:[{protocol_code:'FL-1234567890ABCDEF1234',completed_at:new Date(),report_enabled:true}]};return {rows:[]}},release(){}};
 const r=await digital.publicLookup(req({token:t},'POST','/api/digital-ticket'),{},{pool:{connect:async()=>db},send});assert.equal(r.status,200);assert.equal(r.body.protocol,'FL-1234567890ABCDEF1234');assert.equal(r.body.reportAvailable,false)
 }finally{if(old!==undefined)process.env.RESEND_API_KEY=old}
});
test('falha de envio não marca entrega e repetição usa o mesmo pedido',()=>withSecret(async()=>{
 const f=fixture(),deps={pool:f.pool,send,mailer:f.mailer};let attempts=0;const sent=[];f.mailer.deliver=async(kind,args)=>{sent.push([kind,args]);if(++attempts===1)throw Error('falha fake');return true};
 const a=await report.publicEndpoint(req({action:'request',...f.body}),{},deps);assert.equal(a.status,503);assert.equal(f.records.get(f.body.requestId).verification_sent_at,undefined);
 const b=await report.publicEndpoint(req({action:'request',...f.body}),{},deps);assert.equal(b.status,200);assert.equal(f.records.size,1);assert.equal(sent[0][1].code,sent[1][1].code)
}));
test('orçamento limita pedidos por jornada e não cria nova mensagem além do limite',()=>withSecret(async()=>{
 const f=fixture(),deps={pool:f.pool,send,mailer:f.mailer};assert.equal((await report.publicEndpoint(req({action:'request',...f.body}),{},deps)).status,200);assert.equal((await report.publicEndpoint(req({action:'request',...f.body,requestId:crypto.randomUUID()}),{},deps)).status,200);
 const third=await report.publicEndpoint(req({action:'request',...f.body,requestId:crypto.randomUUID()}),{},deps);assert.equal(third.status,429);assert.equal(f.messages.length,2);
}));
test('código vencido não libera relatório e link expirado não retorna conteúdo',()=>withSecret(async()=>{
 const f=fixture(),deps={pool:f.pool,send,mailer:f.mailer};await report.publicEndpoint(req({action:'request',...f.body}),{},deps);
 const row=f.records.get(f.body.requestId),code=f.messages[0].code;row.verification_expires_at=new Date(Date.now()-1);
 assert.equal((await report.publicEndpoint(req({action:'verify',...f.body,code}),{},deps)).status,404);assert.equal(f.messages.length,1);
 row.verification_expires_at=new Date(Date.now()+600000);await report.publicEndpoint(req({action:'verify',...f.body,code}),{},deps);
 const link=f.messages[1].token;row.download_expires_at=new Date(Date.now()-1);
 assert.equal((await report.publicEndpoint(req({action:'download',downloadToken:link}),{},deps)).status,404);
}));
