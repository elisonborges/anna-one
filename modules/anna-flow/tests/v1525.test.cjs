'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),experience=require('../journey-experience-api'),digital=require('../digital-ticket-api'),auth=require('../auth-api');
const jid='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',token=()=>crypto.randomBytes(32).toString('base64url');
const req=(action,t,extra={},method='POST')=>({method,url:'/api/journey-experience',headers:{},socket:{remoteAddress:'test'},async *[Symbol.asyncIterator](){yield JSON.stringify({action,token:t,...extra})}});
const send=(_,status,body)=>({status,body});
const ticket=(journeyId=jid,priority='normal',extra={})=>({journeyId,code:'A-1-001',priority,serviceId:1,...extra});
test('experiência nasce desligada e exige políticas booleanas explícitas',()=>{
 assert.equal(Object.values(experience.defaults).some(Boolean),false);
 assert.deepEqual(experience.normalizePolicy({...experience.defaults,alerts:true}),{...experience.defaults,alerts:true});
 assert.throws(()=>experience.normalizePolicy({...experience.defaults,alerts:'true'}),/inválida/i);
 assert.throws(()=>experience.normalizePolicy({alerts:true}),/inválida/i);
});
test('posição replica prioridade de chamada e exclui encaminhamento pendente e outros serviços',()=>{
 const state={queue:[ticket('n1'),ticket('p1','preferencial'),ticket('blocked','preferencial',{centerHandoff:{requiresAcceptance:true,accepted:false}}),ticket('else','preferencial',{serviceId:2}),ticket(jid),ticket('p2','preferencial'),ticket('n2')],currents:{}};
 assert.equal(experience.queuePosition(state,jid).ahead,3);
 assert.equal(experience.queuePosition(state,'p2').ahead,1);
 assert.equal(experience.queuePosition(state,'blocked'),null);
 assert.equal(experience.queuePosition(state,'missing'),null);
});
test('estimativa é faixa e não aparece sem amostra, guichê, dados estáveis ou fila complexa',()=>{
 const samples=Array.from({length:24},(_,i)=>4+i%3),base={ahead:4,active:2,desks:2,samples};
 const v=experience.estimateRange(base);assert.ok(v.min<v.max&&v.samples===24);
 assert.equal(experience.estimateRange({...base,samples:samples.slice(0,19)}),null);
 for(const x of [{desks:0},{complex:true},{active:3},{ahead:-1},{ahead:300},{samples:[...Array(12).fill(1),...Array(12).fill(50)]}])assert.equal(experience.estimateRange({...base,...x}),null);
});
function fixture({policy={},status='issue',state={queue:[ticket(jid),ticket(other)],currents:{}},unit=4}={}){
 const own=token(),t={journey_id:jid,client_id:2,origin_unit_id:4,code:'A-1-001',priority:'normal',token_hash:digital.hash(own),expires_at:new Date(Date.now()+7200000)},actions=[],logs=[],events=[],resultState=structuredClone(state);
 let latest={kind:status,unit_id:unit,service_id:1,occurred_at:new Date()},comp=null;
 const db={query:async(s,p=[])=>{
  logs.push([s,p]);if(s.startsWith('SELECT journey_id,client_id'))return {rows:p[0]===t.token_hash?[t]:[],rowCount:p[0]===t.token_hash?1:0};
  if(s.startsWith('SELECT kind,CASE'))return {rows:[latest],rowCount:1};
  if(s.startsWith('SELECT alerts,estimates'))return {rows:[{...experience.defaults,...policy}],rowCount:1};
  if(s.startsWith('SELECT kind,rating'))return {rows:actions,rowCount:actions.length};
  if(s.startsWith('SELECT unit_id FROM flow_client_runtime'))return {rows:[{unit_id:4}],rowCount:1};
  if(s.startsWith('SELECT revision,state'))return {rows:[{state:resultState,revision:3}],rowCount:1};
  if(s.startsWith('SELECT state FROM flow_client_runtime'))return {rows:[{state:resultState}],rowCount:1};
  if(s.startsWith('SELECT 1 FROM flow_center_open_tickets'))return {rowCount:0,rows:[]};
  if(s.startsWith('SELECT 1 FROM flow_shared_desk_members'))return {rowCount:0,rows:[]};
  if(s.startsWith('SELECT EXTRACT'))return {rows:Array.from({length:24},()=>({minutes:5})),rowCount:24};
  if(s.startsWith('SELECT DISTINCT e.destination_id'))return {rows:[{destination_id:6}],rowCount:1};
  if(s.startsWith('SELECT expires_at FROM flow_experience_companions'))return {rows:comp&&!comp.revoked_at&&comp.owner_hash===t.token_hash?[comp]:[]};
  if(s.startsWith('INSERT INTO flow_experience_companions')){comp={journey_id:p[0],owner_hash:p[1],token_hash:p[2],expires_at:p[3]};return {rows:[comp],rowCount:1}};
  if(s.startsWith('SELECT t.journey_id,t.code,c.expires_at')){const ok=!!policy.companion&&comp?.token_hash===p[0]&&!comp?.revoked_at&&comp?.owner_hash===t.token_hash;return {rowCount:ok?1:0,rows:ok?[{journey_id:jid,code:t.code,expires_at:comp.expires_at}]:[]}};
  if(s.startsWith('UPDATE flow_experience_companions')){if(comp)comp.revoked_at=new Date();return {rowCount:1,rows:[]}};
  if(s.startsWith('INSERT INTO flow_journey_events')){events.push(p);latest={...latest,kind:'cancel'}};
  if(s.startsWith('INSERT INTO flow_experience_actions')){const kind=s.includes("'survey'")?'survey':p[2];if(actions.some(x=>x.kind===kind))return {rowCount:0,rows:[]};actions.push({kind,rating:kind==='survey'?p[2]:null});return {rowCount:1,rows:[{rating:p[2]}]}};
  if(s.startsWith('UPDATE flow_client_runtime'))assert.deepEqual(JSON.parse(p[1]),resultState);
  return {rowCount:1,rows:[]};
 },release(){}};
 const pool={connect:async()=>db,query:db.query};
 return {own,t,actions,logs,events,state:resultState,do:(a,v=own,extra={})=>experience.publicEndpoint(req(a,v,extra),{},{pool,send}),rotate:()=>{t.token_hash=digital.hash(token())}};
}
test('consulta pública não expõe dados internos e usa indicadores somente sob opt-in',async()=>{
 const f=fixture({policy:{estimates:true,alerts:true}}),r=await f.do('status');
 assert.equal(r.status,200);assert.equal(r.body.position.ahead,0);assert.equal(r.body.alerts,true);
 assert.ok(r.body.position.estimate);assert.doesNotMatch(JSON.stringify(r.body),/journeyId|token_hash|client_id|serviceId/);
 const off=fixture();const s=await off.do('status');assert.equal(s.body.position,null);assert.equal(s.body.alerts,false);assert.equal(s.body.canCancel,false);
});
test('cancelamento remove somente a própria senha sob trava, preserva outra e registra evento idempotente',async()=>{
 const f=fixture({policy:{cancel_waiting:true}});let r=await f.do('cancel');
 assert.equal(r.status,200);assert.equal(r.body.status,'cancelada');assert.deepEqual(f.state.queue.map(x=>x.journeyId),[other]);assert.equal(f.events.length,1);
 const lock=f.logs.findIndex(([q])=>q.startsWith('SELECT unit_id FROM flow_client_runtime'));const tokenlock=f.logs.findIndex(([q])=>q.startsWith('SELECT journey_id,client_id')&&q.endsWith('FOR UPDATE'));assert.ok(lock>=0&&lock<tokenlock);
 r=await f.do('cancel');assert.equal(r.body.alreadyRecorded,true);assert.equal(f.events.length,1);
 const s=await f.do('status');assert.equal(s.body.status,'cancelada');
});
test('não cancela senha chamada, transferida entre instituições ou recurso desligado',async()=>{
 for(const f of [fixture(),fixture({policy:{cancel_waiting:true},status:'call',state:{queue:[],currents:{6:ticket()}}}),fixture({policy:{cancel_waiting:true},unit:8}),fixture({policy:{cancel_waiting:true},state:{queue:[ticket(jid,'normal',{centerJourney:true})],currents:{}}})]){
  assert.equal((await f.do('cancel')).status,409);assert.equal(f.events.length,0)
 }
});
test('mais tempo é pedido único sinalizado ao atendente, não altera senha, destino ou ordem',async()=>{
 const f=fixture({policy:{more_time:true},status:'call',state:{queue:[ticket(other)],currents:{6:ticket(jid,'normal',{destinationId:6})}}});const r=await f.do('more_time');
 assert.equal(r.status,200);assert.ok(f.state.currents[6].extraTimeRequestedAt);assert.equal(f.state.currents[6].journeyId,jid);assert.equal(f.state.queue.length,1);assert.equal(f.events.length,0);
 assert.equal((await f.do('more_time')).body.alreadyRecorded,true);assert.equal(f.actions.length,1);
});
test('pesquisa somente após conclusão, nota inteira de 1 a 5 e única',async()=>{
 assert.equal((await fixture({policy:{survey:true}}).do('survey',undefined,{rating:5})).status,409);
 const f=fixture({policy:{survey:true},status:'finish'});assert.equal((await f.do('survey',f.own,{rating:6})).status,400);
 assert.equal((await f.do('survey',f.own,{rating:5})).status,200);assert.equal((await f.do('survey',f.own,{rating:1})).body.alreadyRecorded,true);assert.equal(f.actions[0].rating,5);
});
test('acompanhante tem token separado e acesso mínimo; não pode fazer ações do titular',async()=>{
 const f=fixture({policy:{companion:true,cancel_waiting:true}});const a=await f.do('share');assert.equal(a.status,200);assert.notEqual(a.body.token,f.own);
 const insert=f.logs.find(([s])=>s.startsWith('INSERT INTO flow_experience_companions'));assert.equal(insert[1][2],digital.hash(a.body.token));assert.doesNotMatch(JSON.stringify(insert),new RegExp(a.body.token));
 const r=await f.do('companion_status',a.body.token);assert.equal(r.status,200);assert.deepEqual(Object.keys(r.body).sort(),['code','expiresAt','status','updatedAt']);assert.equal((await f.do('cancel',a.body.token)).status,404);assert.equal((await f.do('status',a.body.token)).status,404);
 const b=await f.do('share');assert.equal((await f.do('companion_status',a.body.token)).status,404);assert.equal((await f.do('companion_status',b.body.token)).status,200);
 await f.do('revoke_companion');assert.equal((await f.do('companion_status',b.body.token)).status,404);
});
test('renovação ou revogação do titular invalida o acompanhante; recurso opt-in',async()=>{
 const off=fixture();assert.equal((await off.do('share')).status,403);
 const f=fixture({policy:{companion:true}});const a=await f.do('share');f.rotate();assert.equal((await f.do('companion_status',a.body.token)).status,404);
});
test('administração não permite atendente nem unidade externa',async()=>{
 const orig=auth.session,other=auth.adminPageSession;try{auth.adminPageSession=async()=>null;auth.session=async()=>({role:'atendente',id:7,client_id:2});const r={method:'GET',url:'/api/journey-experience-settings?unit=9',headers:{}};
 assert.equal((await experience.settings(r,{},{pool:{query:async()=>{throw Error('Indevido')}},send})).status,403);
 auth.session=async()=>({role:'admin',id:7,client_id:2});assert.equal((await experience.settings(r,{},{pool:{query:async()=>({rowCount:0})},send})).status,403);
 }finally{auth.session=orig;auth.adminPageSession=other}
});
test('cancelamento figura na consulta original sem produzir protocolo ou dados pessoais',()=>{
 const x=digital.project({code:'A-1-001'},[{kind:'cancel',occurred_at:'2026-12-22',reason:'privado'}]);assert.equal(x.status,'cancelada');assert.doesNotMatch(JSON.stringify(x),/privado|reason/);
});
