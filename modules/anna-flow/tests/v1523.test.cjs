'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),web=require('../web-entry-api'),digital=require('../digital-ticket-api'),qr=require('../digital-qr'),auth=require('../auth-api');
const keys=()=>crypto.randomBytes(32).toString('base64url');
const req=(body,method='POST',url='/api/queue-entry')=>({method,url,headers:{},socket:{remoteAddress:'test-local'},async *[Symbol.asyncIterator](){if(body)yield JSON.stringify(body)}});
const send=(_,status,body)=>({status,body});
const base={enabled:true,mode:'onsite',service_ids:[3],weekdays:[1,2,3,4,5,6,7],opens_at:'00:00',closes_at:'23:59',daily_limit:100,device_limit:1,waiting_limit:100,onsite_minutes:5,remote_days:30};
const jid='11111111-1111-4111-8111-111111111111';
test('políticas exigem serviços, dias, horários e limites válidos',()=>{
 assert.equal(web.normalizePolicy(base).enabled,true);
 for(const p of [{service_ids:[]},{weekdays:[8]},{opens_at:'18:00',closes_at:'12:00'},{daily_limit:0},{device_limit:6},{onsite_minutes:60},{remote_days:31},{mode:'open'}])assert.throws(()=>web.normalizePolicy({...base,...p}),/Política inválida/);
 assert.equal(web.normalizePolicy({...base,enabled:false,service_ids:[]}).enabled,false);
});
test('horário e dia respeitam fuso local da unidade inclusive fronteira',()=>{
 const p={...base,weekdays:[1],opens_at:'08:00',closes_at:'17:00'},s={ticketSettings:{timezone:'America/Fortaleza'}};
 assert.equal(web.localWindow(p,s,new Date('2026-12-21T10:59:00Z')).open,false);
 assert.equal(web.localWindow(p,s,new Date('2026-12-21T11:00:00Z')).open,true);
 assert.equal(web.localWindow(p,s,new Date('2026-12-21T20:00:00Z')).open,false);
 assert.equal(web.localWindow(p,s,new Date('2026-12-22T12:00:00Z')).open,false);
 assert.equal(web.localWindow(p,s,new Date('2026-12-22T01:00:00Z')).day,'2026-12-21');
});
test('serviços que exigem nome ou documento não são ofertados no QR',()=>{
 const services=[{id:1,name_mode:'required'},{id:2,document_mode:'required'},{id:3,name_mode:'optional',document_mode:'optional'},{id:4,name_mode:'off',document_mode:'off'}];
 assert.deepEqual(web.eligible(services).map(s=>s.id),[3,4])
});
test('QR de unidade e QR individual usam páginas distintas e fragmentos, sem API externa',()=>{
 const token=keys(),origin='https://anna-flow-homologacao.onrender.com';
 assert.equal(new URL(qr.entryUrl(token,origin)).pathname,'/queue-entry.html');assert.equal(new URL(qr.entryUrl(token,origin)).hash,'#'+token);assert.equal(new URL(qr.url(token,origin)).pathname,'/digital-ticket.html')
});
test('token digital derivado fica estável na repetição e distinto por navegador e unidade',()=>{
 const a=keys(),d=keys(),secret='secret-test-for-web-entry-only-1234';
 const first=web.derivedToken(4,a,d,secret);assert.match(first,/^[A-Za-z0-9_-]{43}$/);assert.equal(first,web.derivedToken(4,a,d,secret));assert.notEqual(first,web.derivedToken(5,a,d,secret));assert.notEqual(first,web.derivedToken(4,a,keys(),secret));
 assert.notEqual(web.deviceHashOf(4,d),web.deviceHashOf(5,d));assert.notEqual(web.requestHashOf(a),a);
});
test('QR inválido e método GET nunca visitam a fila',async()=>{
 const pool={query:async()=>{throw Error('consulta indevida')}};
 assert.equal((await web.publicEndpoint(req(null,'GET'),{},{pool,send})).status,405);
 assert.equal((await web.publicEndpoint(req({action:'catalog',entryToken:'invalido'}),{},{pool,send})).status,404)
});
function fixture(policy=base,serviceOverrides={},countOverrides={}){
 const key=keys(),device=keys(),request=keys(),scope={id:8,unit_id:8,client_id:2,name:'Unidade',institution_name:'Instituição',mode:policy.mode,expires_at:new Date(Date.now()+3600000)},service={id:3,name:'Serviço',priority_enabled:true,name_mode:'off',document_mode:'off',...serviceOverrides};
 const state={queue:[],currents:{},history:[],noShows:[],counters:{}},calls=[],digitalRows=new Map(),requests=new Map();
 let revision=0;
 const db={query:async(s,p)=>{
  calls.push([s,p]);if(s.startsWith('SELECT unit_id FROM flow_web_entry_codes'))return {rowCount:1,rows:[{unit_id:8}]};
  if(s.startsWith('SELECT enabled,mode'))return {rowCount:1,rows:[policy]};
  if(s.startsWith('SELECT q.unit_id,q.mode'))return {rowCount:1,rows:[scope]};
  if(s.startsWith('SELECT revision,state'))return {rowCount:1,rows:[{state,revision}]};
  if(s.startsWith('SELECT w.unit_id,w.device_hash')){const row=requests.get(p.at(-1));return {rowCount:row?1:0,rows:row?[row]:[]}}
  if(s.startsWith('SELECT count(*)'))return {rows:[{total:requests.size,device_count:requests.size,...countOverrides}]};
  if(s.startsWith('SELECT s.id,s.name,s.priority_enabled'))return {rows:[service]};
  if(s.startsWith('SELECT enabled,print_qr'))return {rows:[{enabled:true,print_qr:true,validity_minutes:360}]};
  if(s.startsWith('SELECT name_mode'))return {rows:[{name_mode:'off',document_mode:'off',triage_enabled:false}]};
  if(s.startsWith('SELECT code FROM'))return {rows:[]};
  if(s.startsWith('INSERT INTO flow_digital_tickets')){const row={journey_id:p[0],code:p[3],priority:p[4],token_hash:p[5],created_at:new Date(),expires_at:new Date(Date.now()+3600000),revoked_at:null};digitalRows.set(p[0],row);return {rows:[{expires_at:row.expires_at}]}}
  if(s.startsWith('INSERT INTO flow_web_entry_requests'))requests.set(p[1],{unit_id:p[0],device_hash:p[2],...digitalRows.get(p[4])});
  if(s.startsWith('UPDATE flow_client_runtime'))revision++;
  if(s.startsWith('SELECT state FROM'))return {rows:[{state}]};
  return {rowCount:1,rows:[]}
 },release(){}};
 const pool={query:db.query,connect:async()=>db};
 const payload={action:'issue',entryToken:key,deviceId:device,requestId:request,serviceId:3,priority:'normal',present:true};
 return {pool,db,state,calls,payload,requests,get revision(){return revision}};
}
const secret='secret-test-only-not-production-123456';
test('emissão web usa fila real, numeração compartilhada, auditoria sem tokens e repetição idempotente',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-21T15:00:00Z')});
 const old=process.env.FLOW_WEB_ENTRY_KEY;process.env.FLOW_WEB_ENTRY_KEY=secret;
 try{const f=fixture();f.state.counters['3:normal']=4;
  const a=await web.publicEndpoint(req({...f.payload,unit:999,reception:{name:'NÃO COLETAR'}}),{},{pool:f.pool,send});
  assert.equal(a.status,201);assert.equal(a.body.code,'A-3-005');assert.equal(f.state.queue.length,1);assert.equal(f.revision,1);
  assert.match(a.body.digitalTicket.token,/^[A-Za-z0-9_-]{43}$/);assert.doesNotMatch(JSON.stringify(f.calls),new RegExp(a.body.digitalTicket.token));assert.doesNotMatch(JSON.stringify(f.calls),/NÃO COLETAR/);
  const b=await web.publicEndpoint(req(f.payload),{},{pool:f.pool,send});assert.equal(b.status,200);assert.equal(b.body.alreadyIssued,true);assert.equal(b.body.code,a.body.code);assert.equal(b.body.digitalTicket.token,a.body.digitalTicket.token);assert.equal(f.state.queue.length,1);assert.equal(f.revision,1);
  assert.equal(f.calls.filter(([s])=>s.startsWith('INSERT INTO flow_journey_events')).length,1);
  assert.ok(f.calls.some(([s])=>s.includes('flow_client_runtime WHERE unit_id=$1 FOR UPDATE')));
 }finally{if(old===undefined)delete process.env.FLOW_WEB_ENTRY_KEY;else process.env.FLOW_WEB_ENTRY_KEY=old}
});
test('QR presencial exige confirmação e limites impedem nova emissão',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-21T15:00:00Z')});
 for(const [f,changes,status] of [[fixture(),{present:false},400],[fixture(base,{}, {device_count:1}),{},409],[fixture({...base,daily_limit:1},{},{total:1}),{},409],[fixture({...base,waiting_limit:1}),{},409],[fixture(base,{name_mode:'required'}),{},403],[fixture(base,{priority_enabled:false}),{priority:'preferencial'},400]]){
  const p=await f.db.query('SELECT enabled,mode');
  if(p.rows[0].waiting_limit===1)f.state.queue.push({code:'A-3-001',serviceId:3,priority:'normal'});
  const initial=f.state.queue.length,out=await web.publicEndpoint(req({...f.payload,...changes}),{},{pool:f.pool,send});
  assert.equal(out.status,status,JSON.stringify(out.body));assert.equal(f.state.queue.length,initial);assert.equal(f.revision,0);
 }
});
test('recuperação após resposta perdida não depende do QR ativo e valida o navegador',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-21T15:00:00Z')});
 const old=process.env.FLOW_WEB_ENTRY_KEY;process.env.FLOW_WEB_ENTRY_KEY=secret;
 try{const f=fixture();const first=await web.publicEndpoint(req(f.payload),{},{pool:f.pool,send});assert.equal(first.status,201);
  const recover={action:'recover',requestId:f.payload.requestId,deviceId:f.payload.deviceId};
  const out=await web.publicEndpoint(req(recover),{},{pool:f.pool,send});assert.equal(out.status,200);assert.equal(out.body.code,first.body.code);assert.equal(out.body.digitalTicket.token,first.body.digitalTicket.token);
  assert.equal((await web.publicEndpoint(req({...recover,deviceId:keys()}),{},{pool:f.pool,send})).status,404);
  f.requests.get(web.requestHashOf(f.payload.requestId)).revoked_at=new Date();
  const revoked=await web.publicEndpoint(req(recover),{},{pool:f.pool,send});assert.equal(revoked.status,200);assert.equal(revoked.body.digitalTicket,null);assert.equal(f.state.queue.length,1)
 }finally{if(old===undefined)delete process.env.FLOW_WEB_ENTRY_KEY;else process.env.FLOW_WEB_ENTRY_KEY=old}
});
test('catálogo resolve unidade pelo QR, nunca devolve estado completo da fila',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-21T15:00:00Z')});
 const f=fixture();f.state.queue.push({code:'OUTRA-SENHA',journeyId:jid});const out=await web.publicEndpoint(req({action:'catalog',entryToken:f.payload.entryToken,unit:999}),{},{pool:f.pool,send});
 assert.equal(out.status,200);assert.equal(out.body.unit,'Unidade');assert.equal(out.body.services[0].id,3);assert.doesNotMatch(JSON.stringify(out.body),/OUTRA-SENHA|journeyId|client_id|token_hash/)
});
test('configuração exige administrador com vínculo da unidade',async()=>{
 const orig=auth.session,admin=auth.adminPageSession;try{auth.adminPageSession=async()=>null;auth.session=async()=>({role:'atendente',client_id:2,id:3});assert.equal((await web.settings(req(null,'GET','/api/queue-entry-settings?unit=8'),{},{pool:{query:()=>{throw Error('consulta indevida')}},send})).status,403);
 auth.session=async()=>({role:'admin',client_id:2,id:3});assert.equal((await web.settings(req(null,'GET','/api/queue-entry-settings?unit=99'),{},{pool:{query:async()=>({rowCount:0})},send})).status,403)
 }finally{auth.session=orig;auth.adminPageSession=admin}
});
test('QR de entrada é legível por decodificador independente sem virar QR individual',()=>{
 const decode=require('jsqr'),generator=require('qrcode-generator'),url=qr.entryUrl(keys(),'https://anna-flow-homologacao.onrender.com');
 const m=qr.matrix(url,generator),px=288,side=m.getModuleCount()+8,pixels=new Uint8ClampedArray(px*px*4).fill(255);
 for(let y=0;y<px;y++)for(let x=0;x<px;x++){const row=Math.floor(y*side/px)-4,col=Math.floor(x*side/px)-4;if(row>=0&&col>=0&&row<m.getModuleCount()&&col<m.getModuleCount()&&m.isDark(row,col)){const i=(y*px+x)*4;pixels[i]=pixels[i+1]=pixels[i+2]=0}}
 assert.equal(decode(pixels,px,px)?.data,url)
});
test('geração administrativa devolve QR uma vez, persiste apenas hash e revoga o anterior',async()=>{
 const orig=auth.session;try{auth.session=async()=>({role:'admin',client_id:2,id:3});const calls=[];
 const db={query:async(s,p)=>{calls.push([s,p]);if(s.startsWith('SELECT * FROM flow_web_entry_policies'))return {rows:[base]};if(s.startsWith('SELECT enabled,print_qr'))return {rows:[{enabled:true}]};if(s.startsWith('INSERT INTO flow_web_entry_codes'))return {rows:[{mode:'onsite',expires_at:new Date(Date.now()+300000)}]};return {rowCount:1,rows:[]}},release(){}};
 const out=await web.settings(req({action:'generate'},'POST','/api/queue-entry-settings?unit=8'),{},{pool:{query:async()=>({rowCount:1}),connect:async()=>db},send});assert.equal(out.status,200);assert.match(out.body.token,/^[A-Za-z0-9_-]{43}$/);
 const q=calls.find(([s])=>s.startsWith('INSERT INTO flow_web_entry_codes'));assert.equal(q[1][1],digital.hash(out.body.token));assert.equal(q[1][3],5);assert.match(q[0],/ON CONFLICT\(unit_id\) DO UPDATE/);assert.doesNotMatch(JSON.stringify(calls),new RegExp(out.body.token));
 const revoke=await web.settings(req({action:'revoke'},'POST','/api/queue-entry-settings?unit=8'),{},{pool:{query:async()=>({rowCount:1}),connect:async()=>db},send});assert.equal(revoke.status,200);assert.ok(calls.some(([s])=>s.startsWith('UPDATE flow_web_entry_codes SET revoked_at')));
 }finally{auth.session=orig}
});
