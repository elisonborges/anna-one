// Full HTTP entry-point tests with actual PostgreSQL WASM, schema-only Neon
// snapshot and synthetic fixtures. No network DB, mail, or production secrets.
// Optional: PGLITE_MODULE=/absolute/path/to/@electric-sql/pglite/dist/index.js node tests/homologation-http.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {performance} from 'node:perf_hooks';
const require=createRequire(import.meta.url);
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const here=new URL('.',import.meta.url);
await db.exec(fs.readFileSync(new URL('homologation-schema.sql',here),'utf8'));
await db.exec(fs.readFileSync(new URL('../migration-v1.6.0.sql',here),'utf8'));await db.exec(fs.readFileSync(new URL('../migration-portal-sso.sql',here),'utf8'));
const q=async(s,p=[])=>{const r=await db.query(s,p);return {rows:r.rows||[],rowCount:r.rows?.length||r.affectedRows||0}};
const one=async(s,p)=> (await q(s,p)).rows[0];
const h=x=>crypto.createHash('sha256').update(x).digest('hex');
const password='Teste-AnnA-2026!';
const salt=crypto.randomBytes(16).toString('hex'),hash=salt+':'+crypto.scryptSync(password,salt,64).toString('hex');
const clientA=(await one("INSERT INTO flow_clients(name,segment) VALUES('Instituição fictícia A','outro') RETURNING id")).id;
const clientB=(await one("INSERT INTO flow_clients(name,segment) VALUES('Instituição fictícia B','outro') RETURNING id")).id;
const unitA=(await one("INSERT INTO flow_client_units(client_id,name) VALUES($1,'Unidade A') RETURNING id",[clientA])).id;
const unitB=(await one("INSERT INTO flow_client_units(client_id,name) VALUES($1,'Unidade B') RETURNING id",[clientB])).id;
const svcA=(await one("INSERT INTO flow_client_services(client_id,unit_id,name,priority_enabled) VALUES($1,$2,'Entrada',true) RETURNING id",[clientA,unitA])).id;
const svcLocal=(await one("INSERT INTO flow_client_services(client_id,unit_id,name,priority_enabled) VALUES($1,$2,'Atendimento local',false) RETURNING id",[clientA,unitA])).id;
const svcFlow=(await one("INSERT INTO flow_client_services(client_id,unit_id,name) VALUES($1,$2,'Fluxo inicial') RETURNING id",[clientA,unitA])).id;
const svcEnd=(await one("INSERT INTO flow_client_services(client_id,unit_id,name) VALUES($1,$2,'Fluxo final') RETURNING id",[clientA,unitA])).id;
const svcIdent=(await one("INSERT INTO flow_client_services(client_id,unit_id,name) VALUES($1,$2,'Recepção identificada') RETURNING id",[clientA,unitA])).id;
const svcB=(await one("INSERT INTO flow_client_services(client_id,unit_id,name,priority_enabled) VALUES($1,$2,'Destino externo',true) RETURNING id",[clientB,unitB])).id;
const deskA=(await one("INSERT INTO flow_client_destinations(client_id,unit_id,name) VALUES($1,$2,'Guichê A') RETURNING id",[clientA,unitA])).id;
const deskB=(await one("INSERT INTO flow_client_destinations(client_id,unit_id,name) VALUES($1,$2,'Guichê B') RETURNING id",[clientB,unitB])).id;
for(const [c,u,email,role] of [[clientA,unitA,'admin-a@example.invalid','admin'],[clientA,unitA,'staff-a@example.invalid','atendente'],[clientB,unitB,'staff-b@example.invalid','atendente']]){
 const row=await one('INSERT INTO flow_users(client_id,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id',[c,email,hash,role]);
 await q('INSERT INTO flow_user_units(user_id,client_id,unit_id) VALUES($1,$2,$3)',[row.id,c,u])
}
const master='fc_'+crypto.randomBytes(32).toString('hex');await q("INSERT INTO flow_master_sessions(supabase_user_id,token_hash,expires_at,email) VALUES($1,$2,now()+interval '1 hour','master@example.invalid')",[crypto.randomUUID(),h(master)]);
const totem='fd_'+crypto.randomBytes(32).toString('hex'),terminal='fd_'+crypto.randomBytes(32).toString('hex'),tv='fd_'+crypto.randomBytes(32).toString('hex');
await q("INSERT INTO flow_devices(client_id,unit_id,name,kind,credential_hash) VALUES($1,$2,'Totem A','totem',$3)",[clientA,unitA,h(totem)]);
await q("INSERT INTO flow_devices(client_id,unit_id,name,kind,destination_id,credential_hash) VALUES($1,$2,'Terminal A','terminal',$3,$4)",[clientA,unitA,deskA,h(terminal)]);
const panel=await one("INSERT INTO flow_signage_profiles(client_id,unit_id,name) VALUES($1,$2,'TV A') RETURNING id,public_key",[clientA,unitA]);
await q('INSERT INTO flow_panel_service_links(panel_id,service_id) VALUES($1,$2)',[panel.id,svcA]);
await q("INSERT INTO flow_devices(client_id,unit_id,name,kind,panel_id,credential_hash) VALUES($1,$2,'TV A','tv',$3,$4)",[clientA,unitA,panel.id,h(tv)]);
// PGlite has one actual database connection; emulate pg Pool transaction ownership,
// ensuring all HTTP requests use real SQL and transactions, not fake query results.
let tail=Promise.resolve();
async function acquire(){let release;const prior=tail;tail=new Promise(r=>release=r);await prior;return release}
require('pg').Pool=class {
 async query(sql,params){const release=await acquire();try{return await q(sql,params)}finally{release()}}
 async connect(){const release=await acquire();return {query:q,release}}
};
process.env.DATABASE_URL='postgresql://synthetic:synthetic@127.0.0.1/synthetic';
process.env.FLOW_ADMIN_TOKEN='local-only-homologation-secret-0123456789';
process.env.FLOW_ISSUE_KEY='local-only-issue-secret-0123456789';
process.env.FLOW_RECEPTION_FINGERPRINT_KEY='local-only-reception-secret-0123456789';
process.env.PORT=String(38000+Math.floor(Math.random()*1000));
const delivered=[];const mail=require('../report-mail');mail.ready=()=>true;mail.deliver=async(kind,data)=>{delivered.push({kind,data});return {id:'synthetic'}};
const server=require('../server.js');if(!server.listening)await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port,headers=(t,d)=>({...t?{Authorization:'Bearer '+t}:{},...d?{'X-Flow-Device':d}:{}});
let count=0;
async function http(path,expected,body,token,device){
 const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...headers(token,device)},body:body?JSON.stringify(body):undefined});
 const x=await r.json();count++;assert.equal(r.status,expected,path+': '+JSON.stringify(x));return x
}
const tenant=(unit,body,token,device,expected=200)=>http('/api/tenant?unit='+unit,expected,body,token,device);
const iid=()=>crypto.randomUUID(),issue=(serviceId,requestId=iid(),priority='normal')=>({type:'issue',serviceId,requestId,priority});
const expected=t=>({expectedCode:t.code,expectedCalledAt:t.calledAt,expectedJourneyId:t.journeyId});
async function login(clientId,email){const u=await one('SELECT id FROM flow_users WHERE client_id=$1 AND email=$2',[clientId,email]);const token='f_'+crypto.randomBytes(32).toString('hex');await q("INSERT INTO flow_sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",[u.id,h(token)]);return token}
async function grant(client,key,enabled=true,revision=0,units=null){return http('/api/features?client='+client,200,{action:'entitlement',feature:key,allowed:enabled,unitIds:units,revision},master)}
try{
 await http('/api/login',403,{clientId:clientA,email:'nao-existe@example.invalid',password:'wrong-password'});
 const admin=await login(clientA,'admin-a@example.invalid'),staffA=await login(clientA,'staff-a@example.invalid'),staffB=await login(clientB,'staff-b@example.invalid');
 assert.equal((await http('/api/health'.replace('/api',''),200)).version,'1.6.0');
 await http('/api/features?client='+clientB,403,null,admin);
 await http('/api/features?client='+clientA,403,{action:'entitlement',feature:'digital_ticket',allowed:true,unitIds:null,revision:0},admin);
 await http('/api/features',403,null,staffA);
 for(const k of ['digital_ticket','reception','centers','shared_desks','contingency','supervision','integrations','appointments','workflows','web_entry','reports','experience'])await grant(clientA,k);
 for(const k of ['centers','shared_desks','digital_ticket'])await grant(clientB,k);
 await http('/api/digital-ticket-settings?unit='+unitA,200,{action:'policy',enabled:true,print_qr:true,validity_minutes:360},admin);
 await http('/api/digital-ticket-settings?unit='+unitB,403,{action:'policy',enabled:true,print_qr:true,validity_minutes:360},admin);
 await tenant(unitA,null,null,totem,403);
 await tenant(unitA,null,null,terminal,403);
 await tenant(unitB,null,staffA,null,403);
 await tenant(unitA,issue(svcLocal,iid(),'preferencial'),null,totem,400);
 const normal=issue(svcA),repeat=await Promise.all([tenant(unitA,normal,null,totem),tenant(unitA,normal,null,totem)]);
 assert.equal(repeat[0].result.code,repeat[1].result.code);assert.equal(repeat[0].result.digitalTicket.token,repeat[1].result.digitalTicket.token);assert(repeat.some(x=>x.replayed));assert(!('state' in repeat[0]));
 const qr=repeat[0].result.digitalTicket.token;
 await tenant(unitA,{...normal,priority:'preferencial'},null,totem,409);
 await tenant(unitA,{type:'recover_issue',requestId:normal.requestId,serviceId:svcA},staffA,null,404);
 const recovery=await tenant(unitA,{type:'recover_issue',requestId:normal.requestId,serviceId:svcA},null,totem);assert.equal(recovery.result.code,repeat[0].result.code);
 const abandoned=issue(svcA);assert.equal((await tenant(unitA,{type:'abandon_issue',requestId:abandoned.requestId,serviceId:svcA},null,totem)).status,'abandoned');await tenant(unitA,abandoned,null,totem,409);
 const priority=await tenant(unitA,issue(svcA,iid(),'preferencial'),null,totem);
 let called=await tenant(unitA,{type:'call',serviceId:svcA,destinationId:deskA},staffA,terminal);let ticket=called.state.currents[String(deskA)];assert.equal(ticket.code,priority.result.code);
 await tenant(unitA,{type:'finish',destinationId:deskA,expectedCode:'stale',expectedCalledAt:ticket.calledAt},staffA,terminal,409);
 await tenant(unitA,{type:'recall',destinationId:deskA,...expected(ticket)},staffA,terminal);
 await tenant(unitA,{type:'no_show',destinationId:deskA,...expected(ticket)},staffA,terminal);
 const n=(await tenant(unitA,null,staffA,terminal)).state.noShows[0];await tenant(unitA,{type:'return_queue',code:n.code,expectedNoShowAt:n.noShowAt,expectedJourneyId:n.journeyId},staffA,terminal);
 called=await tenant(unitA,{type:'call',serviceId:svcA,destinationId:deskA},staffA,terminal);ticket=called.state.currents[String(deskA)];
 await tenant(unitA,{type:'transfer',destinationId:deskA,targetServiceId:svcLocal,...expected(ticket)},staffA,terminal);
 ticket=(await tenant(unitA,{type:'call',serviceId:svcLocal,destinationId:deskA},staffA,terminal)).state.currents[String(deskA)];
 await tenant(unitA,{type:'finish',destinationId:deskA,...expected(ticket)},staffA,terminal);
 // Authorized cross-institution handoff with unchanged code, acceptance and finish.
 const center=(await one("INSERT INTO flow_centers(owner_client_id,name) VALUES($1,'Central fictícia') RETURNING id",[clientA])).id;
 for(const [c,u] of [[clientA,unitA],[clientB,unitB]]){const o=(await one("INSERT INTO flow_organs(center_id,participant_client_id,name) VALUES($1,$2,$3) RETURNING id",[center,c,'Órgão '+c])).id;await q('INSERT INTO flow_organ_units(organ_id,participant_client_id,unit_id) VALUES($1,$2,$3)',[o,c,u])}
 const route=(await one('INSERT INTO flow_center_routes(center_id,source_service_id,target_service_id,require_acceptance) VALUES($1,$2,$3,true) RETURNING id',[center,svcA,svcB])).id;
 ticket=(await tenant(unitA,{type:'call',serviceId:svcA,destinationId:deskA},staffA,terminal)).state.currents[String(deskA)];assert.equal(ticket.code,repeat[0].result.code);
 await http('/api/center-transfer?unit='+unitA,200,{routeId:route,destinationId:deskA,reason:'Teste sintético',expectedCode:ticket.code,expectedCalledAt:ticket.calledAt},staffA,terminal);
 await tenant(unitB,{type:'call',serviceId:svcB,destinationId:deskB},staffB,null,400);
 const incoming=await http('/api/center-handoff?unit='+unitB,200,null,staffB);assert.equal(incoming.pending[0].journeyId,ticket.journeyId);
 await http('/api/center-handoff?unit='+unitB,200,{action:'accept',journeyId:ticket.journeyId},staffB);
 const other=(await tenant(unitB,{type:'call',serviceId:svcB,destinationId:deskB},staffB)).state.currents[String(deskB)];assert.equal(other.code,ticket.code);
 await tenant(unitB,{type:'finish',destinationId:deskB,...expected(other)},staffB);
 const report=await http('/api/digital-ticket',200,{token:qr});assert.equal(report.status,'concluida');assert.match(report.protocol,/^FL-/);assert(!JSON.stringify(report).includes('journeyId'));
 // Linked TV only exposes display projection.
 await http('/api/panel?key='+panel.public_key,403);
 const display=await http('/api/panel?key='+panel.public_key,200,null,null,tv);assert(!JSON.stringify(display).includes('journeyId'));assert(!JSON.stringify(display).includes(qr));

 // Existing completion protocol and email verification with a local fake provider only.
 await http('/api/journey-report-settings?unit='+unitA,200,{action:'policy',enabled:true,request_hours:24,link_minutes:30},admin);
 const reportId=iid(),email='ficticio@example.invalid';
 await http('/api/journey-report',200,{action:'request',ticketToken:qr,requestId:reportId,email});
 assert.equal(delivered.length,1);const verifyCode=delivered[0].data.code;
 const verified=await http('/api/journey-report',200,{action:'verify',ticketToken:qr,requestId:reportId,email,code:verifyCode});
 assert.equal(delivered.length,2);const downloadToken=delivered[1].data.token||verified.token||verified.downloadToken;
 if(downloadToken){const r=await http('/api/journey-report',200,{action:'download',downloadToken});assert(!JSON.stringify(r).includes(email))}
 // Required identification is stored separately and never exposed in runtime or receipt.
 await http('/api/reception?unit='+unitA+'&service='+svcIdent,200,{name_mode:'required',document_mode:'required',triage_enabled:false,view_mode:'issuer',retention_days:30},admin);
 const person=await tenant(unitA,{...issue(svcIdent),reception:{name:'Pessoa fictícia',documentKind:'RG',document:'TESTE1234'}},staffA);
 assert(!JSON.stringify(person).includes('Pessoa fictícia'));assert(!JSON.stringify(person).includes('TESTE1234'));
 const privateRow=await one('SELECT person_name,document_mask FROM flow_reception_records WHERE unit_id=$1',[unitA]);assert.equal(privateRow.person_name,'Pessoa fictícia');
 // Real DB trigger prevents two logical desks occupying the same physical station.
 const group=(await one("INSERT INTO flow_shared_desks(center_id,name) VALUES($1,'Posto físico compartilhado') RETURNING id",[center])).id;
 await q('INSERT INTO flow_shared_desk_members(destination_id,desk_id,service_ids) VALUES($1,$2,$3)',[deskA,group,[svcA]]);
 await q('INSERT INTO flow_shared_desk_members(destination_id,desk_id,service_ids) VALUES($1,$2,$3)',[deskB,group,[svcB]]);
 await tenant(unitA,issue(svcA),null,totem);await tenant(unitB,issue(svcB),staffB);
 const sharedA=(await tenant(unitA,{type:'call',serviceId:svcA,destinationId:deskA},staffA,terminal)).state.currents[String(deskA)];
 await tenant(unitB,{type:'call',serviceId:svcB,destinationId:deskB},staffB,null,400);
 await tenant(unitA,{type:'finish',destinationId:deskA,...expected(sharedA)},staffA,terminal);
 const sharedB=(await tenant(unitB,{type:'call',serviceId:svcB,destinationId:deskB},staffB)).state.currents[String(deskB)];
 await tenant(unitB,{type:'finish',destinationId:deskB,...expected(sharedB)},staffB);
 await q('UPDATE flow_shared_desk_members SET active=false WHERE desk_id=$1',[group]);
 // Versioned mandatory workflow rejects premature finish and advances via permitted transition.
 await http('/api/workflows?unit='+unitA,200,{action:'publish',definition:{name:'Fluxo fictício',startServiceId:svcFlow,nodes:[{serviceId:svcFlow,required:true,role:'equipe',deadlineMinutes:10},{serviceId:svcEnd,required:true,role:'equipe',deadlineMinutes:10}],edges:[{from:svcFlow,to:svcEnd,outcome:'sempre',approval:false}]}},admin);
 await tenant(unitA,issue(svcFlow),null,totem);
 let w=(await tenant(unitA,{type:'call',serviceId:svcFlow,destinationId:deskA},staffA,terminal)).state.currents[String(deskA)];
 await tenant(unitA,{type:'finish',destinationId:deskA,...expected(w)},staffA,terminal,409);
 await tenant(unitA,{type:'transfer',destinationId:deskA,targetServiceId:svcEnd,...expected(w)},staffA,terminal);
 w=(await tenant(unitA,{type:'call',serviceId:svcEnd,destinationId:deskA},staffA,terminal)).state.currents[String(deskA)];
 await tenant(unitA,{type:'finish',destinationId:deskA,...expected(w)},staffA,terminal);
 assert.equal((await one('SELECT status FROM flow_workflow_runs WHERE journey_id=$1',[w.journeyId])).status,'finished');
 // Public appointment booking, full slot capacity and idempotent check-in.
 const ap='/api/appointment-staff?unit='+unitA+'&service='+svcLocal;
 await http(ap,200,{action:'policy',enabled:true,public_booking:true,public_checkin:true,duration_minutes:15,capacity:1,early_minutes:15,late_minutes:10,instructions:'Teste',checklist:''},admin);
 const startLocal=new Date(Date.now()+2*60000-3*3600000).toISOString().slice(0,16);
 await http(ap,200,{action:'create_slots',startLocal,count:1},admin);
 const linkAp=(await http(ap,200,{action:'generate_link'},admin)).token;
 const catAp=await http('/api/appointments',200,{action:'catalog',token:linkAp});assert.equal(catAp.slots.length,1);
 const booking=crypto.randomBytes(32).toString('base64url'),deviceId=crypto.randomBytes(32).toString('base64url');
 await http('/api/appointments',200,{action:'reserve',token:linkAp,bookingToken:booking,deviceId,slotId:catAp.slots[0].id});
 await http('/api/appointments',409,{action:'reserve',token:linkAp,bookingToken:crypto.randomBytes(32).toString('base64url'),deviceId:crypto.randomBytes(32).toString('base64url'),slotId:catAp.slots[0].id});
 const check=await http('/api/appointments',200,{action:'checkin',token:booking,present:true,priority:'normal'});
 const againCheck=await http('/api/appointments',200,{action:'checkin',token:booking,present:true,priority:'normal'});assert.equal(check.ticketCode,againCheck.ticketCode);assert.equal(check.status,'checked_in');
 // Public QR entrance and retry use same authoritative queue.
 await http('/api/queue-entry-settings?unit='+unitA,200,{action:'policy',enabled:true,mode:'onsite',service_ids:[svcA],weekdays:[1,2,3,4,5,6,7],opens_at:'00:00',closes_at:'23:59',daily_limit:100,device_limit:5,waiting_limit:100,onsite_minutes:10,remote_days:30},admin);
 // Make the fixture independent of the 23:59 daily closing minute.
 const hLocal=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Fortaleza',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
 if(hLocal==='23:59')await q("UPDATE flow_client_runtime SET state=jsonb_set(state,'{ticketSettings}',jsonb_build_object('timezone','America/Noronha')) WHERE unit_id=$1",[unitA]);
 const web=(await http('/api/queue-entry-settings?unit='+unitA,200,{action:'generate'},admin)).token;
 const webReq={action:'issue',entryToken:web,requestId:crypto.randomBytes(32).toString('base64url'),deviceId:crypto.randomBytes(32).toString('base64url'),serviceId:svcA,priority:'normal',present:true};
 const w1=await http('/api/queue-entry',201,webReq),w2=await http('/api/queue-entry',200,webReq);assert.equal(w1.code,w2.code);assert(w2.alreadyIssued);
 const sup=await http('/api/supervision?unit='+unitA+'&days=1',200,null,admin);assert(sup.view.counts.waiting>0);

 // Contingency and integration credentials exercise actual SQL.
 await http('/api/contingency-admin?unit='+unitA,200,{action:'policy',enabled:true,batch_limit:2},admin);
 const batch=await http('/api/contingency-device',200,{action:'allocate',batchId:iid(),serviceId:svcA,priority:'normal',count:1},null,totem);
 const g=batch.grants[0],at=new Date(g.allocated_at).toISOString();
 const first=await http('/api/contingency-device',200,{action:'sync',grantId:g.id,issuedAt:at},null,totem);
 const again=await http('/api/contingency-device',200,{action:'sync',grantId:g.id,issuedAt:at},null,totem);assert.equal(first.grant.official_code,again.grant.official_code);assert(again.grant.replayed);
 const integration=await http('/api/features?unit='+unitA,200,{action:'issue_token',label:'Connect fictício',days:1},admin);
 let feed=await http('/api/flow-integration/v1/events?after=0&limit=3',200,null,integration.token);assert.equal(feed.unitId,String(unitA));assert.equal(feed.events.length,3);assert(feed.hasMore);const ids=feed.events.map(e=>BigInt(e.eventId));assert(ids.every((x,i)=>!i||x>ids[i-1]));
 await http('/api/flow-integration/v1/snapshot',200,null,integration.token);
 await http('/api/features?unit='+unitA,200,{action:'revoke_token',id:integration.id},admin);
 await http('/api/flow-integration/v1/events',403,null,integration.token);
 // Central denial stops new digital QR without stopping printed ordinary issuance.
 await grant(clientA,'digital_ticket',false,1);
 const noQR=await tenant(unitA,issue(svcA),null,totem);assert(!noQR.result.digitalTicket);
 // Exercise 20 concurrent requests through actual HTTP (one embedded connection,
 // not a load claim for Render or Neon). One unique request => one issued event.
 const loadReq=issue(svcA),start=performance.now();
 const result=await Promise.all(Array.from({length:20},()=>tenant(unitA,loadReq,null,totem)));
 assert.equal(new Set(result.map(x=>x.result.code)).size,1);
 const rows=await q('SELECT count(*)::int AS total FROM flow_issue_requests WHERE unit_id=$1 AND request_id=$2 AND status=\'issued\'',[unitA,loadReq.requestId]);assert.equal(rows.rows[0].total,1);
 // Inactivated institution session is rejected.
 await q('UPDATE flow_clients SET active=false WHERE id=$1',[clientB]);await http('/api/me',401,null,staffB);
 await q('UPDATE flow_devices SET active=false,revoked_at=now() WHERE credential_hash=$1',[h(terminal)]);await tenant(unitA,null,staffA,terminal,403);
 await http('/api/logout',200,{},staffA);await http('/api/me',401,null,staffA);
 await q('UPDATE flow_clients SET active=false WHERE id=$1',[clientA]);await http('/api/digital-ticket',404,{token:qr});
 console.log(JSON.stringify({ok:true,httpAssertions:count,concurrentReplayRequests:20,elapsedMs:Math.round(performance.now()-start),fixtures:'synthetic only',schemaTables:68,database:'embedded PostgreSQL with Neon schema snapshot'}));
}finally{await new Promise(r=>server.close(r));await db.close()}
