'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {sendTicketConfirmation,sendEmailDiagnostic,emailConfigured}=require('./ticket-email.cjs');
const id='11111111-1111-4111-8111-111111111111',master={status:200,master:true,centralId:id,email:'fixture@example.invalid'},config={RESEND_API_KEY:'fixture-key'};
test('Service Desk sender and official URL persisted; no configured secret means no delivery',async()=>{
 let count=0;const fetcher=async(url,opts)=>{count++;const b=JSON.parse(opts.body);assert.equal(url,'https://api.resend.com/emails');assert.equal(b.from,'AnnA Service Desk <servicedesk@annaone.com.br>');assert.match(b.html,/https:\/\/annaone.com.br\/service-desk\//);assert.match(b.subject,/Chamado TESTE-X registrado/);return Response.json({id});};
 assert.equal(emailConfigured({}),false);assert.deepEqual(await sendTicketConfirmation({to:master.email,protocol:'TESTE-X',title:'Teste',config:{},fetcher}),{status:'not_configured'});assert.equal(count,0);
 assert.deepEqual(await sendTicketConfirmation({to:master.email,protocol:'TESTE-X',title:'Teste',config,fetcher}),{status:'sent',message_id:id});
});
test('diagnóstico Master envia somente ao email central, sem novo chamado e chave idempotente diária',async()=>{
 let count=0;const fetcher=async(url,opts)=>{count++;assert.equal(opts.headers['Idempotency-Key'],'sd-email-test-'+id+'-2026-12-23');const b=JSON.parse(opts.body);assert.deepEqual(b.to,[master.email]);assert.equal(b.subject,'AnnA Service Desk — Teste de e-mail');assert.match(b.html,/não abre chamado/);assert.match(b.text,/não abre chamado/);assert.ok(!b.html.includes('chamado.html?protocolo='));return Response.json({id});};
 const clock=()=>new Date('2026-12-23T04:00:00Z');
 assert.equal((await sendEmailDiagnostic({...master,master:false},config,fetcher,clock)).status,'forbidden');assert.equal(count,0);
 assert.equal((await sendEmailDiagnostic(master,config,fetcher,clock)).status,'sent');assert.equal((await sendEmailDiagnostic(master,config,fetcher,clock)).status,'sent');assert.equal(count,2);
});

test('mensagens do ciclo: assunto por etapa, protocolo, link oficial, mensagem pública escapada e chave única',async()=>{
 const {sendLifecycleEmail}=require('./ticket-email.cjs');
 for(const [kind,label] of Object.entries({created:'registrado',assigned:'encaminhado',in_progress:'atendimento',pending:'pendente',resolved:'resolvido',closed:'encerrado',open:'reaberto'})){
  const fetcher=async(url,opts)=>{const body=JSON.parse(opts.body);assert.equal(opts.headers['Idempotency-Key'],'sd-lifecycle-'+id);assert.deepEqual(body.to,[master.email]);assert.match(body.subject,new RegExp(label,'i'));assert.match(body.subject,/TEST-123/);assert.match(body.html,/annaone.com.br\/service-desk\/chamado.html\?protocolo=TEST-123/);assert.match(body.html,/Ver atualização do chamado/);assert.ok(!body.html.includes('<script>'));if(kind==='closed')assert.match(body.text,/avaliar/);return Response.json({id});};
  assert.equal((await sendLifecycleEmail({to:master.email,protocol:'TEST-123',kind,publicMessage:'<script>alert(1)</script>',eventId:id,config,fetcher})).status,'sent');
 }
});
test('envio usa exclusivamente identidade central atual com acesso vigente; falha não repete evento',async()=>{
 const {deliverLifecycle}=require('./lifecycle-email.cjs');let sends=0,claimed=false,results=[];
 const event={id,central_id:id,institution_id:id,protocol:'TEST-123',kind:'closed',message:'Solução',attempt:1,branding:{clientName:'Organização fictícia'}};
 const client={query:async(sql,params)=>{if(sql.includes('lifecycle_delivery_v16')){const next=claimed?null:event;claimed=true;return {rows:[{event:next}]};}if(sql.includes('email_attempt_prepare_v16'))return {rows:[{ok:true}]};if(sql.includes('email_attempt_finish_v16'))results.push(params);return {rows:[]};}};
 const send=async opts=>{sends++;assert.equal(opts.to,'fresh@example.invalid');return {status:'sent',message_id:id};};
 assert.equal(await deliverLifecycle(client,id,id,id,config,async()=>({master:false,scopes:[{id:'wrong'}],email:'revoked@example.invalid'}),send),'recipient_unavailable');assert.equal(sends,0);assert.equal(results[0][3],'recipient_unavailable');
 claimed=false;assert.equal(await deliverLifecycle(client,id,id,id,config,async()=>({master:false,scopes:[{id}],email:'fresh@example.invalid'}),send),'sent');assert.equal(sends,1);
 assert.equal(await deliverLifecycle(client,id,id,id,config,async()=>({master:true,email:'fresh@example.invalid'}),send),'disabled_or_unavailable');assert.equal(sends,1);
});

test('institutional branding stays within template and sender remains official; test messages clearly labelled',async()=>{
 const {sendLifecycleEmail}=require('./ticket-email.cjs');const fetcher=async(url,opts)=>{const b=JSON.parse(opts.body);assert.equal(b.from,'AnnA Service Desk <servicedesk@annaone.com.br>');assert.match(b.subject,/HOMOLOGAÇÃO/);assert.match(b.html,/Escola &amp; Exemplo/);assert.match(b.text,/Equipe da escola/);assert.match(b.html,/https:\/\/example.invalid\/logo.png/);assert.equal(opts.headers['Idempotency-Key'],'sd-lifecycle-'+id+'-2');assert.deepEqual(b.tags,[{name:'sd_event',value:id},{name:'sd_attempt',value:'2'}]);return Response.json({id});};
 assert.equal((await sendLifecycleEmail({to:master.email,protocol:'AO-26-000001',kind:'pending',eventId:id,attempt:2,isTest:true,brandingOverride:{clientName:'Escola & Exemplo',signature:'Equipe da escola',logoUrl:'https://example.invalid/logo.png',sender:'forged@invalid.example'},config,fetcher})).status,'sent');
});
