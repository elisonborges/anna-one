'use strict';process.env.FLOW_ISSUE_KEY='test-only-idempotency-secret-0123456789';
const test=require('node:test'),assert=require('node:assert/strict'),r=require('../reception-api'),auth=require('../auth-api');
const user={id:5,client_id:2,role:'atendente'},key='local-test-secret-not-production-42';
const p={name_mode:'optional',document_mode:'optional',triage_enabled:true},off={name_mode:'off',document_mode:'off',triage_enabled:false};
test('disabled policy preserves anonymous issue and rejects unauthorized personal data',()=>{
 assert.equal(r.prepare(off,null,null,1,2,key),null);
 assert.throws(()=>r.prepare(p,{name:'Pessoa Fictícia'},null,1,2,key),/autenticado/);
 assert.throws(()=>r.prepare(off,{name:'Pessoa Fictícia'},user,1,2,key),/desativada/);
});
test('required policy blocks missing identification and document',()=>{
 assert.throws(()=>r.prepare({...p,name_mode:'required'},null,null,1,2,key),/autenticada/);
 assert.throws(()=>r.prepare({...p,document_mode:'required'},{name:'Pessoa'},user,1,2,key),/Documento necessário/);
 assert.throws(()=>r.normalizePolicy({...off,document_mode:'optional'}),/inválida/);
});
test('document is never retained in record; HMAC isolated by unit and service',()=>{
 const a={name:'Pessoa Fictícia',socialName:'Nome Social',documentKind:'CPF',document:'000.000.000-00',triage:'cadastro'};
 const rec=r.prepare(p,a,user,1,2,key);
 assert.equal(rec.mask,'••••0000');assert.match(rec.fingerprint,/^[a-f0-9]{64}$/);
 assert.ok(!JSON.stringify(rec).includes(a.document));assert.notEqual(rec.fingerprint,r.prepare(p,a,user,3,2,key).fingerprint);assert.notEqual(rec.fingerprint,r.prepare(p,a,user,1,3,key).fingerprint);
 assert.throws(()=>r.prepare(p,{...a,triage:'diagnóstico'},user,1,2,key),/Triagem/);
});
test('possible duplicate requires explicit confirmation, audit excludes names and documents',async()=>{
 const person=r.prepare(p,{name:'Pessoa Fictícia',documentKind:'RG',document:'AB123456'},user,1,2,key);
 const calls=[],db={query:async(sql,params)=>{calls.push([sql,params]);return {rowCount:1,rows:[{}]}}};
 const ticket={journeyId:'11111111-1111-4111-8111-111111111111'},state={queue:[ticket],currents:{},noShows:[]};
 await assert.rejects(r.save(db,person,user,1,2,ticket,state),/POSSIVEL_DUPLICIDADE/);assert.equal(calls.length,1);
 await r.save(db,{...person,confirmDuplicate:true},user,1,2,ticket,state);
 const audit=calls.find(([s])=>s.includes('flow_admin_audit'));assert.ok(audit);assert.doesNotMatch(JSON.stringify(audit),/Pessoa Fictícia|AB123456|3456/);
 assert.doesNotMatch(JSON.stringify(state),/Pessoa Fictícia|AB123456/);
});
test('reception API denies another unit before fetching personal data',async()=>{
 const orig=auth.session;try{auth.session=async()=>user;const out=await r.handle({url:'/api/reception?unit=99&journey=11111111-1111-4111-8111-111111111111',method:'GET',headers:{}},{},{pool:{query:async sql=>{assert.match(sql,/flow_user_units/);return {rowCount:0}}},send:(_,status,body)=>({status,body})});assert.equal(out.status,403)}finally{auth.session=orig}
});
test('attendant cannot change reception policy',async()=>{
 const orig=auth.session;try{auth.session=async()=>user;const out=await r.handle({url:'/api/reception?unit=1&service=2',method:'POST',headers:{}},{},{pool:{query:async()=>({rowCount:1})},send:(_,status,body)=>({status,body})});assert.equal(out.status,403)}finally{auth.session=orig}
});
test('identified issue stores PII separately in the same transaction without exposing it in response',async()=>{
 const tenant=require('../tenant-api'),orig=auth.session,env=process.env.FLOW_RECEPTION_FINGERPRINT_KEY;process.env.FLOW_RECEPTION_FINGERPRINT_KEY=key;
 const queries=[];
 try{
 auth.session=async()=>user;
 const db={query:async(sql,args)=>{queries.push([sql,args]);if(sql.startsWith('SELECT u.id,u.client_id'))return {rowCount:1,rows:[{id:1,client_id:2,name:'Unidade',institution_name:'Instituição'}]};if(sql.startsWith('SELECT id,name,priority_enabled FROM flow_client_services'))return {rows:[{id:2,name:'Serviço'}]};if(sql.startsWith('SELECT revision,state'))return {rows:[{revision:0,state:{counters:{},queue:[],currents:{},history:[],completed:0,calls:0}}]};if(sql.startsWith('SELECT name_mode'))return {rows:[p]};if(sql.startsWith('SELECT code FROM'))return {rows:[]};return {rowCount:1,rows:[]}},release(){}};
 const req={url:'/api/tenant?unit=1',method:'POST',headers:{},async *[Symbol.asyncIterator](){yield JSON.stringify({type:'issue',requestId:require('node:crypto').randomUUID(),serviceId:2,reception:{name:'Pessoa Fictícia',documentKind:'RG',document:'AB123456'}})}};
 const result=await tenant(req,{},{pool:{query:async()=>({rowCount:1}),connect:async()=>db},auth:()=>false,deviceApi:{device:async()=>null},send:(_,status,body)=>({status,body})});
 assert.equal(result.status,200);assert.doesNotMatch(JSON.stringify(result),/Pessoa Fictícia|AB123456|3456/);
 assert.ok(queries.some(([s,a])=>s.startsWith('INSERT INTO flow_reception_records')&&a.includes('Pessoa Fictícia')));
 const update=queries.find(([s])=>s.startsWith('UPDATE flow_client_runtime'));assert.doesNotMatch(JSON.stringify(update),/Pessoa Fictícia|AB123456|3456/);
 assert.equal(queries.at(-1)[0],'COMMIT');
 }finally{auth.session=orig;if(env===undefined)delete process.env.FLOW_RECEPTION_FINGERPRINT_KEY;else process.env.FLOW_RECEPTION_FINGERPRINT_KEY=env}
});
