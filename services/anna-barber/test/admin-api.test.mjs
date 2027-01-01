import {pushConfig,pushGuest,runPush,savePushAutomatic} from '../src/push-reminders.mjs';import {b64url} from '../../../shared/commercial-core/notification-push.mjs';
import test,{before,after} from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {makeWorker,authorizePilot} from '../src/worker.mjs';import {runWhatsApp,whatsappConfig,templatePayload,whatsappWebhook} from '../src/whatsapp.mjs';import {testConfig,testStatus,sendEmailTest} from '../src/email-test.mjs';import {emailConfig,emailGuest,runEmail,saveEmailAutomatic} from '../src/email-reminders.mjs';import {validateCatalogCommand} from '../src/catalog.mjs';
const org='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',sub='33333333-3333-4333-8333-333333333333',unit='44444444-4444-4444-8444-444444444444',pro='55555555-5555-4555-8555-555555555555',svc='66666666-6666-4666-8666-666666666666';const token='Bearer x.'+Buffer.from(JSON.stringify({sub,email:'fixture@example.invalid'})).toString('base64url')+'.x';
const env={PILOT_ORGANIZATION_ID:org,DATABASE_URL:'fixture-only',MASTER_AUTH:{fetch:async r=>{const p=new URL(r.url).pathname;const data=p==='/v1/auth/verify'?{authenticated:true,user_id:sub}:p==='/v1/admin/authorize'?{authenticated:true,admin_authorized:true}:p==='/v1/admin/institutions'?{items:[{id:org,status:'active',parent_institution_id:null}]}:null;return Response.json(data,{status:data?200:404});}}};const db=new PGlite();
function sql(strings,...params){return {query:strings.reduce((s,t,i)=>s+(i?'$'+i:'')+t,''),params,then(resolve,reject){return db.query(this.query,this.params).then(r=>r.rows).then(resolve,reject)}}};sql.transaction=async qs=>{await db.exec('BEGIN; SET LOCAL ROLE fixture_runtime;');try{const out=[];for(const q of qs)out.push((await db.query(q.query,q.params)).rows);await db.exec('COMMIT');return out}catch(e){await db.exec('ROLLBACK');throw e}};
const worker=makeWorker({createSql:()=>sql});const call=(path,body,auth=token,origin='https://annaone.com.br')=>worker.fetch(new Request('https://fixture.invalid'+path,{method:body?'POST':'GET',headers:{...(auth?{Authorization:auth}:{}),Origin:origin,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),env);
before(async()=>{await db.exec(await readFile(new URL('../db/migrations/001_foundation.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/002_admin_catalog.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/003_unit_branding.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/004_team_photo_shared_hours.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/005_calendar.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/006_journey.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/007_booking.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/008_booking_approval.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/009_queue.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/010_attendance.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/011_reminders.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/012_indicators.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/013_loyalty.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/014_direct_professional.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/015_automatic_reminders.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/016_email_reminders.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/017_email_homologation.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../db/migrations/018_push_reminders.sql',import.meta.url),'utf8'));await db.exec('CREATE ROLE fixture_runtime NOLOGIN; GRANT USAGE ON SCHEMA anna_barber TO fixture_runtime; GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA anna_barber TO fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.apply_hours_batch(uuid,uuid,smallint,smallint,smallint,smallint,smallint,boolean,jsonb) TO fixture_runtime; REVOKE UPDATE ON anna_barber.calendar_history FROM fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.apply_calendar_days(uuid,uuid,uuid,uuid,text,smallint,smallint,smallint,smallint,text,jsonb) TO fixture_runtime; REVOKE UPDATE ON anna_barber.journey_events FROM fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.record_journey(uuid,uuid,uuid,uuid,text,text,text,uuid,integer) TO fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.reserve_guest(uuid,uuid,uuid,date,smallint,uuid[],integer,integer,text,text,boolean,uuid,uuid,text,text,text),anna_barber.manage_guest(uuid,uuid,text,text,boolean) TO fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.booking_view(anna_barber.bookings),anna_barber.expire_pending(uuid,uuid),anna_barber.reserve_guest_v2(uuid,uuid,uuid,date,smallint,uuid[],integer,integer,text,text,boolean,uuid,uuid,text,text,text,uuid),anna_barber.reschedule_guest(uuid,uuid,text,text,date,smallint,integer,integer,uuid,uuid,text,text),anna_barber.decide_booking(uuid,uuid,uuid,uuid,integer,boolean,text) TO fixture_runtime; REVOKE UPDATE ON anna_barber.queue_events FROM fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.queue_view(anna_barber.queue_entries),anna_barber.join_queue(uuid,uuid,uuid,uuid[],text,text,text,text,uuid,uuid,text,text,text,boolean,uuid),anna_barber.queue_guest_status(uuid,uuid,text,text,boolean),anna_barber.transition_queue(uuid,uuid,uuid,integer,text,uuid,uuid),anna_barber.sync_booking_queue() TO fixture_runtime; REVOKE UPDATE ON anna_barber.attendance_revisions FROM fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.attendance_tab(uuid,uuid,uuid,uuid,uuid,text,integer,uuid,text,text,integer,integer) TO fixture_runtime; REVOKE UPDATE ON anna_barber.reminder_events FROM fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.manual_reminder(uuid,uuid,uuid,uuid,text,integer),anna_barber.revoke_reminder(uuid,uuid,text,text) TO fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.indicators(uuid,uuid,date,date,uuid),anna_barber.loyalty_card(uuid,uuid,text,uuid,uuid,uuid,text,integer,text) TO fixture_runtime; REVOKE UPDATE ON anna_barber.loyalty_visits,anna_barber.loyalty_cards FROM fixture_runtime; GRANT UPDATE(revoked_at) ON anna_barber.loyalty_cards TO fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.claim_auto_reminder(uuid,uuid,uuid,integer,integer),anna_barber.begin_auto_reminder(uuid,uuid,uuid) TO fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.email_budget(uuid,uuid,integer,integer),anna_barber.enroll_email(uuid,uuid,text,text,text,text,integer,integer),anna_barber.claim_email(uuid,uuid,uuid,integer,integer),anna_barber.begin_email(uuid,uuid,uuid,text) TO fixture_runtime; GRANT EXECUTE ON FUNCTION anna_barber.enroll_push(uuid,uuid,text,text,text,text,text),anna_barber.claim_push(uuid,uuid,uuid,int,int),anna_barber.begin_push(uuid,uuid,uuid),anna_barber.clear_push_after_booking(),anna_barber.clear_push_after_unit() TO fixture_runtime;')});after(()=>db.close());
test('anonymous, origin and inactive public booking denied',async()=>{assert.equal((await call('/v1/admin/catalog',null,null)).status,401);assert.equal((await call('/v1/admin/catalog',null,token,'https://other.invalid')).status,403);assert.equal((await call('/v1/booking')).status,404)});
test('Master resolves exact pilot and non-Master denied by default',async()=>{assert.equal((await authorizePilot(new Request('https://fixture.invalid',{headers:{Authorization:token}}),env)).role,'master');const e={...env,MASTER_AUTH:{fetch:async r=>Response.json(new URL(r.url).pathname==='/v1/auth/verify'?{authenticated:true,user_id:sub}:{authenticated:true,admin_authorized:false})}};await assert.rejects(authorizePilot(new Request('https://fixture.invalid',{headers:{Authorization:token}}),e),x=>x.status===403)});
test('admin only explicit grant, exact membership and matching subject',async()=>{const e={...env,PILOT_ADMIN_ENABLED:'true',MASTER_AUTH:{fetch:async r=>{const p=new URL(r.url).pathname;return Response.json(p==='/v1/auth/verify'?{authenticated:true,user_id:sub}:p==='/v1/admin/authorize'?{authenticated:true,admin_authorized:false}:p==='/v1/institution/me'?{authorized:true,institutions:[{id:org,role:'institution_admin'}],modules:[{code:'anna-barber'}]}:{institution_id:org,institution_status:'active',user:{id:sub,role:'institution_admin',active:true},modules:[{code:'anna-barber',status:'available',effective:true,user_enabled:true,institution_enabled:true}]})}}};assert.equal((await authorizePilot(new Request('https://fixture.invalid',{headers:{Authorization:token}}),e)).role,'institution_admin');const no={...e,MASTER_AUTH:{fetch:async r=>new URL(r.url).pathname==='/v1/institution/me'?Response.json({authorized:true,institutions:[{id:org,role:'institution_admin'},{id:other,role:'institution_admin'}],modules:[{code:'anna-barber'}]}):e.MASTER_AUTH.fetch(r)}};await assert.rejects(authorizePilot(new Request('https://fixture.invalid',{headers:{Authorization:token}}),no),x=>x.status===403);});
const u={id:unit,slug:'barbearia-ficticia',name:'Barbearia fictícia',description:'Fixture',color:'#198dff',active:true,revision:0};
test('persistent CRUD: unit, professional, service, custom assignment, shift and break',async()=>{assert.equal((await call('/v1/admin/units',u)).status,200);assert.equal((await call('/v1/admin/units',u)).status,409);assert.equal((await call('/v1/admin/professionals',{id:pro,unitId:unit,name:'Profissional',active:true,revision:0})).status,200);assert.equal((await call('/v1/admin/services',{id:svc,unitId:unit,title:'Corte',price:3000,duration:30,active:true,revision:0})).status,200);assert.equal((await call('/v1/admin/assignments',{unitId:unit,professionalId:pro,serviceId:svc,price:3500,duration:40,active:true,revision:0})).status,200);assert.equal((await call('/v1/admin/hours',{unitId:unit,professionalId:pro,weekday:1,start:'09:00',end:'18:00',breakStart:'12:00',breakEnd:'13:00',active:true,revision:0})).status,200);const data=await (await call('/v1/admin/catalog')).json();assert.equal(data.units[0].name,u.name);assert.equal(data.professionals.length,1);assert.equal(data.services[0].price,3000);assert.equal(data.assignments[0].duration,40);assert.equal(data.hours[0].breakStart,720);assert.equal(data.hours[0].breakEnd,780);});
test('optimistic revisions and inactivation preserve history',async()=>{assert.equal((await call('/v1/admin/units',{...u,name:'Atualizada',revision:1})).status,200);assert.equal((await call('/v1/admin/units',{...u,name:'Stale',revision:1})).status,409);assert.equal((await call('/v1/admin/services',{id:svc,unitId:unit,title:'Corte',price:3000,duration:30,active:false,revision:1})).status,200);const d=await (await call('/v1/admin/catalog')).json();assert.equal(d.units[0].name,'Atualizada');assert.equal(d.services[0].active,false);assert.equal(d.services[0].revision,2);assert.equal(d.assignments.length,1)});
test('reject foreign tenant, forbidden fields and invalid hours',async()=>{assert.throws(()=>validateCatalogCommand('units',{...u,organizationId:other}));assert.equal((await call('/v1/admin/professionals',{id:pro,unitId:other,name:'Cross',active:true,revision:0})).status,409);assert.equal((await call('/v1/admin/hours',{unitId:unit,professionalId:pro,weekday:2,start:'09:00',end:'18:00',breakStart:'12:00',breakEnd:'11:00',active:true,revision:0})).status,400);assert.equal((await call('/v1/admin/units',{...u,public_enabled:true})).status,400);});

const tinyLogo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZqoAAAAASUVORK5CYII=';
test('branding persists, canonical contact and colors; legacy clients preserve fields',async()=>{
 const payload={...u,revision:2,name:'Salão fictício',secondaryColor:'#dc9a7f',instagram:'https://instagram.com/salao.exemplo/?utm_source=foo',whatsapp:'(86) 99999-9999',logo:tinyLogo};
 const response=await call('/v1/admin/units',payload);assert.equal(response.status,200,await response.clone().text());
 const get=async()=>(await (await call('/v1/admin/catalog')).json()).units[0];
 let row=await get();assert.equal(row.secondaryColor,'#DC9A7F');assert.equal(row.instagram,'https://www.instagram.com/salao.exemplo/');assert.equal(row.whatsapp,'5586999999999');assert.equal(row.logo,tinyLogo);
 assert.equal((await call('/v1/admin/units',{...u,revision:3})).status,200);row=await get();assert.equal(row.logo,tinyLogo);assert.equal(row.secondaryColor,'#DC9A7F');
 assert.equal((await call('/v1/admin/units',{...u,revision:4,logo:'',instagram:'',whatsapp:''})).status,200);row=await get();assert.equal(row.logo,'');assert.equal(row.instagram,'');assert.equal(row.whatsapp,'');assert.equal(row.secondaryColor,'#DC9A7F');
});
test('reject unsafe image, social URL, invalid contact and oversized data',async()=>{
 for(const x of [{logo:'data:image/svg+xml;base64,AAAA'},{logo:'data:image/png;base64,AAAA'},{logo:'data:image/png;base64,'+'A'.repeat(33000)},{instagram:'https://instagram.com.attacker.invalid/profile'},{instagram:'javascript:alert(1)'},{instagram:'https://instagram.com/profile/posts'},{whatsapp:'123'},{secondaryColor:'red'}])assert.equal((await call('/v1/admin/units',{...u,revision:5,...x})).status,400,JSON.stringify(Object.keys(x)));
 assert.equal((await call('/v1/admin/units',{...u,revision:5,logo:'A'.repeat(50000)})).status,413);
 assert.equal((await call('/v1/admin/units',{...u,revision:5,logo:tinyLogo},null)).status,401);
});

test('professional portrait requires authorization, preserves legacy photo and supports removal',async()=>{
 const base={id:pro,unitId:unit,name:'Profissional',active:true,revision:1};
 assert.equal((await call('/v1/admin/professionals',{...base,photo:tinyLogo,photoConsent:false})).status,400);
 assert.equal((await call('/v1/admin/professionals',{...base,photo:'data:image/svg+xml;base64,AAAA',photoConsent:true})).status,400);
 assert.equal((await call('/v1/admin/professionals',{...base,photo:tinyLogo,photoConsent:true})).status,200);
 assert.equal((await call('/v1/admin/professionals',{...base,revision:2})).status,200);
 const get=async()=>(await (await call('/v1/admin/catalog')).json()).professionals[0];
 assert.equal((await get()).photo,tinyLogo);assert.equal((await get()).photoConsent,true);
 assert.equal((await call('/v1/admin/professionals',{...base,revision:3,photo:'',photoConsent:false})).status,200);assert.equal((await get()).photo,'');
});
test('shared hours are atomic, scoped and individually editable',async()=>{
 const pro2='77777777-7777-4777-8777-777777777777',pro3='88888888-8888-4888-8888-888888888888';
 for(const [id,name] of [[pro2,'Outra profissional'],[pro3,'Terceira']])assert.equal((await call('/v1/admin/professionals',{id,unitId:unit,name,revision:0,active:true})).status,200);
 const sched={unitId:unit,weekday:1,start:'10:00',end:'19:00',breakStart:'13:00',breakEnd:'14:00',active:true,members:[{professionalId:pro,revision:1},{professionalId:pro2,revision:0}]};
 let r=await call('/v1/admin/hours-batch',sched);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).count,2);
 let get=async()=>(await (await call('/v1/admin/catalog')).json()).hours;
 let rows=await get();assert.equal(rows.length,2);assert(rows.every(x=>x.start===600));
 assert.equal((await call('/v1/admin/hours-batch',{...sched,start:'08:00',members:[{professionalId:pro,revision:2},{professionalId:pro2,revision:0}]})).status,409);
 assert((await get()).every(x=>x.start===600));
 assert.equal((await call('/v1/admin/hours-batch',{...sched,start:'08:00',members:[{professionalId:pro,revision:2},{professionalId:other,revision:0}]})).status,409);
 assert((await get()).every(x=>x.start===600));
 assert.equal((await call('/v1/admin/hours-batch',{...sched,members:[{professionalId:pro,revision:2},{professionalId:pro,revision:2}]})).status,400);
 assert.equal((await call('/v1/admin/hours',{unitId:unit,professionalId:pro2,weekday:1,start:'11:00',end:'20:00',breakStart:null,breakEnd:null,active:true,revision:1})).status,200);
 rows=await get();assert.equal(rows.find(x=>x.professionalId===pro2).start,660);assert.equal(rows.find(x=>x.professionalId===pro).start,600);
 assert.equal((await call('/v1/admin/hours-batch',sched,null)).status,401);
 const grant=(await db.query("SELECT has_function_privilege('public','anna_barber.apply_hours_batch(uuid,uuid,smallint,smallint,smallint,smallint,smallint,boolean,jsonb)','EXECUTE') AS allowed")).rows[0];assert.equal(grant.allowed,false);
});

test('calendar ranges are atomic, audited, override and restore recurring hours',async()=>{
 const path='/v1/admin/calendar',query=path+'?unitId='+unit+'&professionalId='+pro+'&month=2027-01';
 const payload={unitId:unit,professionalId:pro,month:'2027-01',mode:'closed',days:[{day:'2027-01-04',revision:0},{day:'2027-01-05',revision:0}],reason:'Folga fictícia',start:'09:00',end:'18:00',breakStart:null,breakEnd:null};
 assert.equal((await call(query,null,null)).status,401);assert.equal((await call(query.replace(pro,other))).status,404);
 let r=await call(path,payload);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).count,2);
 const get=async()=>(await (await call(query)).json());let data=await get();assert.equal(data.weekly[0].start,600);assert(data.exceptions.every(x=>x.mode==='closed'));
 assert.equal((await call(path,{...payload,mode:'working',days:[{day:'2027-01-04',revision:1},{day:'2027-01-05',revision:0}]})).status,409);assert((await get()).exceptions.every(x=>x.mode==='closed'));
 assert.equal((await call(path,{...payload,mode:'working',days:[{day:'2027-01-04',revision:1}],start:'12:00',end:'20:00'})).status,200);
 assert.equal((await get()).exceptions.find(x=>x.day==='2027-01-04').start,720);
 assert.equal((await call(path,{...payload,mode:'inherit',days:[{day:'2027-01-04',revision:2}]})).status,200);
 data=await get();assert.equal(data.exceptions[0].mode,'inherit');assert.equal(data.exceptions[0].revision,3);assert.equal(data.weekly[0].start,600);
 assert.equal((await call(path,{...payload,days:[{day:'2027-02-01',revision:0}]})).status,400);
 assert.equal((await call(path,{...payload,days:[{day:'2027-01-32',revision:0}]})).status,400);
 assert.equal((await call(path,{...payload,professionalId:other})).status,409);
 assert.equal((await db.query('SELECT count(*)::int n FROM anna_barber.calendar_history')).rows[0].n,4);
 const priv=(await db.query("SELECT has_table_privilege('fixture_runtime','anna_barber.calendar_history','UPDATE') AS allowed")).rows[0];assert.equal(priv.allowed,false);
});
test('local holiday is informational, scoped and reversible without deleting',async()=>{
 const p={unitId:unit,day:'2027-01-04',label:'Feriado fictício',kind:'municipal',active:true,revision:0};assert.equal((await call('/v1/admin/calendar-holidays',p)).status,200);
 const q='/v1/admin/calendar?unitId='+unit+'&professionalId='+pro+'&month=2027-01';let data=await (await call(q)).json();assert.equal(data.holidays[0].label,p.label);assert.equal(data.weekly[0].start,600);
 assert.equal((await call('/v1/admin/calendar-holidays',{...p,revision:1,active:false})).status,200);data=await (await call(q)).json();assert.equal(data.holidays[0].active,false);
 assert.equal((await call('/v1/admin/calendar-holidays',{...p,unitId:other})).status,409);
});

const profSubject='99999999-9999-4999-8999-999999999999';
const requestId=n=>'aaaaaaaa-aaaa-4aaa-8aaa-'+String(n).padStart(12,'0');
const profToken='Bearer x.'+Buffer.from(JSON.stringify({sub:profSubject,email:'profissional@example.invalid'})).toString('base64url')+'.x';
const centralFixture={...env,PILOT_PROFESSIONAL_ENABLED:'true',MASTER_AUTH:{fetch:async req=>{const u=new URL(req.url),isProf=req.headers.get('Authorization')===profToken;
 if(u.pathname==='/v1/auth/verify')return Response.json({authenticated:true,user_id:isProf?profSubject:sub});
 if(u.pathname==='/v1/admin/authorize')return Response.json({authenticated:true,admin_authorized:!isProf});
 if(u.pathname==='/v1/admin/institutions')return Response.json({items:[{id:org,status:'active',parent_institution_id:null}]});
 if(u.pathname==='/v1/institution/me')return Response.json({authorized:true,institutions:[{id:org,role:'member'}],modules:[{code:'anna-barber'}]});
 if(u.pathname==='/v1/admin/user-modules')return Response.json({institution_id:org,institution_status:'active',user:{id:profSubject,email:'profissional@example.invalid',role:'member',active:true},modules:[{code:'anna-barber',status:'available',effective:true,user_enabled:true,institution_enabled:true}]});
 return Response.json({}, {status:404});}}};
const journeyCall=(path,body,auth=token,e=centralFixture)=>worker.fetch(new Request('https://fixture.invalid'+path,{method:body?'POST':'GET',headers:{...(auth?{Authorization:auth}:{}),Origin:'https://annaone.com.br',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),e);
test('admin journey lifecycle is explicit, idempotent and immutable',async()=>{
 const path='/v1/admin/journey',q=path+'?unitId='+unit+'&professionalId='+pro,b={unitId:unit,professionalId:pro,reason:'Registro fictício',revision:0,requestId:requestId(1),action:'start'};
 assert.equal((await journeyCall(q,null,null)).status,401);assert.equal((await journeyCall(path,{...b,reason:''})).status,400);
 let r=await journeyCall(path,b);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).state,'working');
 r=await journeyCall(path,b);assert.equal((await r.json()).replayed,true);
 assert.equal((await journeyCall(path,{...b,requestId:requestId(2)})).status,409);
 for(const [action,revision,n,state] of [['pause',1,3,'paused'],['resume',2,4,'working'],['end',3,5,'ended'],['note',4,6,'ended']]){const r=await journeyCall(path,{...b,action,revision,requestId:requestId(n)});assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).state,state);}
 const data=await (await journeyCall(q)).json();assert.equal(data.current.state,'ended');assert.equal(data.events.length,5);assert(data.events.every(x=>x.source==='admin'&&x.eventAt));
 assert.equal((await journeyCall(path,{...b,requestId:requestId(7),revision:5})).status,409);
 assert.equal((await db.query("SELECT has_table_privilege('fixture_runtime','anna_barber.journey_events','UPDATE') AS allowed")).rows[0].allowed,false);
});
test('professional account is linked, self-only, requires current portal entitlement and explicit pilot gate',async()=>{
 const p2='77777777-7777-4777-8777-777777777777',lp='/v1/admin/professional-link',self='/v1/professional/journey',b={unitId:unit,professionalId:p2,email:'profissional@example.invalid',active:true,revision:0};
 assert.equal((await journeyCall(self,null,profToken,{...centralFixture,PILOT_PROFESSIONAL_ENABLED:'false'})).status,403);
 assert.equal((await journeyCall(self,null,profToken)).status,403);
 const deniedGrant={...centralFixture,MASTER_AUTH:{fetch:async req=>new URL(req.url).pathname==='/v1/admin/user-modules'?Response.json({institution_id:org,institution_status:'active',user:{id:profSubject,email:'profissional@example.invalid',role:'member',active:true},modules:[]}):centralFixture.MASTER_AUTH.fetch(req)}};
 assert.equal((await journeyCall(lp,b,token,deniedGrant)).status,403);
 let r=await journeyCall(lp,b);assert.equal(r.status,200,await r.clone().text());
 const d=await (await journeyCall(self,null,profToken)).json();assert.equal(d.name,'Outra profissional');assert.equal(d.link,undefined);
 assert.equal((await journeyCall('/v1/admin/catalog',null,profToken)).status,403);
 assert.equal((await journeyCall(self,{action:'start',revision:0,requestId:requestId(8),professionalId:pro},profToken)).status,400);
 r=await journeyCall(self,{action:'start',revision:0,requestId:requestId(8)},profToken);assert.equal(r.status,200,await r.clone().text());
 assert.equal((await journeyCall(self,{action:'pause',revision:1,requestId:requestId(9)},profToken)).status,200);
 const revoked={...centralFixture,MASTER_AUTH:{fetch:async req=>new URL(req.url).pathname==='/v1/institution/me'?Response.json({authorized:true,institutions:[{id:org,role:'member'}],modules:[]}):centralFixture.MASTER_AUTH.fetch(req)}};
 assert.equal((await journeyCall(self,null,profToken,revoked)).status,403);
 assert.equal((await journeyCall(lp,{...b,active:false,revision:1})).status,200);assert.equal((await journeyCall(self,null,profToken)).status,403);
 const admin=await (await journeyCall('/v1/admin/journey?unitId='+unit+'&professionalId='+p2)).json();assert.equal(admin.current.state,'paused');assert.equal(admin.events.length,2);
});

const bookingUnit='12121212-1212-4121-8121-121212121212',bookingPro='13131313-1313-4131-8131-131313131313',bookingSvc='14141414-1414-4141-8141-141414141414',guestSlug='agenda-ficticia';
const bookingEnv={...env,PILOT_BOOKING_ENABLED:'true',BOOKING_LIMIT:{limit:async()=>({success:true})}};
const publicCall=(path,body,e=bookingEnv)=>worker.fetch(new Request('https://fixture.invalid/v1/public/units/'+guestSlug+path,{method:body?'POST':'GET',headers:{'CF-Connecting-IP':'192.0.2.1',Origin:'https://annaone.com.br',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),e);
const adminBookingCall=(path,body)=>worker.fetch(new Request('https://fixture.invalid'+path,{method:body?'POST':'GET',headers:{Authorization:token,Origin:'https://annaone.com.br',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),bookingEnv);
test('seven-day guest availability, publication, atomic reservation and private token cancellation',async()=>{
 const u={id:bookingUnit,slug:guestSlug,name:'Agenda fictícia',description:'Teste',color:'#198DFF',active:true,revision:0};
 assert.equal((await adminBookingCall('/v1/admin/units',u)).status,200);
 assert.equal((await publicCall('')).status,404);
 assert.equal((await adminBookingCall('/v1/admin/professionals',{id:bookingPro,unitId:bookingUnit,name:'Nina',active:true,revision:0})).status,200);
 assert.equal((await adminBookingCall('/v1/admin/services',{id:bookingSvc,unitId:bookingUnit,title:'Manicure',price:3000,duration:30,active:true,revision:0})).status,200);
 assert.equal((await adminBookingCall('/v1/admin/assignments',{unitId:bookingUnit,professionalId:bookingPro,serviceId:bookingSvc,price:3500,duration:40,active:true,revision:0})).status,200);
 for(let weekday=0;weekday<7;weekday++)assert.equal((await adminBookingCall('/v1/admin/hours',{unitId:bookingUnit,professionalId:bookingPro,weekday,start:'09:00',end:'18:00',breakStart:'12:00',breakEnd:'13:00',active:true,revision:0})).status,200);
 assert.equal((await adminBookingCall('/v1/admin/publication',{unitId:bookingUnit,enabled:true,revision:1})).status,200);
 const cat=await (await publicCall('')).json();assert.equal(cat.professionals[0].name,'Nina');assert.equal(cat.services[0].price,3500);assert.equal(cat.unit.id,undefined);
 const q='/availability?professionalId='+bookingPro+'&services='+bookingSvc;const av=await (await publicCall(q)).json();assert.equal(av.days.length,7);const d=av.days[1].day;assert(av.days[1].starts.includes(540));assert(!av.days[1].starts.includes(705));assert(!av.days[1].starts.includes(720));
 const body={professionalId:bookingPro,services:[bookingSvc],day:d,start:540,expectedTotal:3500,expectedDuration:40,name:'Cliente fictício',phone:'(99) 00000-0000',reminder:false,requestId:requestId(101),token:'a'.repeat(64)};
 assert.equal((await publicCall('/bookings',{...body,expectedTotal:1})).status,409);let r=await publicCall('/bookings',body);assert.equal(r.status,201,await r.clone().text());const booked=await r.json();assert.equal(booked.total,3500);assert.equal(booked.end,580);assert.equal(booked.customer_name,undefined);
 r=await publicCall('/bookings',body);assert.equal((await r.json()).code,booked.code);
 assert.equal((await publicCall('/bookings',{...body,requestId:requestId(102),token:'b'.repeat(64)})).status,409);
 assert.equal((await publicCall('/bookings',{...body,requestId:requestId(103),start:555,token:'b'.repeat(64)})).status,409);
 assert.equal((await publicCall('/manage',{code:booked.code,token:'b'.repeat(64),cancel:false})).status,404);
 assert.equal((await publicCall('/manage',{code:booked.code,token:body.token,cancel:false})).status,200);
 assert.equal((await publicCall('/manage',{code:booked.code,token:body.token,cancel:true})).status,200);assert.equal((await publicCall('/manage',{code:booked.code,token:body.token,cancel:true}).then(r=>r.json())).status,'canceled');
 assert((await (await publicCall(q)).json()).days[1].starts.includes(540));
 assert.equal((await adminBookingCall('/v1/admin/publication',{unitId:bookingUnit,enabled:false,revision:2})).status,200);
 assert.equal((await publicCall('')).status,404);
 assert.equal((await publicCall('/manage',{code:booked.code,token:body.token,cancel:false})).status,200);
 assert.equal((await publicCall('',null,{...bookingEnv,BOOKING_LIMIT:{limit:async()=>({success:false})}})).status,429);
 assert.equal((await publicCall('',null,{...bookingEnv,BOOKING_LIMIT:null})).status,503);
 assert.equal((await adminBookingCall('/v1/admin/units',{...u,slug:'outro-link',revision:3})).status,409);const admin=await (await adminBookingCall('/v1/admin/bookings?unitId='+bookingUnit)).json();assert.equal(admin.items.length,1);assert.equal(admin.items[0].phone,'5599000000000');assert.equal(admin.items[0].token_hash,undefined);
 assert.equal((await db.query('SELECT count(*)::int n FROM anna_barber.booking_slots WHERE active')).rows[0].n,0);
});

test('BAR-02 automatic reschedule preserves original on conflict and links old code to new',async()=>{
 assert.equal((await adminBookingCall('/v1/admin/publication',{unitId:bookingUnit,enabled:true,revision:3})).status,200);
 const av=await (await publicCall('/availability?professionalId='+bookingPro+'&services='+bookingSvc)).json(),day=av.days[2].day;
 const create=(start,n,t,phone='(99) 00000-0001')=>publicCall('/bookings',{professionalId:bookingPro,services:[bookingSvc],day,start,expectedTotal:3500,expectedDuration:40,name:'Cliente fictício',phone,reminder:false,requestId:requestId(n),token:t.repeat(64)});
 let r=await create(540,201,'c');assert.equal(r.status,201,await r.clone().text());const original=await r.json();r=await create(600,202,'d');assert.equal(r.status,201);
 const move={code:original.code,token:'c'.repeat(64),day,start:600,expectedTotal:3500,expectedDuration:40,requestId:requestId(203)};
 assert.equal((await publicCall('/reschedule',move)).status,409);let old=await (await publicCall('/manage',{code:original.code,token:move.token,cancel:false})).json();assert.equal(old.status,'confirmed');
 r=await publicCall('/reschedule',{...move,start:660});assert.equal(r.status,201,await r.clone().text());const newB=await r.json();assert.equal(newB.status,'confirmed');assert.equal(newB.previousCode,original.code);
 old=await (await publicCall('/manage',{code:original.code,token:move.token,cancel:false})).json();assert.equal(old.status,'rescheduled');assert.equal(old.replacementCode,newB.code);
 r=await publicCall('/reschedule',{...move,start:660});assert.equal((await r.json()).code,newB.code);
 assert.equal((await publicCall('/reschedule',{...move,start:690,requestId:requestId(204)})).status,409);
});
test('manual approval, expiry and reschedule hold retain original confirmed appointment',async()=>{
 assert.equal((await adminBookingCall('/v1/admin/booking-settings',{unitId:bookingUnit,mode:'manual',approvalMinutes:30,revision:4})).status,200);
 const av=await (await publicCall('/availability?professionalId='+bookingPro+'&services='+bookingSvc)).json(),day=av.days[3].day;
 const create=(start,n,t,phone='(99) 00000-0002')=>publicCall('/bookings',{professionalId:bookingPro,services:[bookingSvc],day,start,expectedTotal:3500,expectedDuration:40,name:'Cliente fictício',phone,reminder:false,requestId:requestId(n),token:t.repeat(64)});
 const read=async code=>(await (await adminBookingCall('/v1/admin/bookings?unitId='+bookingUnit)).json()).items.find(x=>x.code===code);
 const decide=async(code,approve)=>{const b=await read(code);return adminBookingCall('/v1/admin/booking-decision',{unitId:bookingUnit,id:b.id,revision:b.revision,approve,reason:approve?'':'Recusa fictícia'})};
 let r=await create(540,211,'e');assert.equal(r.status,201,await r.clone().text());const original=await r.json();assert.equal(original.status,'pending');assert(original.expiresAt);
 assert(!(await (await publicCall('/availability?professionalId='+bookingPro+'&services='+bookingSvc)).json()).days[3].starts.includes(540));
 r=await decide(original.code,true);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).status,'confirmed');
 let move={code:original.code,token:'e'.repeat(64),day,start:600,expectedTotal:3500,expectedDuration:40,requestId:requestId(212)};
 r=await publicCall('/reschedule',move);assert.equal(r.status,201,await r.clone().text());let replacement=await r.json();assert.equal(replacement.status,'pending');assert.equal(replacement.originalKept,true);
 assert.equal((await read(original.code)).status,'confirmed');r=await decide(replacement.code,false);assert.equal(r.status,200,await r.clone().text());assert.equal((await read(original.code)).status,'confirmed');
 r=await publicCall('/reschedule',{...move,start:660,requestId:requestId(213)});assert.equal(r.status,201,await r.clone().text());replacement=await r.json();assert.equal(replacement.originalKept,true);
 r=await decide(replacement.code,true);assert.equal(r.status,200,await r.clone().text());assert.equal((await read(original.code)).status,'rescheduled');assert.equal((await read(replacement.code)).status,'confirmed');
 r=await create(780,214,'f','(99) 00000-0003');const expired=await r.json();assert.equal(expired.status,'pending');
 await db.query("UPDATE anna_barber.bookings SET expires_at=clock_timestamp()-interval '1 second' WHERE code=$1",[expired.code]);assert.equal((await read(expired.code)).status,'expired');
 assert((await (await publicCall('/availability?professionalId='+bookingPro+'&services='+bookingSvc)).json()).days[3].starts.includes(780));
 r=await create(780,215,'a','(99) 00000-0004');assert.equal(r.status,201,await r.clone().text());
 assert.equal((await (await publicCall('/manage',{code:expired.code,token:'f'.repeat(64),cancel:false})).json()).status,'expired');
});

test('queue general or specific, private position, call/start/complete, duplicate and appointment check-in',async()=>{
 const qu='15151515-1515-4151-8151-151515151515',qp='16161616-1616-4161-8161-161616161616',qs='17171717-1717-4171-8171-171717171717',slug='fila-ficticia';
 const u={id:qu,slug,name:'Fila fictícia',description:'Teste',color:'#198DFF',active:true,revision:0};assert.equal((await adminBookingCall('/v1/admin/units',u)).status,200);
 // Always test inside a civil day with sufficient remaining hours.
 const zone=new Date().getUTCHours()<22?'UTC':'Pacific/Honolulu';await db.query('UPDATE anna_barber.units SET timezone=$1 WHERE id=$2',[zone,qu]);
 assert.equal((await adminBookingCall('/v1/admin/professionals',{id:qp,unitId:qu,name:'Profissional fila',active:true,revision:0})).status,200);
 assert.equal((await adminBookingCall('/v1/admin/services',{id:qs,unitId:qu,title:'Serviço fila',price:1500,duration:30,active:true,revision:0})).status,200);
 assert.equal((await adminBookingCall('/v1/admin/assignments',{unitId:qu,professionalId:qp,serviceId:qs,price:null,duration:null,active:true,revision:0})).status,200);
 for(let weekday=0;weekday<7;weekday++)assert.equal((await adminBookingCall('/v1/admin/hours',{unitId:qu,professionalId:qp,weekday,start:'00:00',end:'24:00',breakStart:null,breakEnd:null,active:true,revision:0})).status,200);
 const guest=(path,body)=>worker.fetch(new Request('https://fixture.invalid/v1/public/units/'+slug+path,{method:body?'POST':'GET',headers:{'CF-Connecting-IP':'192.0.2.1',Origin:'https://annaone.com.br',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),bookingEnv);
 assert.equal((await guest('/queue')).status,404);
 assert.equal((await adminBookingCall('/v1/admin/queue-settings',{unitId:qu,enabled:true,revision:1})).status,200);assert.equal((await adminBookingCall('/v1/admin/publication',{unitId:qu,enabled:true,revision:2})).status,200);
 const cat=await (await guest('/queue')).json();assert.equal(cat.professionals[0].name,'Profissional fila');assert.equal(cat.services[0].price,1500);
 let body={professionalId:null,services:[qs],name:'Cliente fictício',phone:'',requestId:requestId(301),token:'a'.repeat(64)};
 let r=await guest('/queue-join',body);assert.equal(r.status,201,await r.clone().text());const q=await r.json();assert.equal(q.position,1);
 assert.equal((await (await guest('/queue-join',body)).json()).code,q.code);
 assert.equal((await guest('/queue-status',{code:q.code,token:'b'.repeat(64),cancel:false})).status,404);
 r=await adminBookingCall('/v1/admin/queue-join',{unitId:qu,professionalId:qp,services:[qs],name:'Avulso fictício',phone:'',requestId:requestId(302),token:'b'.repeat(64)});assert.equal(r.status,201,await r.clone().text());const second=await r.json();assert.equal(second.position,1);
 const get=async()=>(await (await adminBookingCall('/v1/admin/queue?unitId='+qu)).json()).items;
 let rows=await get(),entry=rows.find(x=>x.code===q.code),otherEntry=rows.find(x=>x.code===second.code);assert.equal(rows.length,2);
 const action=(e,action,professionalId=null)=>adminBookingCall('/v1/admin/queue-action',{unitId:qu,id:e.id,revision:e.revision,action,professionalId});
 r=await action(entry,'call',qp);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).total,1500);const called=(await get()).find(x=>x.code===q.code);const candidate=Math.ceil((called.occupiedUntil-34)/15)*15;const av=await (await guest('/availability?professionalId='+qp+'&services='+qs)).json();assert(!av.days[0].starts.includes(candidate));assert.equal((await guest('/bookings',{professionalId:qp,services:[qs],day:av.days[0].day,start:candidate,expectedTotal:1500,expectedDuration:30,name:'Outro fictício',phone:'(99) 00000-0010',reminder:false,requestId:requestId(305),token:'f'.repeat(64)})).status,409);
 assert.equal((await action(otherEntry,'call',qp)).status,409);
 entry=(await get()).find(x=>x.code===q.code);r=await action(entry,'start');assert.equal(r.status,200,await r.clone().text());entry=(await get()).find(x=>x.code===q.code);assert.equal(entry.state,'in_service');assert.equal((await action(entry,'complete')).status,200);
 // Synthetic booking already confirmed for today, linked check-in without login.
 const day=(await db.query("SELECT (clock_timestamp() AT TIME ZONE $1)::date::text AS day",[zone])).rows[0].day;
 const bid='18181818-1818-4181-8181-181818181818',bt='c'.repeat(64),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(bt))),x=>x.toString(16).padStart(2,'0')).join('');
 await db.query("INSERT INTO anna_barber.bookings(organization_id,unit_id,professional_id,id,request_id,request_hash,code,token_hash,day,start_minute,end_minute,blocked_end,total_cents,items,professional_name,customer_name,customer_phone) VALUES($1,$2,$3,$4,$4,$5,'AABBCC99',$6,$7,0,5,10,1500,$8::jsonb,'Profissional fila','Agendado fictício','5599000000009')",[org,qu,qp,bid,'d'.repeat(64),hash,day,JSON.stringify([{id:qs,title:'Serviço fila',price:1500,duration:30}])]);
 const checkin={bookingCode:'AABBCC99',bookingToken:bt,requestId:requestId(303),token:'e'.repeat(64)};
 r=await guest('/queue-join',checkin);assert.equal(r.status,201,await r.clone().text());assert.equal((await r.json()).source,'appointment');
 assert.equal((await guest('/queue-join',{...checkin,requestId:requestId(304)})).status,409);
 assert.equal((await action(otherEntry,'call',qp)).status,409);
 await db.query("UPDATE anna_barber.bookings SET status='canceled',canceled_at=clock_timestamp() WHERE id=$1",[bid]);
 rows=await get();assert.equal(rows.find(x=>x.name==='Agendado fictício').state,'canceled');
 assert.equal((await guest('/queue-status',{code:second.code,token:'b'.repeat(64),cancel:true})).status,200);
 assert.equal((await db.query("SELECT has_table_privilege('fixture_runtime','anna_barber.queue_events','UPDATE') AS allowed")).rows[0].allowed,false);
 assert.equal((await journeyCall('/v1/admin/professional-link',{unitId:qu,professionalId:qp,email:'profissional@example.invalid',active:true,revision:0})).status,200);
 r=await guest('/queue-join',{...body,name:'Cliente restrito',requestId:requestId(310),token:'f'.repeat(64)});assert.equal(r.status,201);
 const own=await (await journeyCall('/v1/professional/queue',null,profToken)).json();assert.equal(own.items.filter(x=>x.state==='waiting').length,1);const ownEntry=own.items.find(x=>x.state==='waiting');assert.equal(ownEntry.name,'Cliente restrito');assert.equal(ownEntry.phone,undefined);
 assert.equal((await journeyCall('/v1/professional/queue',{id:ownEntry.id,revision:ownEntry.revision,action:'call',professionalId:pro},profToken)).status,400);
 r=await journeyCall('/v1/professional/queue',{id:ownEntry.id,revision:ownEntry.revision,action:'call'},profToken);assert.equal(r.status,200,await r.clone().text());
 assert.equal((await journeyCall('/v1/professional/queue',null,profToken,{...centralFixture,PILOT_PROFESSIONAL_ENABLED:'false'})).status,403);
});


test('attendance revisions preserve planned quote, agreed extras, closure and scope',async()=>{
 const qu='15151515-1515-4151-8151-151515151515',qs='17171717-1717-4171-8171-171717171717';
 const rows=(await (await adminBookingCall('/v1/admin/queue?unitId='+qu)).json()).items;
 const entry=rows.find(x=>x.state==='completed'),path='/v1/admin/attendance',url=path+'?unitId='+qu+'&id='+entry.id;
 const cmd=(action,revision,extra={})=>adminBookingCall(path,{unitId:qu,id:entry.id,action,revision,...extra});
 assert.equal((await call(url,null,null)).status,401);
 let t=await (await adminBookingCall(url)).json();assert.equal(t.state,'unopened');assert.equal(t.plannedTotal,1500);
 let r=await cmd('open',0);assert.equal(r.status,200,await r.clone().text());t=await r.json();assert.equal(t.total,1500);assert.equal(t.items.length,1);
 assert.equal((await cmd('open',0)).status,409);
 assert.equal((await cmd('add',1,{serviceId:qs,expectedPrice:1499,expectedDuration:30,reason:'Cliente confirmou'})).status,409);
 assert.equal((await cmd('add',1,{serviceId:qs,expectedPrice:1500,expectedDuration:31,reason:'Cliente confirmou'})).status,409);
 r=await cmd('add',1,{serviceId:qs,expectedPrice:1500,expectedDuration:30,reason:'Cliente confirmou'});assert.equal(r.status,200,await r.clone().text());t=await r.json();assert.equal(t.total,3000);assert.equal(t.plannedTotal,1500);
 r=await cmd('remove',2,{line:t.items[0].line,reason:'Não realizado'});assert.equal(r.status,200,await r.clone().text());t=await r.json();assert.equal(t.total,1500);assert.equal(t.history.length,3);
 r=await cmd('close',3);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).state,'closed');assert.equal((await cmd('add',4,{serviceId:qs,expectedPrice:1500,expectedDuration:30,reason:'Cliente confirmou'})).status,409);
 assert.equal((await adminBookingCall(path+'?unitId='+other+'&id='+entry.id)).status,403);
 assert.equal((await journeyCall('/v1/professional/attendance?id='+entry.id,null,profToken,{...centralFixture,PILOT_PROFESSIONAL_ENABLED:'false'})).status,403);
 const own=await journeyCall('/v1/professional/attendance?id='+entry.id,null,profToken);assert.equal(own.status,200,await own.clone().text());
 assert.equal((await db.query("SELECT has_table_privilege('fixture_runtime','anna_barber.attendance_revisions','UPDATE') AS allowed")).rows[0].allowed,false);
 assert.equal((await db.query("SELECT count(*)::int AS n FROM anna_barber.attendance_revisions")).rows[0].n,4);
 assert.equal((await (await adminBookingCall('/v1/admin/queue?unitId='+qu)).json()).items.find(x=>x.id===entry.id).total,1500);
});

test('active attendance extends only free occupancy, rejects overlapping future booking',async()=>{
 const qu='15151515-1515-4151-8151-151515151515',qp='16161616-1616-4161-8161-161616161616',qs='17171717-1717-4171-8171-171717171717';
 const get=async()=>(await (await adminBookingCall('/v1/admin/queue?unitId='+qu)).json()).items;
 let q=(await get()).find(x=>x.state==='called');assert(q);
 let r=await journeyCall('/v1/professional/queue',{id:q.id,revision:q.revision,action:'start'},profToken);assert.equal(r.status,200,await r.clone().text());
 q=(await get()).find(x=>x.id===q.id);let until=q.occupiedUntil;
 const write=(action,revision,extra={})=>journeyCall('/v1/professional/attendance',{id:q.id,action,revision,...extra},profToken);
 r=await write('open',0);assert.equal(r.status,200,await r.clone().text());
 assert.equal((await write('close',1)).status,409);
 r=await write('add',1,{serviceId:qs,expectedPrice:1500,expectedDuration:30,reason:'Cliente confirmou'});assert.equal(r.status,200,await r.clone().text());const tab=await r.json();assert.equal(tab.plannedTotal,1500);assert.equal(tab.total,3000);assert(tab.occupiedUntil>=until+30);
 const day=tab.day,id='19191919-1919-4191-8191-191919191919';
 await db.query("INSERT INTO anna_barber.bookings(organization_id,unit_id,professional_id,id,request_id,request_hash,code,token_hash,day,start_minute,end_minute,blocked_end,total_cents,items,professional_name,customer_name,customer_phone) VALUES($1,$2,$3,$4,$4,$5,'AABBCC98',$6,$7,$8,$9,$10,1500,$11::jsonb,'Profissional fila','Conflito fictício','5599000000008')",[org,qu,qp,id,'a'.repeat(64),'b'.repeat(64),day,tab.occupiedUntil,tab.occupiedUntil+5,tab.occupiedUntil+10,JSON.stringify([{id:qs,title:'Serviço fila',price:1500,duration:30}])]);
 assert.equal((await write('add',2,{serviceId:qs,expectedPrice:1500,expectedDuration:30,reason:'Cliente confirmou'})).status,409);
 assert.equal((await get()).find(x=>x.id===q.id).occupiedUntil,tab.occupiedUntil);
 assert.equal((await (await journeyCall('/v1/professional/attendance?id='+q.id,null,profToken)).json()).revision,2);
});

test('manual reminders respect consent, timing, check-in, deduplication and private opt-out',async()=>{
 const qu='15151515-1515-4151-8151-151515151515',qp='16161616-1616-4161-8161-161616161616',qs='17171717-1717-4171-8171-171717171717',slug='fila-ficticia';
 const u=(await (await adminBookingCall('/v1/admin/catalog')).json()).units.find(x=>x.id===qu),path='/v1/admin/reminders',query=path+'?unitId='+qu;
 assert.equal((await adminBookingCall('/v1/admin/reminder-settings',{unitId:qu,minutes:20,revision:u.revision})).status,400);
 assert.equal((await adminBookingCall('/v1/admin/reminder-settings',{unitId:qu,minutes:30,revision:u.revision})).status,200);
 assert.equal((await adminBookingCall('/v1/admin/reminder-settings',{unitId:qu,minutes:15,revision:u.revision})).status,409);
 const now=(await db.query("SELECT (clock_timestamp() AT TIME ZONE timezone)::date::text AS day,extract(hour FROM clock_timestamp() AT TIME ZONE timezone)::int*60+extract(minute FROM clock_timestamp() AT TIME ZONE timezone)::int AS minute FROM anna_barber.units WHERE id=$1",[qu])).rows[0];
 const tok='2'.repeat(64),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(tok))),x=>x.toString(16).padStart(2,'0')).join('');
 for(const [suffix,code,consent,minutes] of [['001','FABC0001',true,10],['002','FABC0002',false,20],['003','FABC0003',true,90],['004','FABC0004',true,12]]){
  const id='de000000-1111-4000-8000-000000000'+suffix;
  await db.query("INSERT INTO anna_barber.bookings(organization_id,unit_id,professional_id,id,request_id,request_hash,code,token_hash,day,start_minute,end_minute,blocked_end,total_cents,items,professional_name,customer_name,customer_phone,reminder_consent) VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10,$11,1500,$12::jsonb,'Profissional fila','Cliente fictício','5599000000008',$13)",[org,qu,qp,id,'a'.repeat(64),code,suffix==='004'?hash:'b'.repeat(64),now.day,now.minute+minutes,now.minute+minutes+5,now.minute+minutes+10,JSON.stringify([{id:qs,title:'Serviço fila',price:1500,duration:30}]),consent]);
 }
 const get=async()=>(await (await adminBookingCall(query)).json()).items;
 const act=(item,action,revision=item.revision)=>adminBookingCall(path,{unitId:qu,id:item.id,action,revision});
 const due=(await get()).find(x=>x.code==='FABC0001'),later=(await get()).find(x=>x.code==='FABC0003'),optout=(await get()).find(x=>x.code==='FABC0004');assert.equal(due.state,'due');assert.equal(due.phone,null);assert.equal(later.state,'scheduled');assert(!(await get()).some(x=>x.code==='FABC0002'));assert.equal((await act(later,'prepare')).status,409);
 let r=await act(due,'prepare');assert.equal(r.status,200,await r.clone().text());assert.equal((await act(due,'prepare')).status,409);const item=(await get()).find(x=>x.id===due.id);assert.equal(item.phone,'5599000000008');assert.equal((await act(item,'reported_sent')).status,200);assert.equal((await act(item,'reported_sent')).status,409);assert.equal((await get()).find(x=>x.id===due.id).state,'reported_sent');
 const guest=(p)=>worker.fetch(new Request('https://fixture.invalid/v1/public/units/'+slug+'/reminder-optout',{method:'POST',headers:{'CF-Connecting-IP':'192.0.2.1',Origin:'https://annaone.com.br','Content-Type':'application/json'},body:JSON.stringify(p)}),bookingEnv);
 assert.equal((await guest({code:optout.code,token:'3'.repeat(64)})).status,404);r=await guest({code:optout.code,token:tok});assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).reminderConsent,false);assert.equal((await act(optout,'prepare')).status,409);
 assert.equal((await call(query,null,null)).status,401);assert.equal((await db.query("SELECT has_table_privilege('fixture_runtime','anna_barber.reminder_events','UPDATE') AS allowed")).rows[0].allowed,false);
});

test('indicators scoped summaries use only latest closed tab, no customer data or double counts',async()=>{
 const qu='15151515-1515-4151-8151-151515151515',qp='16161616-1616-4161-8161-161616161616';
 const day=(await db.query("SELECT (clock_timestamp() AT TIME ZONE timezone)::date::text AS day FROM anna_barber.units WHERE id=$1",[qu])).rows[0].day;
 const url='/v1/admin/indicators?'+new URLSearchParams({unitId:qu,from:day,to:day});
 let r=await adminBookingCall(url);assert.equal(r.status,200,await r.clone().text());const result=await r.json();
 assert.equal(result.attendance.completed,1);assert.equal(result.attendance.closedTabs,1);assert.equal(result.attendance.closedTotal,1500);assert.equal(result.attendance.draftTabs,1);assert.equal(result.attendance.walkinCompleted,1);assert.equal(result.services.length,1);assert.equal(result.services[0].quantity,1);assert.equal(result.services[0].total,1500);assert.equal(result.daily[0].total,1500);assert.equal(result.team[0].total,1500);assert(!JSON.stringify(result).includes('Cliente fictício'));
 assert.equal((await (await adminBookingCall(url+'&professionalId='+qp)).json()).attendance.closedTotal,1500);
 assert.equal((await adminBookingCall(url+'&professionalId='+other)).status,404);
 assert.equal((await adminBookingCall(url.replace(qu,other))).status,404);
 assert.equal((await adminBookingCall('/v1/admin/indicators?unitId='+qu+'&from=2027-01-01&to=2027-03-01')).status,400);
 assert.equal((await call(url,null,null)).status,401);
});

test('professional walk-in restricted to own link, services and history',async()=>{
 const qu='15151515-1515-4151-8151-151515151515',qp='16161616-1616-4161-8161-161616161616',qs='17171717-1717-4171-8171-171717171717',path='/v1/professional/walkin';
 let r=await journeyCall(path,null,profToken);assert.equal(r.status,200,await r.clone().text());const catalog=await r.json();assert.equal(catalog.unit.slug,'fila-ficticia');assert.equal(catalog.services[0].id,qs);
 const body={name:'Avulso profissional fictício',phone:'',services:[qs],requestId:requestId(400),token:'d'.repeat(64)};
 assert.equal((await journeyCall(path,{...body,professionalId:other},profToken)).status,400);
 assert.equal((await journeyCall(path,{...body,unitId:other},profToken)).status,400);
 assert.equal((await journeyCall(path,{...body,services:[svc]},profToken)).status,409);
 r=await journeyCall(path,body,profToken);assert.equal(r.status,201,await r.clone().text());const entry=await r.json();assert.equal(entry.source,'admin');assert.equal((await (await journeyCall(path,body,profToken)).json()).code,entry.code);
 const rows=(await (await adminBookingCall('/v1/admin/queue?unitId='+qu)).json()).items;assert.equal(rows.find(x=>x.code===entry.code).requestedProfessional,qp);assert.equal(rows.filter(x=>x.code===entry.code).length,1);
 const own=(await (await journeyCall('/v1/professional/queue',null,profToken)).json()).items;assert.equal(own.find(x=>x.code===entry.code).phone,undefined);
 const history=(await (await journeyCall('/v1/professional/queue?day='+entry.day,null,profToken)).json()).items;assert(history.some(x=>x.state==='completed'));assert(!history.some(x=>x.code===entry.code));
 assert.equal((await journeyCall(path,null,profToken,{...centralFixture,PILOT_PROFESSIONAL_ENABLED:'false'})).status,403);
 assert.equal((await call(path,null,null)).status,401);
});

test('voluntary loyalty: one closed visit, private token, consent, revoke, cross-unit isolation',async()=>{
 const qu='15151515-1515-4151-8151-151515151515',path='/v1/admin/loyalty',secret='a'.repeat(64);
 const q=(await (await adminBookingCall('/v1/admin/queue?unitId='+qu)).json()).items.find(x=>x.state==='completed');assert(q);
 const issue={unitId:qu,action:'issue',entryId:q.id,token:secret,goal:5,benefit:'Benefício fictício',consent:true};
 assert.equal((await adminBookingCall(path,{...issue,consent:false})).status,400);
 let r=await adminBookingCall(path,issue);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).visits,1);
 r=await adminBookingCall(path,issue);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).visits,1);
 assert.equal((await adminBookingCall(path,{...issue,token:'b'.repeat(64)})).status,409);
 assert.equal((await adminBookingCall(path,{unitId:other,action:'read',token:secret})).status,404);
 assert.equal((await call(path,issue,null)).status,401);
 const guest=(p)=>worker.fetch(new Request('https://fixture.invalid/v1/public/units/fila-ficticia/loyalty',{method:'POST',headers:{'CF-Connecting-IP':'192.0.2.1',Origin:'https://annaone.com.br','Content-Type':'application/json'},body:JSON.stringify(p)}),bookingEnv);
 assert.equal((await guest({action:'read',token:'c'.repeat(64)})).status,404);r=await guest({action:'read',token:secret});assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).visits,1);
 assert.equal((await guest({action:'stamp',token:secret})).status,400);assert.equal((await guest({action:'revoke',token:secret})).status,200);
 assert.equal((await guest({action:'read',token:secret})).status,404);
 assert.equal((await db.query('SELECT count(*)::int n FROM anna_barber.loyalty_visits')).rows[0].n,1);
});

test('backup projection is unit-scoped bounded and excludes access hashes',async()=>{
 const qu='15151515-1515-4151-8151-151515151515',day=(await db.query("SELECT (clock_timestamp() AT TIME ZONE timezone)::date::text AS day FROM anna_barber.units WHERE id=$1",[qu])).rows[0].day;
 const path='/v1/admin/backup',p={unitId:qu,from:day,to:day,confirmed:true};let r=await adminBookingCall(path,p);assert.equal(r.status,200,await r.clone().text());const a=await r.json();assert.equal(a.records.units[0].id,qu);assert(a.records.bookings.length>0);assert(a.records.queue_entries.some(q=>q.state==='completed'));assert.equal(a.records.loyalty_visits.length,1);for(const forbidden of ['token_hash','request_hash','subject_id','request_id','logo_data','photo_data'])assert(!JSON.stringify(a).includes('"'+forbidden+'"'));
 assert.equal((await adminBookingCall(path,{...p,unitId:other})).status,404);assert.equal((await adminBookingCall(path,{...p,confirmed:false})).status,400);assert.equal((await adminBookingCall(path,{...p,from:'2025-01-01'})).status,400);assert.equal((await call(path,p,null)).status,401);
});

test('complete pilot journey: configuration, public booking, approval, arrival, attendance, draft, loyalty and backup',async()=>{
 const qu='ed000000-0000-4000-8000-000000000001',qp='ed000000-0000-4000-8000-000000000002',qs='ed000000-0000-4000-8000-000000000003',slug='piloto-completo-ficticio';
 const admin=async(path,p,status=200)=>{const r=await adminBookingCall('/v1/admin/'+path,p);assert.equal(r.status,status,await r.clone().text());return r.json()};
 const guest=async(path,p,status=200)=>{const r=await worker.fetch(new Request('https://fixture.invalid/v1/public/units/'+slug+path,{method:p?'POST':'GET',headers:{'CF-Connecting-IP':'192.0.2.1',Origin:'https://annaone.com.br',...(p?{'Content-Type':'application/json'}:{})},body:p?JSON.stringify(p):undefined}),bookingEnv);assert.equal(r.status,status,await r.clone().text());return r.json()};
 await admin('units',{id:qu,slug,name:'Salão piloto fictício',description:'Jornada integral',color:'#198DFF',active:true,revision:0});
 const zone=new Date().getUTCHours()<20?'UTC':'Pacific/Honolulu';await db.query('UPDATE anna_barber.units SET timezone=$1 WHERE id=$2',[zone,qu]);const unit=()=>admin('readiness?unitId='+qu);
 let readiness=await unit();assert.equal(readiness.eligible,0);assert.equal(readiness.published,false);
 await admin('professionals',{id:qp,unitId:qu,name:'Profissional piloto',active:true,revision:0});await admin('services',{id:qs,unitId:qu,title:'Pedicure',price:2500,duration:20,active:true,revision:0});
 await admin('assignments',{unitId:qu,professionalId:qp,serviceId:qs,price:3000,duration:25,active:true,revision:0});
 for(let weekday=0;weekday<7;weekday++)await admin('hours',{unitId:qu,professionalId:qp,weekday,start:'00:00',end:'24:00',breakStart:null,breakEnd:null,active:true,revision:0});
 await admin('booking-settings',{unitId:qu,mode:'manual',approvalMinutes:30,revision:1});await admin('queue-settings',{unitId:qu,enabled:true,revision:2});await admin('publication',{unitId:qu,enabled:true,revision:3});
 readiness=await unit();assert.equal(readiness.eligible,1);assert.equal(readiness.published,true);assert.equal(readiness.professionalEnabled,false);
 const availability=await guest('/availability?professionalId='+qp+'&services='+qs);assert.equal(availability.days.length,7);const day=availability.days[0].day,start=availability.days[0].starts[0];assert(Number.isInteger(start));
 const bt='c'.repeat(64),qt='d'.repeat(64),lt='e'.repeat(64),booking=await guest('/bookings',{professionalId:qp,services:[qs],day,start,expectedTotal:3000,expectedDuration:25,name:'Cliente piloto fictício',phone:'(99) 00000-0009',reminder:false,requestId:requestId(801),token:bt},201);assert.equal(booking.status,'pending');
 const pending=(await admin('bookings?unitId='+qu)).items.find(x=>x.code===booking.code);await admin('booking-decision',{unitId:qu,id:pending.id,revision:pending.revision,approve:true,reason:''});assert.equal((await guest('/manage',{code:booking.code,token:bt,cancel:false})).status,'confirmed');
 const queue=await guest('/queue-join',{bookingCode:booking.code,bookingToken:bt,requestId:requestId(802),token:qt},201);
 const get=async()=>(await admin('queue?unitId='+qu)).items.find(x=>x.code===queue.code);
 const action=async(action,professionalId=null)=>{const q=await get();return admin('queue-action',{unitId:qu,id:q.id,revision:q.revision,action,professionalId})};
 await action('call',qp);await action('start');const en=await get();await admin('attendance',{unitId:qu,id:en.id,action:'open',revision:0});
 assert.equal((await adminBookingCall('/v1/admin/commercial-draft?unitId='+qu+'&id='+en.id)).status,404);
 await action('complete');const closed=await admin('attendance',{unitId:qu,id:en.id,action:'close',revision:1});assert.equal(closed.state,'closed');assert.equal(closed.total,3000);
 const path='commercial-draft?unitId='+qu+'&id='+en.id,draft=await admin(path);assert.equal(draft.totalCents,3000);assert.equal(draft.paymentStatus,'not_registered');assert.equal(draft.fiscalStatus,'not_issued');assert.equal(draft.items[0].quantity,1);assert.equal((await admin(path)).idempotencyKey,draft.idempotencyKey);assert(!JSON.stringify(draft).includes('Cliente piloto'));assert.equal((await adminBookingCall('/v1/admin/'+path.replace(qu,other))).status,404);
 const card=await admin('loyalty',{unitId:qu,action:'issue',entryId:en.id,token:lt,goal:5,benefit:'Benefício fictício',consent:true});assert.equal(card.visits,1);assert.equal((await guest('/loyalty',{action:'read',token:lt})).visits,1);
 const archive=await admin('backup',{unitId:qu,from:day,to:day,confirmed:true});assert.equal(archive.records.bookings.length,1);assert.equal(archive.records.queue_entries.length,1);assert.equal(archive.records.attendance_revisions.length,2);assert.equal(archive.records.loyalty_visits.length,1);
 assert.equal((await call('/v1/admin/readiness?unitId='+qu,null,null)).status,401);assert.equal((await call('/v1/admin/'+path,null,null)).status,401);
});

test('direct professional invitation: contact confirmation, private token, revocation, portal separation',async()=>{
 const p='99999999-9999-4999-8999-999999999998';
 assert.equal((await call('/v1/admin/professionals',{id:p,unitId:unit,name:'Sem Portal',active:true,revision:0})).status,200);
 const directEnv={...env,PILOT_DIRECT_PROFESSIONAL_ENABLED:'true',BOOKING_LIMIT:{limit:async()=>({success:true})}};
 const run=(path,body,auth=null,e=directEnv)=>worker.fetch(new Request('https://fixture.invalid'+path,{method:body?'POST':'GET',headers:{'CF-Connecting-IP':'192.0.2.1',Origin:'https://annaone.com.br',...(auth?{Authorization:auth}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),e);
 const invitePath='/v1/admin/professional-invite',redeem='/v1/professional/redeem',self='/v1/professional/journey';
 const issue={unitId:unit,professionalId:p,kind:'phone',contact:'(86) 99999-9999',revision:0};
 assert.equal((await run(invitePath,issue)).status,401);
 assert.equal((await run(invitePath,issue,token,{...directEnv,PILOT_DIRECT_PROFESSIONAL_ENABLED:'false'})).status,403);
 let r=await run(invitePath,issue,token);assert.equal(r.status,201,await r.clone().text());const d=await r.json();assert.match(d.invite,/^[0-9a-f]{64}$/);
 assert.equal((await run(redeem,{invite:d.invite,kind:'phone',contact:'86999999998'})).status,401);
 assert.equal((await run(redeem,{invite:'0'.repeat(64),kind:'phone',contact:'86999999999'})).status,401);
 assert.equal((await run(redeem,{invite:d.invite,kind:'phone',contact:'86999999999'},null,{...directEnv,BOOKING_LIMIT:{limit:async()=>({success:false})}})).status,429);
 r=await run(redeem,{invite:d.invite,kind:'phone',contact:'+55 (86) 99999-9999'});assert.equal(r.status,200,await r.clone().text());const session='Bearer '+(await r.json()).token;
 assert.equal((await run(redeem,{invite:d.invite,kind:'phone',contact:'86999999999'})).status,401);
 r=await run(self,null,session);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).name,'Sem Portal');
 assert.equal((await run('/v1/professional/queue',null,session)).status,200);
 assert.equal((await run('/v1/admin/catalog',null,session)).status,401);
 assert.equal((await run(self,{action:'start',revision:0,requestId:requestId(701),professionalId:pro},session)).status,400);
 assert.equal((await run(self,{action:'start',revision:0,requestId:requestId(701)},session)).status,200);
 const read=async()=>await (await run('/v1/admin/journey?unitId='+unit+'&professionalId='+p,null,token)).json();
 let info=await read();assert.equal(info.link.mode,'direct');assert(!JSON.stringify(info).includes(d.invite));assert(!JSON.stringify(info).includes(session));
 r=await run(invitePath,{...issue,kind:'email',contact:'new@example.invalid',revision:info.link.revision},token);assert.equal(r.status,201,await r.clone().text());const next=await r.json();
 assert.equal((await run(self,null,session)).status,401);
 r=await run(redeem,{invite:next.invite,kind:'email',contact:'NEW@example.invalid'});assert.equal(r.status,200,await r.clone().text());const second='Bearer '+(await r.json()).token;
 assert.equal((await run(self,null,second)).status,200);
 assert.equal((await run('/v1/professional/logout',{},second)).status,200);
 assert.equal((await run(self,null,second)).status,401);
 info=await read();assert.equal(info.events.length,1);assert.equal(info.link.active,false);
 r=await run(invitePath,{...issue,revision:info.link.revision},token);assert.equal(r.status,201);const third=await r.json();
 info=await read();assert.equal((await run('/v1/admin/professional-link',{unitId:unit,professionalId:p,email:'',active:false,revision:info.link.revision},token)).status,200);
 assert.equal((await run(redeem,{invite:third.invite,kind:'phone',contact:'86999999999'})).status,401);
 info=await read();r=await run(invitePath,{...issue,revision:info.link.revision},token);assert.equal(r.status,201);const expired=await r.json();
 await db.query("UPDATE anna_barber.professional_portal_links SET invite_expires_at=now()-interval '1 second' WHERE professional_id=$1",[p]);
 assert.equal((await run(redeem,{invite:expired.invite,kind:'phone',contact:'86999999999'})).status,401);
 info=await read();r=await run(invitePath,{...issue,revision:info.link.revision},token);assert.equal(r.status,201);const fourth=await r.json();
 r=await run(redeem,{invite:fourth.invite,kind:'phone',contact:'86999999999'});assert.equal(r.status,200);const expiredSession='Bearer '+(await r.json()).token;
 await db.query("UPDATE anna_barber.professional_portal_links SET session_expires_at=now()-interval '1 second' WHERE professional_id=$1",[p]);
 assert.equal((await run(self,null,expiredSession)).status,401);

});

test('WhatsApp automation: gated config, opt-in, due window, budget, deduplication and signed delivery webhook',async()=>{
 const qu='aa000000-0000-4000-8000-000000000001',qp='aa000000-0000-4000-8000-000000000002',qs='aa000000-0000-4000-8000-000000000003';
 const c={...env,WHATSAPP_AUTOMATION_ENABLED:'true',WHATSAPP_COST_APPROVED:'true',WHATSAPP_PILOT_UNIT_ID:qu,WHATSAPP_ACCESS_TOKEN:'fixture-only-not-a-real-token',WHATSAPP_PHONE_NUMBER_ID:'123456789',WHATSAPP_TEMPLATE_NAME:'lembrete_fixture',WHATSAPP_GRAPH_VERSION:'v27.0',WHATSAPP_DAILY_LIMIT:'1',WHATSAPP_MONTHLY_LIMIT:'3',WHATSAPP_APP_SECRET:'fixture-app-secret-not-real',WHATSAPP_VERIFY_TOKEN:'fixture-verify-token-not-real'};
 assert(whatsappConfig(c));assert.equal(whatsappConfig({...c,WHATSAPP_COST_APPROVED:'false'}),null);assert.equal(whatsappConfig({...c,WHATSAPP_DAILY_LIMIT:'0'}),null);
 let sent=0;const mock=async(url,opts)=>{sent++;assert.equal(url,'https://graph.facebook.com/v27.0/123456789/messages');assert.equal(opts.headers.Authorization,'Bearer '+c.WHATSAPP_ACCESS_TOKEN);const p=JSON.parse(opts.body);assert.equal(p.to,'5586999999999');assert.equal(p.template.language.code,'pt_BR');assert.equal(p.template.components[0].parameters.length,4);assert(!JSON.stringify(p).includes('Cliente fictício'));return Response.json({messages:[{id:'wamid.fixture1'}]});};
 assert.deepEqual(await runWhatsApp({...c,WHATSAPP_AUTOMATION_ENABLED:'false'},()=>{throw Error('No DB')},mock),{enabled:false,attempts:0});
 const run=(path,body,auth=token,e=c)=>worker.fetch(new Request('https://fixture.invalid'+path,{method:body?'POST':'GET',headers:{Origin:'https://annaone.com.br',...(auth?{Authorization:auth}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),e);
 assert.equal((await run('/v1/admin/units',{id:qu,slug:'wa-ficticia',name:'Unidade fictícia',color:'#198DFF',description:'',active:true,revision:0})).status,200);
 assert.equal((await run('/v1/admin/professionals',{id:qp,unitId:qu,name:'Equipe fictícia',active:true,revision:0})).status,200);
 assert.equal((await run('/v1/admin/services',{id:qs,unitId:qu,title:'Serviço',price:1500,duration:15,active:true,revision:0})).status,200);
 await db.query("UPDATE anna_barber.units SET public_enabled=true,reminder_minutes=30 WHERE id=$1",[qu]);
 const auto='/v1/admin/reminder-automatic',cmd={unitId:qu,enabled:true,revision:1};
 assert.equal((await run(auto,cmd,null)).status,401);assert.equal((await run(auto,cmd,token,{...c,WHATSAPP_COST_APPROVED:'false'})).status,409);
 assert.equal((await run(auto,{...cmd,unitId:unit})).status,409);let r=await run(auto,cmd);assert.equal(r.status,200,await r.clone().text());
 const book=async(n,min,consent=true,status='confirmed')=>{const t=(await db.query("SELECT ((clock_timestamp()+make_interval(mins=>$1::integer)) AT TIME ZONE timezone)::date::text AS day,extract(hour FROM (clock_timestamp()+make_interval(mins=>$1::integer)) AT TIME ZONE timezone)::int*60+extract(minute FROM (clock_timestamp()+make_interval(mins=>$1::integer)) AT TIME ZONE timezone)::int AS minute FROM anna_barber.units WHERE id=$2",[min,qu])).rows[0];let id='aa000000-0000-4000-8000-'+String(100+n).padStart(12,'0');const code='AABB'+String(n).padStart(4,'0');await db.query("INSERT INTO anna_barber.bookings(organization_id,unit_id,professional_id,id,request_id,request_hash,code,token_hash,day,start_minute,end_minute,blocked_end,total_cents,items,professional_name,customer_name,customer_phone,reminder_consent,status) VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10,$11,1500,$12::jsonb,'Equipe fictícia','Cliente fictício','5586999999999',$13,$14)",[org,qu,qp,id,'a'.repeat(64),code,'b'.repeat(64),t.day,Math.min(t.minute,1437),Math.min(t.minute,1437)+1,Math.min(t.minute,1437)+2,JSON.stringify([{id:qs,title:'Serviço',price:1500,duration:15}]),consent,status]);return id;};
 const first=await book(1,10),noConsent=await book(2,11,false),future=await book(3,120),past=await book(4,-10),manual=await book(5,12);
 await db.query("INSERT INTO anna_barber.reminder_events(organization_id,unit_id,booking_id,revision,event,offset_minutes,actor_id) VALUES($1,$2,$3,1,'prepared',30,$4)",[org,qu,manual,sub]);
 assert.equal((await run('/v1/admin/reminders',{unitId:qu,id:first,revision:0,action:'prepare'})).status,409);
 assert.deepEqual(await runWhatsApp(c,()=>sql,mock),{enabled:true,attempts:1});
 assert.deepEqual(await runWhatsApp(c,()=>sql,mock),{enabled:true,attempts:0});assert.equal(sent,1);
 const rows=async()=> (await db.query("SELECT booking_id,claim_id,state,provider_message_id FROM anna_barber.automatic_reminders WHERE unit_id=$1",[qu])).rows;
 let rows1=await rows();assert.equal(rows1.length,1);assert.equal(rows1[0].booking_id,first);assert.equal(rows1[0].state,'accepted');
 assert.equal(rows1[0].provider_message_id,'wamid.fixture1');assert(!rows1.some(x=>[noConsent,future,past,manual].includes(x.booking_id)));
 const webhookUrl='https://fixture.invalid/v1/webhooks/whatsapp';const webhook=async(state,valid=true,phone=c.WHATSAPP_PHONE_NUMBER_ID)=>{const payload=JSON.stringify({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:phone},statuses:[{id:'wamid.fixture1',status:state,biz_opaque_callback_data:rows1[0].claim_id}]}}]}]});const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(c.WHATSAPP_APP_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);const sig=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(payload))),x=>x.toString(16).padStart(2,'0')).join('');return whatsappWebhook(new Request(webhookUrl,{method:'POST',headers:{'X-Hub-Signature-256':'sha256='+(valid?sig:'0'.repeat(64))},body:payload}),c,()=>sql);};
 assert.equal((await whatsappWebhook(new Request(webhookUrl+'?hub.mode=subscribe&hub.verify_token='+c.WHATSAPP_VERIFY_TOKEN+'&hub.challenge=123'),c,()=>sql)).status,200);
 assert.equal((await webhook('delivered',false)).status,403);assert.equal((await webhook('delivered',true,'other')).status,200);assert.equal((await rows())[0].state,'accepted');
 assert.equal((await webhook('delivered')).status,200);assert.equal((await rows())[0].state,'delivered');await webhook('sent');assert.equal((await rows())[0].state,'delivered');await webhook('read');await webhook('failed');assert.equal((await rows())[0].state,'read');
 const second=await book(6,13);assert.equal((await runWhatsApp(c,()=>sql,mock)).attempts,0);
 const c2={...c,WHATSAPP_DAILY_LIMIT:'3'},failure=async()=>{sent++;throw Error('network timeout');};assert.equal((await runWhatsApp(c2,()=>sql,failure)).attempts,1);
 assert.equal((await rows()).find(x=>x.booking_id===second).state,'uncertain');assert.equal((await runWhatsApp(c2,()=>sql,mock)).attempts,0);assert.equal(sent,2);
 const third=await book(7,14),claim=crypto.randomUUID();const [,claimed]=await sql.transaction([sql`SELECT set_config('anna_barber.organization_id',${org},true)`,sql`SELECT anna_barber.claim_auto_reminder(${org}::uuid,${qu}::uuid,${claim}::uuid,3,3) AS claim`]);assert.equal(claimed[0].claim,claim);
 await db.query('UPDATE anna_barber.bookings SET reminder_consent=false WHERE id=$1',[third]);const [,began]=await sql.transaction([sql`SELECT set_config('anna_barber.organization_id',${org},true)`,sql`SELECT anna_barber.begin_auto_reminder(${org}::uuid,${qu}::uuid,${claim}::uuid) AS payload`]);assert.equal(began[0].payload,null);assert.equal((await rows()).find(x=>x.booking_id===third).state,'canceled');
 const list=await (await run('/v1/admin/reminders?unitId='+qu)).json();assert.equal(list.transport.available,true);assert.equal(list.items.find(x=>x.id===first).state,'read');assert.equal(list.items.find(x=>x.id===first).phone,null);assert(!JSON.stringify(list).includes(c.WHATSAPP_ACCESS_TOKEN));assert(!JSON.stringify(list).includes('wamid.'));
 assert.equal((await run(auto,{unitId:qu,enabled:false,revision:2})).status,200);assert.equal((await runWhatsApp(c2,()=>sql,mock)).attempts,0);
 assert.equal((await run('/v1/admin/reminders',{unitId:qu,id:second,action:'prepare',revision:0})).status,409);
});
test('email contingency: opt-in verification, budget, private revoke, one shared reminder and no unconfirmed delivery',async()=>{
 const qu='bb000000-0000-4000-8000-000000000001',qp='bb000000-0000-4000-8000-000000000002',qs='bb000000-0000-4000-8000-000000000003';
 const cfg={...env,EMAIL_AUTOMATION_ENABLED:'true',EMAIL_FREE_QUOTA_APPROVED:'true',EMAIL_DELIVERY_MODE:'released',EMAIL_PILOT_UNIT_ID:qu,EMAIL_RESEND_API_KEY:'fixture-not-a-real-key-0000',EMAIL_FROM:'avisos@annaone.com.br',EMAIL_DAILY_LIMIT:'4',EMAIL_MONTHLY_LIMIT:'8'};
 assert.ok(emailConfig(cfg));assert.equal(emailConfig({...cfg,EMAIL_FREE_QUOTA_APPROVED:'false'}),null);assert.deepEqual(await runEmail({...cfg,EMAIL_AUTOMATION_ENABLED:'false'},()=>{throw Error('Unexpected DB')}),{enabled:false,attempts:0});
 assert.equal((await call('/v1/admin/units',{id:qu,slug:'email-ficticio',name:'Salão fictício',color:'#198DFF',description:'',active:true,revision:0})).status,200);
 assert.equal((await call('/v1/admin/professionals',{id:qp,unitId:qu,name:'Equipe fictícia',active:true,revision:0})).status,200);
 assert.equal((await call('/v1/admin/services',{id:qs,unitId:qu,title:'Serviço',price:1500,duration:15,active:true,revision:0})).status,200);
 await db.query("UPDATE anna_barber.units SET public_enabled=true,reminder_minutes=30 WHERE id=$1",[qu]);const admin={organizationId:org,subject:sub};
 await assert.rejects(saveEmailAutomatic(sql,admin,{unitId:qu,enabled:true,revision:1},env),/homologação/);
 await saveEmailAutomatic(sql,admin,{unitId:qu,enabled:true,revision:1},cfg);
 const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))),x=>x.toString(16).padStart(2,'0')).join('');
 const privateToken='a'.repeat(64),hash=await digest(privateToken);
 const book=async(n,consent=false)=>{const t=(await db.query("SELECT ((clock_timestamp()+interval '15 minutes') AT TIME ZONE timezone)::date::text AS day,extract(hour FROM (clock_timestamp()+interval '15 minutes') AT TIME ZONE timezone)::int*60+extract(minute FROM (clock_timestamp()+interval '15 minutes') AT TIME ZONE timezone)::int AS minute FROM anna_barber.units WHERE id=$1",[qu])).rows[0];const id='bb000000-0000-4000-8000-'+String(n+100).padStart(12,'0'),code='BBFF'+String(n).padStart(4,'0'),minute=Math.min(t.minute,1437);await db.query("INSERT INTO anna_barber.bookings(organization_id,unit_id,professional_id,id,request_id,request_hash,code,token_hash,day,start_minute,end_minute,blocked_end,total_cents,items,professional_name,customer_name,customer_phone,reminder_consent,status) VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10,$11,1500,$12::jsonb,'Equipe fictícia','Cliente fictício','5586999999999',$13,'confirmed')",[org,qu,qp,id,'c'.repeat(64),code,hash,t.day,minute,minute+1,minute+2,JSON.stringify([{id:qs,title:'Serviço',price:1500,duration:15}]),consent]);return {id,code,token:privateToken}};
 const one=await book(1),two=await book(2,true),three=await book(3),sent=[];const mock=async(url,o)=>{assert.equal(url,'https://api.resend.com/emails');assert.match(o.headers['Idempotency-Key'],/^beauty\//);sent.push(JSON.parse(o.body));return Response.json({id:'fixture-'+sent.length});};const guest=(p,e=cfg)=>emailGuest(sql,org,'email-ficticio',p,e,mock),enroll=({code,token})=>({action:'enroll',code,token,email:'client@example.invalid',consent:true});await assert.rejects(guest({...enroll(one),token:'b'.repeat(64)}),/solicitar/);await assert.rejects(guest({...enroll(one),consent:false}),/autorize/);assert.equal(sent.length,0);
 const limited={...cfg,EMAIL_DELIVERY_MODE:'pilot',EMAIL_DAILY_LIMIT:'2',EMAIL_MONTHLY_LIMIT:'2',EMAIL_PILOT_RECIPIENT:'owner@example.invalid',EMAIL_PILOT_EXPIRES_AT:new Date(Date.now()+1800000).toISOString()};assert.ok(emailConfig(limited));await assert.rejects(guest(enroll(one),limited),/não disponível/);assert.equal(sent.length,0);
 assert.equal((await guest(enroll(one))).submission,'accepted');assert.equal(sent.length,1);assert(!sent[0].text.includes('Cliente fictício'));const verify1=sent[0].text.match(/confirmar-email=([a-f0-9]{64})/)[1];
 await assert.rejects(guest(enroll(one)),/solicitar/);assert.equal((await runEmail(cfg,()=>sql,mock)).attempts,0);
 await guest({action:'confirm',token:verify1});assert.deepEqual(await guest({action:'status',code:one.code,token:one.token}),{available:true,state:'verified'});
 await guest(enroll(two));const verify2=sent[1].text.match(/confirmar-email=([a-f0-9]{64})/)[1];await guest({action:'confirm',token:verify2});await guest({action:'revoke',code:two.code,token:two.token});
 await guest(enroll(three));const verify3=sent[2].text.match(/confirmar-email=([a-f0-9]{64})/)[1];await guest({action:'confirm',token:verify3});
 assert.equal((await runEmail(cfg,()=>sql,mock)).attempts,1);assert.equal(sent.length,4);assert.match(sent[3].text,/Lembrete|atendimento/);const unsub=sent[3].text.match(/cancelar-email=([a-f0-9]{64})/)[1];await guest({action:'unsubscribe',token:unsub});
 assert.equal((await runEmail(cfg,()=>sql,mock)).attempts,0);const rows=(await db.query("SELECT booking_id,state,channel FROM anna_barber.automatic_reminders WHERE unit_id=$1",[qu])).rows;assert.equal(rows.length,1);assert.equal(rows[0].booking_id,one.id);assert.equal(rows[0].channel,'email');assert.equal(rows[0].state,'accepted');
 const list=await (await call('/v1/admin/reminders?unitId='+qu)).json();assert(!JSON.stringify(list).includes('client@example.invalid'));assert(!JSON.stringify(list).includes(verify1));
 assert.equal((await guest({action:'status',code:one.code,token:one.token})).state,'revoked');
});
test('Master one-shot email homologation is independent of production, expires, and never permits arbitrary recipient',async()=>{
 const testId='dd000000-0000-4000-8000-000000000019',master={organizationId:org,subject:sub,role:'master'},admin={...master,role:'institution_admin'},config={enabled:true,id:testId,key:'fixture-resend-key-not-real',recipient:'owner@example.invalid',expiresAt:new Date(Date.now()+1800000).toISOString()},e={...env,EMAIL_TEST_CONFIG:JSON.stringify(config),EMAIL_AUTOMATION_ENABLED:'false'};
 assert.equal(testConfig({...env,EMAIL_TEST_CONFIG:JSON.stringify({...config,expiresAt:new Date(Date.now()-1000).toISOString()})}),null);
 assert.equal(testConfig({...env,EMAIL_TEST_CONFIG:JSON.stringify({...config,expiresAt:new Date(Date.now()+7200000).toISOString()})}),null);
 assert.equal((await testStatus(sql,master,env)).state,'disabled');assert.equal((await testStatus(sql,master,e)).recipient,'ow***@example.invalid');await assert.rejects(testStatus(sql,admin,e),/exclusiva/);
 let count=0;const f=async(url,opts)=>{count++;assert.equal(url,'https://api.resend.com/emails');assert.equal(opts.headers['Idempotency-Key'],'beauty/test/'+testId);const d=JSON.parse(opts.body);assert.deepEqual(d.to,['owner@example.invalid']);assert.equal(d.from,'AnnA Beauty Pro <beautypro@annaone.com.br>');assert.match(d.subject,/teste técnico/);return Response.json({id:'fixture-42'})};
 await assert.rejects(sendEmailTest(sql,admin,{id:testId,confirm:true},e,f),/exclusiva/);await assert.rejects(sendEmailTest(sql,master,{id:testId,confirm:true,recipient:'other@example.invalid'},e,f),/Confirme/);assert.equal(count,0);
 assert.equal((await sendEmailTest(sql,master,{id:testId,confirm:true},e,f)).state,'accepted');assert.equal(count,1);await assert.rejects(sendEmailTest(sql,master,{id:testId,confirm:true},e,f),/reservado/);assert.equal(count,1);assert.equal((await testStatus(sql,master,e)).available,false);assert.equal((await testStatus(sql,master,e)).state,'accepted');assert(!JSON.stringify(await testStatus(sql,master,e)).includes(config.key));
 assert.equal((await call('/v1/admin/email-test',{},null)).status,401);
});

test('restricted pilot fails closed for missing mode, expiry, excess quota and other recipients at dispatch',async()=>{
 const unit='cc000000-0000-4000-8000-000000000001',cfg={...env,EMAIL_AUTOMATION_ENABLED:'true',EMAIL_FREE_QUOTA_APPROVED:'true',EMAIL_DELIVERY_MODE:'pilot',EMAIL_PILOT_UNIT_ID:unit,EMAIL_RESEND_API_KEY:'fixture-not-a-real-key-0000',EMAIL_FROM:'beautypro@annaone.com.br',EMAIL_DAILY_LIMIT:'2',EMAIL_MONTHLY_LIMIT:'2',EMAIL_PILOT_RECIPIENT:'owner@example.invalid',EMAIL_PILOT_EXPIRES_AT:new Date(Date.now()+1800000).toISOString()};
 assert.ok(emailConfig(cfg));for(const bad of [{EMAIL_DELIVERY_MODE:''},{EMAIL_PILOT_RECIPIENT:''},{EMAIL_PILOT_EXPIRES_AT:new Date(Date.now()-1000).toISOString()},{EMAIL_PILOT_EXPIRES_AT:new Date(Date.now()+7200000).toISOString()},{EMAIL_DAILY_LIMIT:'3',EMAIL_MONTHLY_LIMIT:'3'},{EMAIL_DELIVERY_MODE:'released'}])assert.equal(emailConfig({...cfg,...bad}),null);
 let claims=0,updates=0,transports=0;const sql=(strings,...values)=>({s:strings.join('?'),values});sql.transaction=async queries=>{const q=queries[1];if(q.s.includes('claim_email'))return [[],[{claim:claims++===0?q.values[2]:null}]];if(q.s.includes('begin_email'))return [[],[{payload:{email:'other@example.invalid',unit:'Fictício',slug:'test',professional:'Teste',day:'2026-12-31',start:750}}]];if(q.s.includes('recipient_or_window_not_allowed')){updates++;return [[],[]]}throw Error('Unexpected SQL')};
 assert.deepEqual(await runEmail(cfg,()=>sql,async()=>{transports++;throw Error('Unexpected transport')}),{enabled:true,attempts:0});assert.equal(updates,1);assert.equal(transports,0);
});

test('Web Push contractor option and guest opt-in; shared reminder claim, no duplicate, revocation and private device credentials',async()=>{
 const u='cc000000-0000-4000-8000-000000000011',p='cc000000-0000-4000-8000-000000000012',v=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']),j=await crypto.subtle.exportKey('jwk',v.privateKey),cfg={...env,PUSH_AUTOMATION_ENABLED:'true',PUSH_PILOT_UNIT_ID:u,PUSH_VAPID_JWK:JSON.stringify(j),PUSH_DAILY_LIMIT:'1',PUSH_MONTHLY_LIMIT:'1',PUSH_DELIVERY_MODE:'pilot',PUSH_PILOT_BOOKING_CODE:'CCFF0001',PUSH_PILOT_EXPIRES_AT:new Date(Date.now()+1800000).toISOString()};
 assert.ok(pushConfig(cfg));for(const bad of [{PUSH_AUTOMATION_ENABLED:'false'},{PUSH_DELIVERY_MODE:'disabled'},{PUSH_PILOT_BOOKING_CODE:''},{PUSH_PILOT_EXPIRES_AT:new Date(Date.now()-1000).toISOString()},{PUSH_PILOT_EXPIRES_AT:new Date(Date.now()+7200000).toISOString()},{PUSH_DAILY_LIMIT:'2'},{PUSH_MONTHLY_LIMIT:'2'}])assert.equal(pushConfig({...cfg,...bad}),null);
 assert.equal((await call('/v1/admin/units',{id:u,slug:'push-ficticio',name:'Salão fictício push',color:'#198DFF',description:'',active:true,revision:0})).status,200);
 assert.equal((await call('/v1/admin/professionals',{id:p,unitId:u,name:'Equipe fictícia',active:true,revision:0})).status,200);
 await db.query("UPDATE anna_barber.units SET public_enabled=true,reminder_minutes=60 WHERE id=$1",[u]);
 const book=async(n)=>{const t=(await db.query("SELECT ((clock_timestamp()+interval '20 minutes') AT TIME ZONE timezone)::date::text AS day,extract(hour FROM (clock_timestamp()+interval '20 minutes') AT TIME ZONE timezone)::int*60+extract(minute FROM (clock_timestamp()+interval '20 minutes') AT TIME ZONE timezone)::int AS minute FROM anna_barber.units WHERE id=$1",[u])).rows[0];const token=String(n).repeat(64),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),x=>x.toString(16).padStart(2,'0')).join(''),id='cc000000-0000-4000-8000-'+String(n+100).padStart(12,'0'),code='CCFF'+String(n).padStart(4,'0'),minute=Math.min(t.minute,1437);await db.query("INSERT INTO anna_barber.bookings(organization_id,unit_id,professional_id,id,request_id,request_hash,code,token_hash,day,start_minute,end_minute,blocked_end,total_cents,items,professional_name,customer_name,customer_phone,reminder_consent,status) VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10,$11,1500,'[]'::jsonb,'Equipe fictícia','Cliente fictício','5586999999999',false,'confirmed')",[org,u,p,id,'c'.repeat(64),code,hash,t.day,minute,minute+1,minute+2]);return{id,code,token}};
 const one=await book(1),two=await book(2),three=await book(3),four=await book(4);const device=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),subscription={endpoint:'https://fcm.googleapis.com/fcm/send/fixture-device',p256dh:b64url(new Uint8Array(await crypto.subtle.exportKey('raw',device.publicKey))),auth:b64url(crypto.getRandomValues(new Uint8Array(16)))};
 const g=(b,action,extra={},config={...cfg,PUSH_PILOT_BOOKING_CODE:b.code})=>pushGuest(sql,org,'push-ficticio',{code:b.code,token:b.token,action,...extra},config),enroll=b=>g(b,'enroll',{consent:true,subscription});
 assert.equal((await g(one,'status')).available,false);await assert.rejects(enroll(one),/indisponíveis/);await assert.rejects(savePushAutomatic(sql,{organizationId:org},{unitId:u,enabled:true,revision:1},env),/liberação/);
 await savePushAutomatic(sql,{organizationId:org},{unitId:u,enabled:true,revision:1},cfg);assert.ok((await g(one,'status')).publicKey);await assert.rejects(g(one,'enroll',{subscription,consent:false}),/Autorize/);await assert.rejects(g({...one,token:'f'.repeat(64)},'status'),/indisponível/);
 assert.equal((await g(two,'status',{},cfg)).available,false);await assert.rejects(g(two,'enroll',{consent:true,subscription},cfg),/indisponíveis/);await assert.rejects(g(one,'enroll',{consent:true,subscription},{...cfg,PUSH_PILOT_EXPIRES_AT:new Date(Date.now()-1000).toISOString()}),/indisponíveis/);
 await enroll(one);await enroll(two);await g(two,'revoke');await enroll(three);
 await db.query("INSERT INTO anna_barber.automatic_reminders(organization_id,unit_id,booking_id,claim_id,offset_minutes,state,channel) VALUES($1,$2,$3,gen_random_uuid(),60,'accepted','email')",[org,u,three.id]);
 let transports=0;assert.deepEqual(await runPush({...cfg,PUSH_PILOT_EXPIRES_AT:new Date(Date.now()-1000).toISOString()},()=>{throw Error('não deve tocar no banco')},async()=>{throw Error('não deve enviar')}),{enabled:false,attempts:0});const f=async(url,opt)=>{transports++;assert.equal(url,subscription.endpoint);assert.equal(opt.headers['Content-Encoding'],'aes128gcm');assert.equal(opt.redirect,'error');return new Response(null,{status:201})};
 assert.deepEqual(await runPush(cfg,()=>sql,f),{enabled:true,attempts:1});assert.equal(transports,1);assert.equal((await runPush(cfg,()=>sql,f)).attempts,0);assert.equal(transports,1);
 const data=(await db.query("SELECT booking_id,endpoint,p256dh,auth,revoked_at IS NOT NULL revoked,finished_at IS NOT NULL finished FROM anna_barber.push_reminder_subscriptions WHERE unit_id=$1",[u])).rows;assert.equal(data.length,3);assert(data.every(x=>x.endpoint===null&&x.p256dh===null&&x.auth===null));assert(data.find(x=>x.booking_id===two.id).revoked);
 const rem=(await db.query("SELECT booking_id,state,channel FROM anna_barber.automatic_reminders WHERE unit_id=$1 AND channel='push'",[u])).rows;assert.equal(rem.length,1);assert.equal(rem[0].booking_id,one.id);assert.equal(rem[0].state,'accepted');
 const list=await(await call('/v1/admin/reminders?unitId='+u)).json();assert(!JSON.stringify(list).includes(subscription.endpoint));assert(!JSON.stringify(list).includes(subscription.auth));
 await enroll(four);await savePushAutomatic(sql,{organizationId:org},{unitId:u,enabled:false,revision:2},cfg);assert.equal((await g(one,'status')).available,false);assert.equal((await g(four,'status')).state,'revoked');assert.equal((await db.query('SELECT endpoint FROM anna_barber.push_reminder_subscriptions WHERE booking_id=$1',[four.id])).rows[0].endpoint,null);
});

test('Beauty: revogação e renovação concorrente de sessão bloqueiam leituras e gravação',async()=>{
 const u2=crypto.randomUUID(),p=crypto.randomUUID(),directEnv={...env,PILOT_DIRECT_PROFESSIONAL_ENABLED:'true',BOOKING_LIMIT:{limit:async()=>({success:true})}};
 assert.equal((await call('/v1/admin/units',{...u,id:u2,slug:'auditoria-beauty',name:'Salão fictício auditoria',revision:0})).status,200);
 assert.equal((await call('/v1/admin/professionals',{id:p,unitId:u2,name:'Profissional fictício auditoria',active:true,revision:0})).status,200);
 const run=(path,body,auth=null)=>worker.fetch(new Request('https://fixture.invalid'+path,{method:body?'POST':'GET',headers:{'CF-Connecting-IP':'192.0.2.1',Origin:'https://annaone.com.br',...(auth?{Authorization:auth}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),directEnv);
 const adminRead=async()=>{const r=await run('/v1/admin/journey?unitId='+u2+'&professionalId='+p,null,token);assert.equal(r.status,200);return r.json()};
 const invite=async revision=>{const r=await run('/v1/admin/professional-invite',{unitId:u2,professionalId:p,kind:'phone',contact:'86999999999',revision},token);assert.equal(r.status,201,await r.clone().text());return r.json()};
 const activate=async revision=>{const d=await invite(revision),r=await run('/v1/professional/redeem',{invite:d.invite,kind:'phone',contact:'86999999999'});assert.equal(r.status,200);return 'Bearer '+(await r.json()).token};
 const orig=sql.transaction;
 async function race(path,payload,mode){
  const prev=await adminRead(),session=await activate(prev.link?.revision||0),active=await adminRead();let fired=false;
  sql.transaction=async qs=>{const out=await orig(qs);if(!fired&&qs.some(q=>q.query.includes('AS "linkRevision"')&&q.query.includes("l.access_mode='direct'"))){fired=true;
   if(mode==='replace'){await invite(active.link.revision)}
   else if(mode==='expired'){await db.query("UPDATE anna_barber.professional_portal_links SET session_expires_at=clock_timestamp()-interval '1 second' WHERE professional_id=$1",[p])}
   else{const r=await run('/v1/admin/professional-link',{unitId:u2,professionalId:p,email:'',active:false,revision:active.link.revision},token);assert.equal(r.status,200);}
  }return out};
  try{const r=await run(path,payload,session);assert.equal(fired,true);assert.equal(r.status,403,await r.clone().text())}finally{sql.transaction=orig}
 }
 await race('/v1/professional/journey',{action:'start',revision:0,requestId:crypto.randomUUID()},'revoke');
 assert.equal((await adminRead()).events.length,0);
 await race('/v1/professional/queue',null,'replace');
 await race('/v1/professional/walkin',null,'expired');
 const before=await adminRead(),session=await activate(before.link.revision);
 assert.equal((await run('/v1/professional/journey',{action:'start',revision:0,requestId:crypto.randomUUID()},session)).status,200);
 assert.equal((await adminRead()).events.length,1);
 console.log('Beauty: 3 revogações/expirações concorrentes bloqueadas e sessão nova válida');
});
