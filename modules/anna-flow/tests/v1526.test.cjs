'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),api=require('../appointment-api'),digital=require('../digital-ticket-api'),tenant=require('../tenant-api'),journey=require('../journey-events'),auth=require('../auth-api');
const send=(_,status,body)=>({status,body}),token=()=>crypto.randomBytes(32).toString('base64url');
const scope={id:8,unit_id:4,client_id:2,service_name:'Serviço teste',unit_name:'Unidade teste',institution_name:'Instituição teste',priority_enabled:true};
const policy={...api.defaults,enabled:true,public_booking:true,public_checkin:true};
const req=(body,url='/api/appointments',method='POST')=>({method,url,headers:{},socket:{remoteAddress:'test'},async *[Symbol.asyncIterator](){if(body)yield JSON.stringify(body)}});
test('agenda opt-in, campos compactos, capacidade, duração e tolerâncias validadas',()=>{
 assert.equal(api.defaults.enabled,false);assert.equal(api.defaults.public_booking,false);assert.equal(api.defaults.public_checkin,false);
 assert.deepEqual(api.normalizePolicy(policy),policy);
 for(const bad of [{enabled:false,public_booking:true},{capacity:0},{capacity:101},{duration_minutes:4},{early_minutes:-1},{late_minutes:121},{instructions:'x'.repeat(1601)},{checklist:'a\x00b'}])assert.throws(()=>api.normalizePolicy({...policy,...bad}),/inválida/i);
});
test('janela de check-in respeita antecipação e tolerância pelo horário absoluto',()=>{
 const s={starts_at:'2026-12-22T12:00:00Z',early_minutes:15,late_minutes:10};
 assert.equal(api.checkWindow(s,new Date('2026-12-22T11:44:59Z')),'early');assert.equal(api.checkWindow(s,new Date('2026-12-22T11:45:00Z')),'open');assert.equal(api.checkWindow(s,new Date('2026-12-22T12:10:00Z')),'open');assert.equal(api.checkWindow(s,new Date('2026-12-22T12:10:01Z')),'late');
});
test('disponibilidade deriva de horário futuro, aberto e capacidade não ocupada',()=>{
 const s={active:true,starts_at:new Date(Date.now()+60000),capacity:2};assert.equal(api.isAvailable(s,1),true);assert.equal(api.isAvailable(s,2),false);assert.equal(api.isAvailable({...s,active:false},0),false);assert.equal(api.isAvailable({...s,starts_at:new Date(Date.now()-1)},0),false)
});
test('serviços com documento ou nome obrigatório nunca emitem por esta agenda',()=>{
 assert.equal(api.eligible({name_mode:'required',document_mode:'off'}),false);assert.equal(api.eligible({name_mode:'optional',document_mode:'required'}),false);assert.equal(api.eligible({name_mode:'optional',document_mode:'off'}),true);
});
test('token digital de check-in é idempotente, separado do código da reserva e sem PII',()=>{
 const h=digital.hash(token()),secret='test-only-secret-1234567890';const a=api.tokenForTicket(h,secret);assert.match(a,/^[A-Za-z0-9_-]{43}$/);assert.equal(a,api.tokenForTicket(h,secret));assert.notEqual(a,api.tokenForTicket(digital.hash(token()),secret));assert.notEqual(a,h);assert.notEqual(api.deviceHash(8,a),api.deviceHash(9,a))
});
function fixture(){
 const logs=[],appointments=[],slotA={id:10,unit_id:4,service_id:8,active:true,capacity:1,starts_at:new Date(Date.now()+3600000),ends_at:new Date(Date.now()+4500000),early_minutes:15,late_minutes:10},slotB={...slotA,id:11,starts_at:new Date(Date.now()+5400000),ends_at:new Date(Date.now()+6300000)},slots=[slotA,slotB],state={queue:[],currents:{},counters:{},history:[]};
 const db={query:async(s,p=[])=>{logs.push([s,p]);if(s.startsWith('SELECT name_mode,document_mode'))return {rows:[{name_mode:'off',document_mode:'off'}],rowCount:1};
 if(s.startsWith('SELECT a.id,a.unit_id')&&s.includes('WHERE a.booking_hash')){const a=appointments.find(x=>x.booking_hash===p[0]);return {rows:a?[{...a,...pickSlot(a.slot_id)}]:[],rowCount:a?1:0}}
 if(s.startsWith('SELECT * FROM flow_appointment_slots')){const x=slots.find(t=>String(t.id)===String(p[0])&&String(t.service_id)===String(p[1]));return {rows:x?[x]:[],rowCount:x?1:0}}
 if(s.startsWith('SELECT count(*)::int AS occupied'))return {rows:[{occupied:appointments.filter(a=>a.slot_id===p[0]&&['reserved','checked_in'].includes(a.status)).length}]};
 if(s.startsWith('SELECT 1 FROM flow_appointments a JOIN'))return {rows:[],rowCount:0};
 if(s.startsWith('INSERT INTO flow_appointments(')){const a={id:crypto.randomUUID(),unit_id:p[0],service_id:p[1],slot_id:p[2],booking_hash:p[3],device_hash:p[4],status:'reserved',return_from_journey_id:p[5]};appointments.push(a);return {rows:[a],rowCount:1}}
 if(s.startsWith('UPDATE flow_appointments SET slot_id')){appointments.find(x=>x.id===p[0]).slot_id=p[1];return {rows:[],rowCount:1}}
 if(s.startsWith("UPDATE flow_appointments SET status='cancelled'"))appointments.find(x=>x.id===p[0]).status='cancelled';
 if(s.startsWith("UPDATE flow_appointments SET status='no_show'"))appointments.find(x=>x.id===p[0]).status='no_show';
 if(s.startsWith("UPDATE flow_appointments SET status='checked_in'"))Object.assign(appointments.find(x=>x.id===p[0]),{status:'checked_in',journey_id:p[1],ticket_code:p[2]});
 if(s.startsWith('SELECT revision,state'))return {rows:[{revision:0,state}],rowCount:1};
 return {rows:[],rowCount:1}},release(){}};
 function pickSlot(id){const x=slots.find(s=>s.id===id);return {starts_at:x.starts_at,ends_at:x.ends_at,early_minutes:x.early_minutes,late_minutes:x.late_minutes}}
 return {db,slots,appointments,logs,state}
}
test('reserva usa token hash e bloqueio de horário, replay não duplica e lotação é respeitada',async()=>{
 const f=fixture(),t=token(),input={bookingToken:t,slotId:10,deviceId:token()};const a=await api.reserve(f.db,scope,policy,input,null);
 assert.equal(a.status,'reserved');assert.equal(a.booking_hash,digital.hash(t));assert.doesNotMatch(JSON.stringify(f.logs),new RegExp(t));assert.equal((await api.reserve(f.db,scope,policy,input,null)).id,a.id);assert.equal(f.appointments.length,1);
 assert.ok(f.logs.some(([s])=>s.startsWith('SELECT * FROM flow_appointment_slots')&&s.endsWith('FOR UPDATE')));
 await assert.rejects(api.reserve(f.db,scope,policy,{...input,bookingToken:token()},null),/lotado|indisponível/);
});
test('reagendamento preserva ID, transfere vaga e registra evento; cancelamento libera vaga',async()=>{
 const f=fixture(),a=await api.reserve(f.db,scope,policy,{bookingToken:token(),slotId:10}, {id:1});
 const b=await api.changeBooking(f.db,a,scope,policy,'reschedule',{slotId:11},{id:1});assert.equal(b.id,a.id);assert.equal(b.slot_id,11);
 const c=await api.reserve(f.db,scope,policy,{bookingToken:token(),slotId:10},{id:2});assert.equal(c.slot_id,10);
 const cancelled=await api.changeBooking(f.db,c,scope,policy,'cancel',{},null);assert.equal(cancelled.status,'cancelled');
 assert.equal((await api.reserve(f.db,scope,policy,{bookingToken:token(),slotId:10},{id:3})).slot_id,10);
 assert.ok(f.logs.some(([s,p])=>s.startsWith('INSERT INTO flow_appointment_events')&&p[1]==='reschedule'&&p[2]===10));
});
test('reserva por funcionário permite referência de retorno sem reutilizar jornada anterior',async()=>{
 const f=fixture(),prev=crypto.randomUUID(),a=await api.reserve(f.db,scope,policy,{bookingToken:token(),slotId:10},{id:1},prev);assert.equal(a.return_from_journey_id,prev);assert.equal(a.journey_id,undefined)
});
test('atraso e falta respeitam regras; cidadão não confirma presença sem declaração',async()=>{
 const f=fixture(),a=await api.reserve(f.db,scope,policy,{bookingToken:token(),slotId:10},{id:1});await assert.rejects(api.changeBooking(f.db,a,scope,policy,'checkin',{present:true},null),/ainda não disponível/);
 const current={...a,starts_at:new Date(Date.now()+1000)};await assert.rejects(api.changeBooking(f.db,current,scope,policy,'checkin',{present:false},null),/presença/);
 await assert.rejects(api.changeBooking(f.db,current,scope,policy,'no_show',{}, {id:1}),/Falta/);
 const late={...a,starts_at:new Date(Date.now()-3600000)};await assert.rejects(api.changeBooking(f.db,late,scope,policy,'checkin',{present:true},null),/atraso/);assert.equal((await api.changeBooking(f.db,late,scope,policy,'no_show',{}, {id:1})).status,'no_show')
});
test('check-in integra emissão existente uma única vez em runtime bloqueado e mantém prioridade',async()=>{
 const f=fixture(),a=await api.reserve(f.db,scope,policy,{bookingToken:token(),slotId:10},{id:1}),current={...a,starts_at:new Date(Date.now()+1000)};
 const old=tenant.issueTicket,record=journey.record,env=process.env.FLOW_ADMIN_TOKEN;process.env.FLOW_ADMIN_TOKEN='test-only-token-1234567890';let calls=0,events=0;const jid=crypto.randomUUID();
 try{tenant.issueTicket=async(db,args)=>{calls++;assert.equal(args.a.priority,'preferencial');assert.equal(args.a.serviceId,8);assert.equal(args.digitalToken,api.tokenForTicket(a.booking_hash));args.state.queue.push({journeyId:jid,code:'P-8-001'});return {eventTicket:{journeyId:jid,code:'P-8-001'},result:{code:'P-8-001'}}};journey.record=async()=>{events++};
 const b=await api.changeBooking(f.db,current,scope,policy,'checkin',{present:true,priority:'preferencial'},null);assert.equal(b.status,'checked_in');assert.equal(b.journey_id,jid);assert.equal(calls,1);assert.equal(events,1);assert.equal(f.state.queue.length,1);
 assert.equal((await api.changeBooking(f.db,b,scope,policy,'checkin',{present:true},null)).ticket_code,'P-8-001');assert.equal(calls,1);assert.ok(f.logs.some(([s])=>s.startsWith('SELECT revision,state')&&s.endsWith('FOR UPDATE')));
 }finally{tenant.issueTicket=old;journey.record=record;if(env===undefined)delete process.env.FLOW_ADMIN_TOKEN;else process.env.FLOW_ADMIN_TOKEN=env}
});
test('API pública recusa token inválido sem consultar banco e reserva com grant revogado',async()=>{
 const out=await api.publicEndpoint(req({action:'catalog',token:'bad'}),{},{pool:{connect:async()=>{throw Error('indevido')}},send});assert.equal(out.status,404);
 const db={query:async s=>s.startsWith('SELECT service_id')?{rows:[],rowCount:0}:{rows:[]},release(){}};const r=await api.publicEndpoint(req({action:'catalog',token:token()}),{},{pool:{connect:async()=>db},send});assert.equal(r.status,404);
});
test('staff rejeita sessão ausente e unidade de outra instituição antes de ler a agenda',async()=>{
 const old=auth.session,admin=auth.adminPageSession;try{auth.session=async()=>null;auth.adminPageSession=async()=>null;
 assert.equal((await api.staff(req(null,'/api/appointment-staff','GET'),{},{pool:{query(){throw Error('indevido')}},send})).status,403);
 auth.session=async()=>({role:'atendente',id:1,client_id:2});const pool={query:async()=>({rowCount:0})};
 assert.equal((await api.staff(req(null,'/api/appointment-staff?unit=7','GET'),{},{pool,send})).status,403)
 }finally{auth.session=old;auth.adminPageSession=admin}
});
test('novas interfaces usam marca oficial, retomam fila e não oferecem upload de documentos',()=>{
 const fs=require('node:fs'),path=require('node:path');for(const file of ['appointment.html','appointment-staff.html']){const a=fs.readFileSync(path.join(__dirname,'..',file),'utf8');assert.match(a,/anna-institutional-header/);assert.match(a,/anna-institutional-footer/);assert.match(a,/flow-pages\.css/);assert.doesNotMatch(a,/type="file"/i)}
});
