'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const api=require('../center-sharing'),auth=require('../auth-api'),central=require('../central-auth');
const journey=require('../journey-events');
const route={source_service_id:1,target_service_id:3,source_client_id:10,target_client_id:11,target_unit_id:8,center_id:1};
function fixture(){
 const ticket={code:'A-1-001',serviceId:1,priority:'preferencial',issuedAt:'2026-12-18T10:00:00Z',calledAt:'2026-12-18T10:01:00Z',paymentType:'convenio',providerName:'Privado',destinationId:5};
 journey.ensure(ticket);
 return {ticket,source:{currents:{5:ticket},history:[{...ticket,status:'chamado'}],queue:[]},dest:{queue:[],currents:{},noShows:[],history:[]}}
}
test('encaminhamento conserva UUID, código e prioridade sem copiar dados de cobertura de outro órgão',()=>{
 const {ticket,source,dest}=fixture();const result=api.moveTicket(source,dest,5,route,'Triagem');
 assert.equal(result.journeyId,ticket.journeyId);assert.equal(dest.queue[0].code,ticket.code);assert.equal(dest.queue[0].priority,ticket.priority);assert.equal(dest.queue[0].serviceId,3);
 assert.equal(dest.queue[0].paymentType,undefined);assert.equal(dest.queue[0].providerName,undefined);assert.equal(source.currents[5],undefined);assert.equal(source.history[0].status,'encaminhado');
});
test('rota incorreta, duplicidade e cobertura incompatível não removem senha',()=>{
 for(const kind of ['route','duplicate','coverage']){
  const {ticket,source,dest}=fixture();
  if(kind==='duplicate')dest.queue.push({...ticket});
  if(kind==='coverage')dest.coverageOptions={enabled:true};
  assert.throws(()=>api.moveTicket(source,dest,5,kind==='route'?{...route,source_service_id:9}:route,'Teste'));
  assert.equal(source.currents[5],ticket);
 }
});
test('política de destino preserva prioridade e ordenação',()=>{
 const {source,dest}=fixture();dest.transferPolicy='original';dest.queue=[{serviceId:3,priority:'preferencial',issuedAt:'2026-12-18T10:05:00Z',code:'P-3-001'}];
 api.moveTicket(source,dest,5,route,'Teste');assert.equal(dest.queue[0].code,'A-1-001');
});
const send=(_res,status,body)=>({status,body});
const req=(method,url,body)=>({method,url,headers:{},async *[Symbol.asyncIterator](){if(body)yield JSON.stringify(body)}});
test('somente Master configura compartilhamento; sem credencial não consulta filas',async()=>{
 const orig=central.session,origAuth=auth.session;try{central.session=async()=>null;auth.session=async()=>null;
 const pool={query:async()=>{throw Error('consulta indevida')}};
 assert.equal((await api.handle(req('POST','/api/center-sharing?client=10',{}),{},{pool,send})).status,403);
 assert.equal((await api.handle(req('GET','/api/center-transfer?unit=1'),{},{pool,send})).status,403);
 }finally{central.session=orig;auth.session=origAuth}
});
test('operador de outra unidade não obtém rotas ou filas',async()=>{
 const orig=auth.session;try{auth.session=async()=>({id:4,client_id:10,role:'atendente'});let n=0;
 const pool={query:async sql=>{n++;assert.match(sql,/flow_user_units/);return {rowCount:0}}};
 const result=await api.handle(req('GET','/api/center-transfer?unit=99'),{},{pool,send,deviceApi:{device:async()=>null}});
 assert.equal(result.status,403);assert.equal(n,1)
 }finally{auth.session=orig}
});
test('permissão de equipamento usa serviço e unidade exatos; revogação falha fechada',async()=>{
 const args=[];const db={query:async(s,p)=>{args.push(p);assert.match(s,/g.active AND d.active AND d.revoked_at IS NULL/);return {rowCount:0}}};
 assert.equal(await api.hasDeviceService(db,'device',8,3),false);assert.deepEqual(args[0],['device',8,3]);
});
test('dois runtimes e eventos entram na mesma transação, com rollback em falha',async()=>{
 const orig=auth.session;try{auth.session=async()=>({id:4,client_id:10,role:'atendente'});
 const {source,dest,ticket}=fixture(),calls=[];
 const cx={query:async(sql,params)=>{
  calls.push(sql);
  if(sql.startsWith('SELECT id FROM flow_center_routes'))return {rowCount:1};
  if(sql.startsWith('SELECT r.id,r.center_id'))return {rowCount:1,rows:[route]};
  if(sql.startsWith('SELECT l.organ_id'))return {rowCount:1};
  if(sql.startsWith('SELECT id FROM flow_client_services'))return {rowCount:2};
  if(sql.startsWith('SELECT 1 FROM flow_client_destinations'))return {rowCount:1};
  if(sql.startsWith('SELECT unit_id,state')){assert.deepEqual(params[0],[2,8]);return {rowCount:2,rows:[{unit_id:2,state:source},{unit_id:8,state:dest}]}}
  if(sql.startsWith('INSERT INTO flow_journey_events'))throw Error('falha simulada');
  return {rowCount:1}
 },release(){}};
 const pool={query:async()=>({rowCount:1}),connect:async()=>cx};
 const result=await api.handle(req('POST','/api/center-transfer?unit=2',{routeId:1,destinationId:5,reason:'Triagem',expectedCode:ticket.code,expectedCalledAt:ticket.calledAt}),{},{pool,send,deviceApi:{device:async()=>null}});
 assert.equal(result.status,503);assert.equal(calls.filter(x=>x.startsWith('UPDATE flow_client_runtime')).length,2);assert.ok(calls.includes('ROLLBACK'));assert.ok(!calls.includes('COMMIT'));
 }finally{auth.session=orig}
});
