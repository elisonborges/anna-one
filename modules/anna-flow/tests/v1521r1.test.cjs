'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),api=require('../shared-desks-api'),central=require('../central-auth'),r=require('../reception-api');
const send=(_,status,body)=>({status,body});
test('guichês físicos: somente Master pode consultar e alterar configurações',async()=>{
 const orig=central.session;try{central.session=async()=>null;const pool={query:async()=>{throw Error('consulta não autorizada')}};
 for(const method of ['GET','POST'])assert.equal((await api.handle({method,url:'/api/shared-desks?client=1&center=2'},{},{pool,send})).status,403);
 }finally{central.session=orig}
});
test('posto temporário valida intervalo e horários UTC',()=>{
 assert.deepEqual(api.windowDates({}),[null,null]);
 assert.deepEqual(api.windowDates({startsAt:'2026-12-22T12:00:00.000Z',endsAt:'2026-12-22T14:00:00.000Z'}),['2026-12-22T12:00:00.000Z','2026-12-22T14:00:00.000Z']);
 assert.throws(()=>api.windowDates({startsAt:'2026-12-22T15:00:00.000Z',endsAt:'2026-12-22T14:00:00.000Z'}),/posterior/);
 assert.throws(()=>api.windowDates({startsAt:'amanhã'}),/inválido/);
});
test('recepção valida escopo de consulta e prazo sem habilitar identificação',()=>{
 const off={name_mode:'off',document_mode:'off',triage_enabled:false};
 assert.equal(r.normalizePolicy(off).view_mode,'issuer');
 assert.equal(r.normalizePolicy({...off,view_mode:'admin',retention_days:30}).retention_days,30);
 for(const p of [{view_mode:'public'},{retention_days:0},{retention_days:1.5},{retention_days:3651}])assert.throws(()=>r.normalizePolicy({...off,...p}),/inválida/);
});
const sharing=require('../center-sharing'),auth=require('../auth-api');
const user={id:5,client_id:2,role:'atendente'},jid='11111111-1111-4111-8111-111111111111';
const req=(method,url,body)=>({method,url,headers:{},async *[Symbol.asyncIterator](){if(body)yield JSON.stringify(body)}});
test('aceite administrativo mantém a senha na fila e registra auditoria na transação',async()=>{
 const original=auth.session;try{
 auth.session=async()=>user;const calls=[];
 const state={queue:[{journeyId:jid,code:'A-1-001',serviceId:1,priority:'normal',centerHandoff:{routeId:1,accepted:false,requiresAcceptance:true}}],currents:{},history:[],noShows:[]};
 const db={query:async(s,p)=>{calls.push([s,p]);if(s.startsWith('SELECT state'))return {rowCount:1,rows:[{state}]};return {rowCount:1,rows:[]}},release(){}};
 const out=await sharing.handle(req('POST','/api/center-handoff?unit=8',{action:'accept',journeyId:jid}),{},{pool:{query:async()=>({rowCount:1}),connect:async()=>db},send,deviceApi:{device:async()=>null}});
 assert.equal(out.status,200);assert.equal(out.body.code,'A-1-001');assert.equal(state.queue[0].centerHandoff.accepted,true);assert.ok(calls.some(([s,p])=>p?.[0]==='center_handoff_accepted'));assert.equal(calls.at(-1)[0],'COMMIT');
 }finally{auth.session=original}
});
test('devolução antes da chamada preserva UUID e senha, e usa exclusivamente a rota reversa',async()=>{
 const original=auth.session;try{
 auth.session=async()=>user;const calls=[];
 const ticket={journeyId:jid,code:'P-2-001',serviceId:3,priority:'preferencial',issuedAt:'2026-12-22T00:00:00Z',centerHandoff:{routeId:1,sourceUnitId:7,sourceServiceId:2,accepted:false}};
 const src={queue:[ticket],currents:{},history:[],noShows:[]},dst={queue:[],currents:{},history:[],noShows:[]},route={id:2,center_id:1,source_service_id:3,source_unit_id:8,source_client_id:2,target_service_id:2,target_unit_id:7,target_client_id:1};
 const db={query:async(s,p)=>{calls.push([s,p]);if(s.startsWith('SELECT r.id,r.center_id'))return {rowCount:1,rows:[route]};if(s.startsWith('SELECT id FROM flow_client_services'))return {rowCount:2};if(s.startsWith('SELECT unit_id,state'))return {rowCount:2,rows:[{unit_id:7,state:dst},{unit_id:8,state:src}]};return {rowCount:1,rows:[]}},release(){}};
 const out=await sharing.handle(req('POST','/api/center-handoff?unit=8',{action:'return',journeyId:jid,reverseRouteId:2,reason:'Retorno administrativo'}),{},{pool:{query:async()=>({rowCount:1}),connect:async()=>db},send,deviceApi:{device:async()=>null}});
 assert.equal(out.status,200);assert.equal(src.queue.length,0);assert.equal(dst.queue[0].journeyId,jid);assert.equal(dst.queue[0].code,ticket.code);assert.equal(dst.queue[0].priority,ticket.priority);assert.equal(dst.queue[0].serviceId,2);assert.equal(calls.filter(([s])=>s.startsWith('INSERT INTO flow_journey_events')).length,2);assert.equal(calls.at(-1)[0],'COMMIT');
 }finally{auth.session=original}
});
test('rota com aceite obrigatório marca a senha para bloquear chamada até aceite',()=>{
 const source={currents:{5:{journeyId:jid,code:'P-1-001',serviceId:1,priority:'preferencial'}},history:[]},dest={queue:[],currents:{},noShows:[]};
 sharing.moveTicket(source,dest,5,{id:2,source_service_id:1,target_service_id:2,source_unit_id:1,target_unit_id:2,source_client_id:1,target_client_id:2,require_acceptance:true},'teste');
 assert.equal(dest.queue[0].centerHandoff.requiresAcceptance,true);assert.equal(dest.queue[0].centerHandoff.accepted,false);
});
test('chamada não remove senha que exige aceite administrativo',async()=>{
 const tenant=require('../tenant-api'),original=auth.session;try{
 auth.session=async()=>user;const state={queue:[{journeyId:jid,code:'A-1-001',serviceId:3,priority:'normal',centerHandoff:{accepted:false,requiresAcceptance:true}}],currents:{},history:[],noShows:[]},calls=[];
 const db={query:async(s,p)=>{calls.push(s);if(s.startsWith('SELECT u.id,u.client_id'))return {rowCount:1,rows:[{id:8,client_id:2,name:'Unidade',institution_name:'Instituição'}]};if(s.startsWith('SELECT id,name,priority_enabled FROM flow_client_services'))return {rows:[{id:3,name:'Serviço'}]};if(s.startsWith('SELECT revision,state'))return {rows:[{revision:0,state}]};if(s.startsWith('SELECT id,name FROM flow_client_destinations'))return {rowCount:1,rows:[{id:5,name:'Guichê'}]};return {rowCount:1,rows:[]}},release(){}};
 const out=await tenant(req('POST','/api/tenant?unit=8',{type:'call',serviceId:3,destinationId:5}),{},{pool:{query:async()=>({rowCount:1}),connect:async()=>db},send,auth:()=>false,deviceApi:{device:async()=>null}});
 assert.equal(out.status,400);assert.match(out.body.error,/aguarda aceite/);assert.equal(state.queue.length,1);assert.ok(calls.includes('ROLLBACK'));
 }finally{auth.session=original}
});
