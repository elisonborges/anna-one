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
 let count=0;const fetcher=async(url,opts)=>{count++;assert.equal(opts.headers['Idempotency-Key'],'sd-email-test-'+id+'-2026-12-23');const b=JSON.parse(opts.body);assert.deepEqual(b.to,[master.email]);assert.equal(b.subject,'AnnA Service Desk — Teste de e-mail');assert.match(b.html,/não abre chamado/);assert.match(b.text,/não abre chamado/);return Response.json({id});};
 const clock=()=>new Date('2026-12-23T04:00:00Z');
 assert.equal((await sendEmailDiagnostic({...master,master:false},config,fetcher,clock)).status,'forbidden');assert.equal(count,0);
 assert.equal((await sendEmailDiagnostic(master,config,fetcher,clock)).status,'sent');assert.equal((await sendEmailDiagnostic(master,config,fetcher,clock)).status,'sent');assert.equal(count,2);
});
