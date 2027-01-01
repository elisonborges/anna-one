import {sealArchive,openArchive,summarizeArchive} from '../../../shared/commercial-core/auto-archive.mjs';import {test,after} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {makeWorker} from '../src/worker.mjs';import {inspectDraft} from '../../anna-gestao-comercial/web/commercial-draft.mjs';
const db=await PGlite.create();await db.exec(await fs.readFile(new URL('../db/migrations/001_foundation.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/002_workshop.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/003_quote_links.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/004_parts.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/005_aftercare.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/006_team.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/007_fleet_contracts.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/008_institutional.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/009_staff_grants.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/010_followup_links.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/011_supplements.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/012_inspection.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/013_workshop_exceptions.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/014_forecasts.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/015_booking_requests.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/016_preventive.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/017_profit.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/018_showcase_contacts.sql',import.meta.url),'utf8'));await db.exec("CREATE ROLE runtime NOLOGIN NOBYPASSRLS; GRANT USAGE ON SCHEMA anna_auto TO runtime; GRANT SELECT,INSERT ON ALL TABLES IN SCHEMA anna_auto TO runtime; GRANT UPDATE(active,version) ON anna_auto.units TO runtime; GRANT UPDATE(status,version) ON anna_auto.pilot_appointments TO runtime; GRANT UPDATE(revoked_at,consumed_at,decision,decision_event_id) ON anna_auto.pilot_quote_links TO runtime; GRANT UPDATE(revoked_at,revoked_by) ON anna_auto.pilot_followup_links TO runtime; GRANT UPDATE(decision,decision_source,decided_at,decided_by,completed_at,completed_by) ON anna_auto.pilot_supplements TO runtime; GRANT UPDATE(service_day,start_minute,category,requested_at,decision,decided_at,decided_by,appointment_id,revoked_at,revoked_by) ON anna_auto.pilot_booking_requests TO runtime; SET ROLE runtime");
const sql=(strings,...values)=>{const text=strings.reduce((s,x,i)=>s+(i?'$'+i:'')+x,'');return {text,values,then:(ok,no)=>db.query(text,values).then(r=>ok(r.rows),no)}};sql.transaction=queries=>db.transaction(async tx=>{const rows=[];for(const q of queries)rows.push((await tx.query(q.text,q.values)).rows);return rows});
const org='10000000-0000-4000-8000-000000000001',actor='10000000-0000-4000-8000-000000000002',other='10000000-0000-4000-8000-000000000003',unit=crypto.randomUUID(),customer=crypto.randomUUID(),fleet=crypto.randomUUID(),vehicle=crypto.randomUUID(),appointment=crypto.randomUUID();let principal='master',touches=0,rateOk=true;
const env={DATABASE_URL:'fixture',QUOTE_LIMIT:{limit:async()=>({success:rateOk})},PILOT_ORGANIZATION_ID:org,MASTER_AUTH:{fetch:async req=>{const path=new URL(req.url).pathname;return Response.json(path==='/v1/auth/verify'?{authenticated:principal!=='invalid',user_id:actor}:path==='/v1/admin/authorize'?{authenticated:true,admin_authorized:['master','wrong-org'].includes(principal)}:{items:[{id:principal==='wrong-org'?other:org,status:'active',parent_institution_id:null}]})}}};
let clockValue=new Date('2027-01-05T15:00:00Z');const worker=makeWorker({createSql:()=>{touches++;return sql},clock:()=>clockValue});
const call=(path,p,headers={})=>worker.fetch(new Request('https://auto.example.invalid'+path,{method:p?'POST':'GET',headers:{Origin:'https://annaone.com.br',Authorization:'Bearer x.y.z',...(p?{'Content-Type':'application/json'}:{}),...headers},body:p?JSON.stringify(p):undefined}),env);
const api=(path,p)=>call('/v1/admin/'+path,p);const sampleImage='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCABAAGADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD0iiiiqEFFFZms6v8A2V5P7jzfN3fx7cYx7H1qoQlUlyx3JnOMI80tjTormP8AhLv+nD/yN/8AY0f8Jd/04f8Akb/7Guj6jX/l/FGH1yj/ADfmdPRXMf8ACXf9OH/kb/7Gj/hLv+nD/wAjf/Y0fUa/8v4oPrlH+b8zp6Kx9I13+07poPs3lbUL58zd3A9B61sVhUpypy5ZLU2hUjUXNHYKKKKgsKKK8q8a6tqdt4rvYbbUbuGJdm1I52VR8ingA04xuxN2PVa5jxn/AMuf/A//AGWvNP7d1n/oL3//AIEv/jVyw1qV/M/tS/uJsY8vzXaTHXOOuO1deEioVlJv+rHLim5Umkv6ubFFUv7Wsf8Anv8A+ON/hR/a1j/z3/8AHG/wr2vbU/5l955Hsqn8r+4u0VS/tax/57/+ON/hR/a1j/z3/wDHG/wo9tT/AJl94eyqfyv7jq/CH/IVl/64H/0Ja7CvHL7WdkIOm3s0Uu7lomZDt54zx3xVD+3dZ/6C9/8A+BL/AONeRjUp1bxZ6uEbhTs0e5UV5V4K1bU7nxXZQ3Oo3c0Tb9ySTsyn5GPIJr1WuGUbM7E7hXj3jz/kcb//ALZ/+i1r2GvNvFvhbW9R8S3d3Z2XmQSbNreagzhFB4Jz1BqqbsyZrQ4airWv6RqehpCNQt/INxu2HerZxjPQnHUVhK7K24MQfWrlUSZKg2adFa2l+Gdb1XTor6zsvMglztbzUXOCQeCc9Qat/wDCE+I/+gd/5Hj/APiqrmXcnlZz1FdD/wAIT4j/AOgd/wCR4/8A4qj/AIQnxH/0Dv8AyPH/APFUcy7hZnPUVnTStKx5O3sKu6Lb3eo38dhaIZZpc7E3AdASeScdAahVFexTg7HS+A/+RxsP+2n/AKLavYa828JeFtb07xLaXd5ZeXBHv3N5qHGUYDgHPUivSamo7sqC0CiiioLMDxj4bj8S6T9nDrFdQtvgkK5AOOVJ67T3x6A84xXnNp8NtfmvzBcrBbwK3NwZAwYZxlVHJOOQCB74r2WikBW02wg0zTrextV2wwIEXgAn1Jxjknkn1JqzRRTAKKKKAPKvFPw5v/7RlutCSOa3mfd9n3LG0ROSQM4XaO3OeQMcZrc8B+CZdDnbUtUaNrtk2xRLhhECBkk4+91HHGM8nPHc0UgCiiimB//Z';
const documentFor=(phase,images=[])=>({areas:{front:'damage',rear:'ok',left:'ok',right:'not_checked',glass:'ok',wheels:'ok',interior:'not_checked'},accessories:{keys:'present',spare:'absent',jack:'not_checked',tools:'present',personal:'not_checked'},confirmed:true,pickupConfirmed:phase==='delivery',fuel:'half',photoConsent:!!images.length});
let photoRecorded=false;
const inspectionFixture=async(p,phase)=>{const response=await api('state?unit='+p.unitId),state=await response.json(),i=state.intakes.find(x=>x.id===(p.intakeId||p.id));assert.equal(i.inspectionRequired,true);
 const list=await (await api('workshop-events?unit='+p.unitId)).json();if(list.inspections.some(x=>x.intakeId===i.id&&x.phase===phase))return;
 const images=!photoRecorded&&phase==='receipt'?[sampleImage]:[],doc=documentFor(phase,images),record={id:crypto.randomUUID(),unitId:p.unitId,intakeId:i.id,phase,odometer:i.odometer,document:doc,images};
 if(phase==='receipt'){assert.equal((await api('workshop',{id:crypto.randomUUID(),unitId:p.unitId,intakeId:i.id,revision:0,action:'quote',items:[{code:'service',qty:1,unitCents:100}]})).status,409);assert.equal((await api('inspection-save',{...record,odometer:i.odometer+1})).status,409);}
 else assert.equal((await api('workshop',p)).status,409);
 if(images.length){assert.equal((await api('inspection-save',{...record,document:{...doc,photoConsent:false}})).status,400);assert.equal((await api('inspection-save',{...record,images:['not-an-image']})).status,400);}
 const r=await api('inspection-save',record);assert.equal(r.status,200,await r.clone().text());assert.equal((await (await api('inspection-save',record)).json()).replayed,true);assert.equal((await api('inspection-save',{...record,id:crypto.randomUUID()})).status,409);
 if(images.length){photoRecorded=true;const d=await (await api('inspection-detail?unit='+p.unitId+'&id='+record.id)).json();assert.deepEqual(d.images,images);const rows=(await (await api('workshop-events?unit='+p.unitId)).json()).inspections;assert.equal(rows.find(x=>x.id===record.id).imageCount,1);assert.equal(JSON.stringify(rows).includes(sampleImage),false);assert.equal((await call('/v1/public/inspection')).status,404);}
};
const j=async(path,p)=>{if(path==='workshop'&&p?.action==='deliver')await inspectionFixture(p,'delivery');const r=await api(path,p);const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));if(path==='intake')await inspectionFixture(p,'receipt');return d;};
const u={id:unit,name:'Oficina fictícia piloto',profile:'mixed',boxes:2},c={unitId:unit,id:customer,label:'Cliente fictício 001',kind:'company'},f={unitId:unit,id:fleet,customerId:customer,label:'Frota fictícia 001',costCenter:'CC-001'},v={unitId:unit,id:vehicle,customerId:customer,fleetId:fleet,plate:'TESTE-0001',vehicleType:'car',brand:'Marca exemplo',model:'Modelo exemplo',modelYear:2024,odometer:1000},a={unitId:unit,id:appointment,vehicleId:vehicle,day:'2027-01-05',start:720,end:750,box:1,category:'evaluation'};
test('Portal Master, origem e tenant antes de tocar banco; dados públicos bloqueados',async()=>{for(const [r,status] of [['invalid',401],['teacher',403],['wrong-org',403]]){principal=r;const n=touches;assert.equal((await api('units')).status,status);assert.equal(touches,n)}principal='master';assert.equal((await call('/v1/admin/units',null,{Authorization:''})).status,401);assert.equal((await call('/v1/admin/units',null,{Origin:'https://evil.invalid'})).status,403);assert.equal((await call('/v1/public/vehicles')).status,404);assert.equal((await call('/health/db')).status,200);});
test('matriz de segurança de todas as rotas administrativas antes do banco',async()=>{
 const reads=['units','state','workshop-events','parts','commerce-draft','aftercare-events','team','contracts','institutional','backup','profile-preview','staff-grants','inspection-detail','booking-requests','preventive','profit'];
 const writes=['unit','showcase-contact-save','activate','customer','fleet','vehicle','appointment','cancel','intake','workshop','quote-link-issue','quote-link-revoke','followup-link-issue','followup-link-revoke','supplement-propose','supplement-action','inspection-save','forecast-save','booking-link-issue','booking-link-revoke','booking-decide','preventive-save','preventive-complete','preventive-toggle','profit-save','part-save','part-toggle','stock-reference','aftercare','team-save','team-toggle','labor','contract-save','contract-close','contract-service','institutional-case','institutional-billing','staff-grant'];
 for(const [method,paths] of [['GET',reads],['POST',writes]])for(const path of paths){
  const p=method==='POST'?{}:undefined;
  for(const [role,code] of [['invalid',401],['teacher',403],['wrong-org',403]]){principal=role;const n=touches;assert.equal((await api(path,p)).status,code,path+' '+role);assert.equal(touches,n)}
  principal='master';const n=touches;assert.equal((await call('/v1/admin/'+path,p,{Authorization:''})).status,401,path);assert.equal((await call('/v1/admin/'+path,p,{Origin:'https://evil.invalid'})).status,403,path);assert.equal((await api(path,method==='GET'?{}:undefined)).status,405,path);assert.equal(touches,n);
 }
 principal='master';assert.equal((await api('unknown')).status,404);const a=await worker.fetch(new Request('https://auto.example.invalid/v1/admin/units',{method:'OPTIONS',headers:{Origin:'https://annaone.com.br'}}),env);assert.equal(a.status,204);assert.equal(a.headers.get('access-control-allow-origin'),'https://annaone.com.br');assert.equal(a.headers.get('cache-control'),'no-store');
});
test('unidade fictícia, ativação versionada e idempotência',async()=>{assert.equal((await api('unit',{...u,name:'Oficina real'})).status,400);assert.equal((await j('unit',u)).replayed,false);assert.equal((await j('unit',u)).replayed,true);assert.equal((await api('customer',c)).status,409);assert.equal((await j('activate',{unitId:unit,id:unit,active:true,version:1})).saved,true);assert.equal((await j('activate',{unitId:unit,id:unit,active:true,version:1})).replayed,true);assert.equal((await api('activate',{unitId:unit,id:unit,active:false,version:1})).status,409);});
test('cliente/frota/veículo, referências únicas e rejeição de dados reais',async()=>{assert.equal((await api('customer',{...c,label:'Fulano'})).status,400);await j('customer',c);assert.equal((await j('customer',c)).replayed,true);assert.equal((await api('customer',{...c,kind:'person'})).status,409);await j('fleet',f);assert.equal((await api('vehicle',{...v,plate:'ABC1D23'})).status,400);assert.equal((await api('vehicle',{...v,customerId:other})).status,409);await j('vehicle',v);assert.equal((await j('vehicle',v)).replayed,true);assert.equal((await api('vehicle',{...v,id:crypto.randomUUID()})).status,409);});
test('agenda evita interseção de box/veículo, cancela sem apagar, valida dia e versão',async()=>{assert.equal((await api('appointment',{...a,day:'2027-02-30'})).status,400);assert.equal((await api('appointment',{...a,box:3})).status,409);await j('appointment',a);assert.equal((await j('appointment',a)).replayed,true);assert.equal((await api('appointment',{...a,id:crypto.randomUUID(),box:2})).status,409);const adjacent={...a,id:crypto.randomUUID(),start:750,end:780};await j('appointment',adjacent);assert.equal((await j('cancel',{unitId:unit,id:adjacent.id,version:1})).saved,true);assert.equal((await j('cancel',{unitId:unit,id:adjacent.id,version:1})).replayed,true);assert.equal((await api('cancel',{unitId:unit,id:adjacent.id,version:2})).status,409);});
test('recepção preserva checklist, gera protocolo curto e atualiza agenda atomicamente',async()=>{const p={unitId:unit,id:crypto.randomUUID(),vehicleId:vehicle,appointmentId:appointment,category:'evaluation',odometer:1050,checklist:{identificationChecked:true,conditionRecorded:true,accessoriesDeclared:false}};assert.equal((await api('intake',{...p,odometer:900})).status,409);assert.equal((await api('intake',{...p,checklist:{...p.checklist,identificationChecked:false}})).status,400);const x=await j('intake',p);assert.match(x.code,/^AU-[A-F0-9]{8}$/);assert.equal((await j('intake',p)).replayed,true);assert.equal((await api('intake',{...p,id:crypto.randomUUID()})).status,409);const s=await j('state?unit='+unit);assert.equal(s.appointments.find(x=>x.id===appointment).status,'arrived');assert.equal(s.intakes.length,1);assert.equal(s.agendaEvents.filter(x=>x.appointmentId===appointment).length,2);assert.equal(s.commerceWrites,false);assert.equal(s.publicAccess,false);assert.equal(s.fiscalStatus,'not_issued');assert.equal((await api('cancel',{unitId:unit,id:appointment,version:2})).status,409);});

test('orçamento versionado, aceite simulado, OS, checklist e entrega',async()=>{
 const st=await j('state?unit='+unit),intakeId=st.intakes[0].id;
 const send=(action,revision,extra={})=>({id:crypto.randomUUID(),unitId:unit,intakeId,action,revision,...extra});
 const quote=send('quote',0,{items:[{code:'service',qty:2,unitCents:7000},{code:'part',qty:1,unitCents:5500}]});
 assert.equal((await api('workshop',send('open',0))).status,409);
 assert.equal((await api('workshop',{...quote,items:[{code:'invalid',qty:1,unitCents:100}]})).status,400);
 await j('workshop',quote);assert.equal((await j('workshop',quote)).replayed,true);
 assert.equal((await api('workshop',{...quote,items:[{code:'service',qty:1,unitCents:100}]})).status,409);
 assert.equal((await api('workshop',send('approve',0))).status,409);
 await j('workshop',send('reject',1));
 await j('workshop',send('quote',2,{items:[{code:'service',qty:2,unitCents:7000},{code:'part',qty:1,unitCents:5000}]}));
 await j('workshop',send('approve',3));
 assert.equal((await api('workshop',send('quote',4,{items:quote.items}))).status,409);
 await j('workshop',send('open',4));
 assert.equal((await api('workshop',send('start',5,{box:3}))).status,409);
 await j('workshop',send('start',5,{box:1}));
 const secondIntake=crypto.randomUUID();await j('intake',{unitId:unit,id:secondIntake,vehicleId:vehicle,appointmentId:null,category:'evaluation',odometer:1100,checklist:{identificationChecked:true,conditionRecorded:false,accessoriesDeclared:false}});
 const second=(action,revision,extra={})=>({...send(action,revision,extra),intakeId:secondIntake});
 await j('workshop',second('quote',0,{items:[{code:'service',qty:1,unitCents:100}]}));await j('workshop',second('approve',1));await j('workshop',second('open',2));
 assert.equal((await api('workshop',second('start',3,{box:1}))).status,409);
 assert.equal((await api('workshop',send('review',6))).status,409);
 await j('workshop',send('task',6,{index:0}));assert.equal((await api('workshop',send('task',7,{index:0}))).status,409);
 await j('workshop',send('task',7,{index:1}));await j('workshop',send('review',8));await j('workshop',second('start',3,{box:1}));await j('workshop',send('deliver',9));
 const h=await j('workshop-events?unit='+unit),first=h.events.filter(x=>x.intakeId===intakeId);
 assert.equal(first.length,10);assert.equal(first[0].snapshot.quote.totalCents,19500);assert.equal(first.at(-1).snapshot.quote.totalCents,19000);assert.equal(first.at(-1).snapshot.order.status,'delivered');assert.equal(first.at(-1).snapshot.order.box,null);assert.equal(first[3].snapshot.quote.decision,'simulated_master');
 assert.equal(h.publicAccess,false);assert.equal(h.commerceWrites,false);
 assert.equal((await call('/v1/public/workshop')).status,404);
 const [,isolated]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_workshop_events`]);assert.equal(isolated[0].n,0);
 const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_workshop_events','DELETE') d,has_table_privilege(current_user,'anna_auto.pilot_workshop_events','UPDATE') u")).rows[0];assert.deepEqual(priv,{d:false,u:false});
});


test('link privado temporário: revisão, revogação, expiração, aceite único e sem identidade externa',async()=>{
 const intakeId=crypto.randomUUID();await j('intake',{unitId:unit,id:intakeId,vehicleId:vehicle,appointmentId:null,category:'evaluation',odometer:1101,checklist:{identificationChecked:true,conditionRecorded:false,accessoriesDeclared:false}});
 const make=(action,revision,extra={})=>({id:crypto.randomUUID(),unitId:unit,intakeId,action,revision,...extra});
 const quote=(revision,value)=>make('quote',revision,{items:[{code:'service',qty:1,unitCents:value}]});
 const tok=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
 const digest=async token=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join('');
 const publicCall=(path,p,headers={})=>call('/v1/quote/'+path,p,{Authorization:'',...headers});
 const view=token=>publicCall('view',{token}),decision=(token,d)=>publicCall('decide',{token,decision:d});
 const grant=async(revision,token=tok())=>({token,p:{id:crypto.randomUUID(),unitId:unit,intakeId,revision,tokenHash:await digest(token)}});
 await j('workshop',quote(0,5500));const g1=await grant(1);assert.equal((await api('quote-link-issue',{...g1.p,token:g1.token})).status,400);await j('quote-link-issue',g1.p);assert.equal((await j('quote-link-issue',g1.p)).replayed,true);
 assert.equal((await api('quote-link-issue',(await grant(1)).p)).status,409);
 assert.equal((await view(tok())).status,404);assert.equal((await view(g1.token.toUpperCase())).status,404);
 const d=await (await view(g1.token)).json();assert.deepEqual(Object.keys(d).sort(),['expiresAt','pilot','quote']);assert.equal(d.quote.totalCents,5500);
 assert.equal((await publicCall('view',{token:g1.token},{Origin:'https://evil.invalid'})).status,403);
 rateOk=false;const n=touches;assert.equal((await view(g1.token)).status,429);assert.equal(touches,n);rateOk=true;
 const links=(await j('workshop-events?unit='+unit)).quoteLinks;assert.equal(links[0].status,'active');assert.equal(JSON.stringify(links).includes(g1.p.tokenHash),false);
 await j('quote-link-revoke',{id:g1.p.id,unitId:unit});assert.equal((await view(g1.token)).status,404);assert.equal((await decision(g1.token,'approve')).status,404);
 const g2=await grant(1);await j('quote-link-issue',g2.p);await j('workshop',quote(1,6500));assert.equal((await view(g2.token)).status,404);assert.equal((await decision(g2.token,'approve')).status,404);
 const expired=await grant(2);await db.exec('RESET ROLE');await db.transaction(async tx=>{await tx.query("SELECT set_config('anna_auto.organization_id',$1,true)",[org]);await tx.query("INSERT INTO anna_auto.pilot_quote_links(organization_id,unit_id,intake_id,revision,id,token_hash,unit_version,created_by,created_at,expires_at) VALUES($1,$2,$3,2,$4,$5,2,$6,clock_timestamp()-interval '31 minutes',clock_timestamp()-interval '1 minute')",[org,unit,intakeId,expired.p.id,expired.p.tokenHash,actor]);});await db.exec('SET ROLE runtime');
 assert.equal((await view(expired.token)).status,404);
 const g3=await grant(2);await j('quote-link-issue',g3.p);await j('activate',{unitId:unit,id:unit,active:false,version:2});assert.equal((await view(g3.token)).status,404);await j('activate',{unitId:unit,id:unit,active:true,version:3});assert.equal((await view(g3.token)).status,404);
 const g4=await grant(2);await j('quote-link-issue',g4.p);const res=await decision(g4.token,'reject');assert.equal(res.status,200,await res.clone().text());assert.equal((await res.json()).recorded,true);
 assert.equal((await view(g4.token)).status,404);assert.equal((await decision(g4.token,'approve')).status,404);assert.equal((await (await decision(g4.token,'reject')).json()).replayed,true);
 await j('workshop',quote(3,7300));const g5=await grant(4);await j('quote-link-issue',g5.p);
 const res2=await decision(g5.token,'approve');assert.equal(res2.status,200,await res2.clone().text());assert.equal((await res2.json()).recorded,true);
 const ev=(await j('workshop-events?unit='+unit)).events.filter(x=>x.intakeId===intakeId);assert.equal(ev.length,5);assert.equal(ev.at(-1).snapshot.quote.decision,'private_link_pilot');assert.equal(ev.at(-1).snapshot.quote.totalCents,7300);
 await j('workshop',make('open',5));assert.equal((await decision(g5.token,'reject')).status,404);
 const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_quote_links','DELETE') d,has_table_privilege(current_user,'anna_auto.pilot_quote_links','UPDATE') u,has_column_privilege(current_user,'anna_auto.pilot_quote_links','token_hash','UPDATE') hash_update")).rows[0];assert.deepEqual(priv,{d:false,u:false,hash_update:false});
 const [,isolated]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_quote_links`]);assert.equal(isolated[0].n,0);
});


test('catálogo de peças, compatibilidade cadastrada e consulta Commerce sem reserva',async()=>{
 const id=crypto.randomUUID(),part={id,partId:id,unitId:unit,revision:0,sku:'AUTO-DEMO-0001',category:'filter',vehicleId:vehicle,yearFrom:2023,yearTo:2025};
 assert.equal((await api('part-save',{...part,yearFrom:2025})).status,409);
 assert.equal((await api('part-save',{...part,sku:'REAL-0001'})).status,400);
 await j('part-save',part);assert.equal((await j('part-save',part)).replayed,true);
 const duplicate=crypto.randomUUID();assert.equal((await api('part-save',{...part,id:duplicate,partId:duplicate})).status,409);
 const id2=crypto.randomUUID();await j('part-save',{...part,id:id2,partId:id2,sku:'AUTO-DEMO-0002',category:'tire'});
 const revised={...part,id:crypto.randomUUID(),revision:1,yearFrom:2022};await j('part-save',revised);
 assert.equal((await api('part-save',{...revised,id:crypto.randomUUID(),revision:2,sku:'AUTO-DEMO-9999'})).status,409);
 await j('part-toggle',{id:crypto.randomUUID(),unitId:unit,partId:id,revision:2,enabled:false});await j('part-save',{...revised,id:crypto.randomUUID(),revision:3});assert.equal((await j('parts?unit='+unit)).parts.find(x=>x.partId===id).enabled,false);await j('part-toggle',{id:crypto.randomUUID(),unitId:unit,partId:id,revision:4,enabled:true});
 let p=await j('parts?unit='+unit);assert.equal(p.parts.length,2);assert.equal(p.parts.find(x=>x.partId===id).revision,5);assert.deepEqual(p.parts.find(x=>x.partId===id).fitment,{vehicleType:'car',brand:'Marca exemplo',model:'Modelo exemplo',yearFrom:2022,yearTo:2025});assert.equal(p.reference,null);
 const productId=crypto.randomUUID(),productId2=crypto.randomUUID(),packet={schema:'anna.commerce.stock-reference.v1',source:'anna-commerce',organizationId:'anna-one-piloto',unitId:'loja-ficticia',mode:'reference_only',snapshotId:crypto.randomUUID(),capturedAt:'2027-01-05T14:59:00.000Z',products:[{productId,sku:'AUTO-DEMO-0001',title:'Peça fictícia 0001',unit:'un',priceCents:4500,stockMillis:1000,stockVersion:1,catalogRevision:1},{productId:productId2,sku:'AUTO-DEMO-0002',title:'Peça fictícia 0002',unit:'un',priceCents:1200,stockMillis:-1000,stockVersion:1,catalogRevision:1}]};
 const wrap=(packet,u=unit)=>({id:packet.snapshotId,unitId:u,packet});
 assert.equal((await api('stock-reference',wrap({...packet,unitId:'outra-loja'}))).status,400);
 assert.equal((await api('stock-reference',wrap({...packet,capturedAt:'2027-01-03T14:59:00.000Z'}))).status,400);
 await j('stock-reference',wrap(packet));assert.equal((await j('stock-reference',wrap(packet))).replayed,true);
 const p0=await j('parts?unit='+unit);assert.equal(p0.reference.packet.products[0].stockMillis,1000);assert.equal(p0.reference.packet.products[1].stockMillis,-1000);assert.equal(p0.commerceWrites,false);
 const changed={...packet,snapshotId:crypto.randomUUID(),capturedAt:'2027-01-05T15:00:00.000Z',products:[{...packet.products[0],stockMillis:0,stockVersion:2},packet.products[1]]};await j('stock-reference',wrap(changed));
 assert.equal((await api('stock-reference',wrap({...packet,snapshotId:crypto.randomUUID()}))).status,409);
 assert.equal((await api('stock-reference',wrap({...changed,snapshotId:crypto.randomUUID(),capturedAt:'2027-01-05T15:01:00.000Z',products:[{...packet.products[0],stockVersion:1}]}))).status,409);
 assert.equal((await api('stock-reference',wrap({...changed,snapshotId:crypto.randomUUID(),capturedAt:'2027-01-05T15:02:00.000Z',products:[{...changed.products[0],productId:crypto.randomUUID()}]}))).status,409);
 const otherUnit=crypto.randomUUID();await j('unit',{id:otherUnit,name:'Oficina fictícia 2',profile:'parts',boxes:1});await j('activate',{id:otherUnit,unitId:otherUnit,version:1,active:true});assert.equal((await api('stock-reference',wrap(changed,otherUnit))).status,409);assert.equal((await j('parts?unit='+otherUnit)).reference,null);await j('activate',{id:otherUnit,unitId:otherUnit,version:2,active:false});
 const p1=await j('parts?unit='+unit);assert.equal(p1.reference.packet.products[0].stockMillis,0);assert.equal(p1.reference.packet.products[1].stockMillis,-1000);assert.equal(p1.paymentStatus,'not_registered');assert.equal(p1.fiscalStatus,'not_issued');
 const [,h]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${org},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_stock_references`]);assert.equal(h[0].n,2);
 const [,iso]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_part_revisions`]);assert.equal(iso[0].n,0);
 const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_stock_references','DELETE') d,has_table_privilege(current_user,'anna_auto.pilot_part_revisions','UPDATE') u")).rows[0];assert.deepEqual(priv,{d:false,u:false});
});


test('peça vinculada à revisão, aceite privado sem dados de estoque e rascunho Commerce',async()=>{
 const data=await j('parts?unit='+unit),part=data.parts.find(x=>x.sku==='AUTO-DEMO-0001'),ref=data.reference;
 const intakeId=crypto.randomUUID();await j('intake',{unitId:unit,id:intakeId,vehicleId:vehicle,appointmentId:null,category:'evaluation',odometer:1102,checklist:{identificationChecked:true,conditionRecorded:false,accessoriesDeclared:false}});
 const make=(action,revision,extra={})=>({id:crypto.randomUUID(),unitId:unit,intakeId,action,revision,...extra});
 const item={code:'catalog_part',partId:part.partId,partRevision:part.revision,qty:1,unitCents:4500},service={code:'service',qty:1,unitCents:3000};
 assert.equal((await api('workshop',make('quote',0,{items:[{...item,partRevision:1}]}))).status,409);
 assert.equal((await api('workshop',make('quote',0,{items:[item,item]}))).status,400);
 assert.equal((await api('workshop',make('quote',0,{items:[{...item,catalog:{title:'untrusted'}}]}))).status,400);
 const req=make('quote',0,{items:[item,service]});await j('workshop',req);assert.equal((await j('workshop',req)).replayed,true);
 const ev=(await j('workshop-events?unit='+unit)).events.find(x=>x.intakeId===intakeId);
 assert.equal(ev.snapshot.quote.items[0].catalog.sku,part.sku);assert.equal(ev.snapshot.quote.items[0].catalog.reference.stockMillis,0);assert.equal(ev.snapshot.quote.items[0].catalog.stockReserved,false);
 // The old price/revision are frozen, even if the catalogue metadata is changed.
 await j('part-toggle',{id:crypto.randomUUID(),unitId:unit,partId:part.partId,revision:part.revision,enabled:false});
 const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''),tokenHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join('');
 await j('quote-link-issue',{id:crypto.randomUUID(),unitId:unit,intakeId,revision:1,tokenHash});
 const publicView=await call('/v1/quote/view',{token},{Authorization:''});assert.equal(publicView.status,200);const pv=await publicView.json();assert.deepEqual(pv.quote.items[0],{code:'catalog_part',qty:1,unitCents:4500,title:'Peça fictícia 0001'});assert.equal(pv.quote.totalCents,7500);
 assert.equal((await call('/v1/quote/decide',{token,decision:'approve'},{Authorization:''})).status,200);
 await j('workshop',make('open',2));
 const handoff=()=>j('commerce-draft?unit='+unit+'&intake='+intakeId);
 const waiting=await handoff();assert.equal(waiting.orderDraft,null);assert.equal(waiting.scopedOrderDraft,null);assert.equal(waiting.financialDraft,null);assert.equal(waiting.materialDraft.stockReserved,false);assert.equal(waiting.materialDraft.stockConsumed,false);assert.equal(waiting.materialDraft.items[0].productId,ref.packet.products[0].productId);assert.equal(waiting.materialDraft.items[0].qtyMillis,1000);
 await j('workshop',make('start',3,{box:2}));await j('workshop',make('task',4,{index:0}));await j('workshop',make('task',5,{index:1}));await j('workshop',make('review',6));const done=await handoff();const preview=inspectDraft(done.orderDraft);assert.equal(preview.totalCents,7500);assert.equal(done.scopedOrderDraft.organizationId,org);assert.equal(done.scopedOrderDraft.unitId,unit);assert.equal(done.scopedOrderDraft.idempotencyKey,done.orderDraft.idempotencyKey);assert.equal(inspectDraft(done.scopedOrderDraft,{organizationId:org,unitId:unit}).totalCents,7500);assert.throws(()=>inspectDraft(done.scopedOrderDraft));assert.throws(()=>inspectDraft(done.scopedOrderDraft,{organizationId:other,unitId:unit}));assert.throws(()=>inspectDraft(done.scopedOrderDraft,{organizationId:org,unitId:other}));assert.equal(preview.canPost,false);assert.equal(done.materialDraft.stockConsumed,false);assert.equal(done.financialDraft.schema,"anna.auto.financial-draft.v1");assert.equal(done.financialDraft.totalCents,7500);assert.equal(done.financialDraft.idempotencyKey+":materials",done.materialDraft.idempotencyKey);assert.equal(done.financialDraft.orderCode,done.materialDraft.orderCode);assert.equal(done.financialDraft.items.find(x=>x.code==="catalog_part").productId,done.materialDraft.items[0].productId);assert.equal(done.financialDraft.items.find(x=>x.code==="catalog_part").referenceId,done.materialDraft.items[0].referenceId);assert.equal(done.financialDraft.paymentStatus,"not_registered");
 await j('workshop',make('deliver',7));assert.deepEqual((await handoff()).orderDraft,done.orderDraft);assert.deepEqual((await handoff()).financialDraft,done.financialDraft);assert.equal((await j('parts?unit='+unit)).reference.packet.products[0].stockMillis,0);
 assert.equal((await call('/v1/admin/commerce-draft?unit='+unit+'&intake='+intakeId,null,{Authorization:''})).status,401);
});

test('pós-venda: prazos adicionais, retornos independentes, revisão, histórico e isolamento',async()=>{
 const before=await j('workshop-events?unit='+unit),st=await j('state?unit='+unit);
 const latest=new Map();for(const e of before.events)latest.set(e.intakeId,e);
 const original=[...latest.values()].find(e=>e.snapshot.order?.status==='delivered'),undelivered=[...latest.values()].find(e=>e.snapshot.order?.status!=='delivered');
 assert.ok(original&&undelivered);const intakeId=original.intakeId,minKm=Math.max(...st.intakes.filter(i=>i.vehicleId===vehicle).map(i=>i.odometer));
 const make=(action,revision,extra={})=>({id:crypto.randomUUID(),unitId:unit,intakeId,revision,action,...extra});
 const term=make('term',0,{days:30,scope:'both',reason:'initial'});
 assert.equal((await api('aftercare',{...term,intakeId:undelivered.intakeId})).status,409);
 assert.equal((await api('aftercare',{...term,unitId:crypto.randomUUID()})).status,409);
 assert.equal((await api('aftercare',{...term,days:0})).status,400);
 assert.equal((await api('aftercare',{...term,customerPhone:'123'})).status,400);
 principal='teacher';const n=touches;assert.equal((await api('aftercare',term)).status,403);assert.equal((await api('aftercare-events?unit='+unit)).status,403);assert.equal(touches,n);principal='master';
 assert.equal((await call('/v1/public/aftercare')).status,404);assert.equal((await call('/v1/admin/aftercare-events?unit='+unit,null,{Authorization:''})).status,401);
 // An unregistered or expired administrative term must never prevent a return.
 const ret=make('return_open',0,{reason:'same_symptom',odometer:minKm+10});assert.equal((await api('aftercare',{...ret,odometer:minKm-1})).status,409);
 assert.equal((await j('aftercare',ret)).replayed,false);assert.equal((await j('aftercare',ret)).replayed,true);
 assert.equal((await api('aftercare',{...ret,reason:'other'})).status,409);
 assert.equal((await api('aftercare',make('return_open',1,{reason:'quality',odometer:minKm+10}))).status,409);
 assert.equal((await api('aftercare',make('return_close',1,{caseId:ret.id,resolution:'adjusted'}))).status,409);
 assert.equal((await api('aftercare',make('assessment',1,{caseId:ret.id,finding:'same_issue',decision:'covered_by_registered_term'}))).status,409);
 await j('aftercare',make('assessment',1,{caseId:ret.id,finding:'inspection_required',decision:'pending'}));
 assert.equal((await api('aftercare',make('return_close',2,{caseId:ret.id,resolution:'adjusted'}))).status,409);
 await j('aftercare',make('assessment',2,{caseId:ret.id,finding:'same_issue',decision:'manual_review'}));await j('aftercare',make('return_close',3,{caseId:ret.id,resolution:'adjusted'}));
 assert.equal((await api('aftercare',make('return_close',4,{caseId:ret.id,resolution:'adjusted'}))).status,409);
 await j('aftercare',{...term,id:crypto.randomUUID(),revision:4});
 const ret2=make('return_open',5,{reason:'scheduled_review',odometer:minKm+20});await j('aftercare',ret2);
 // Revising the additional term preserves what was registered at the opening of this return.
 await j('aftercare',make('term',6,{days:60,scope:'services',reason:'correction'}));
 assert.equal((await api('aftercare',make('assessment',6,{caseId:ret2.id,finding:'same_issue',decision:'covered_by_registered_term'}))).status,409);
 await j('aftercare',make('assessment',7,{caseId:ret2.id,finding:'same_issue',decision:'covered_by_registered_term'}));
 await j('aftercare',make('return_close',8,{caseId:ret2.id,resolution:'repaired'}));
 assert.equal((await api('aftercare',make('followup',9,{result:'pending',dueDay:'2026-12-31'}))).status,400);
 await j('aftercare',make('followup',9,{result:'pending',dueDay:'2027-01-10'}));
 await j('aftercare',make('followup',10,{result:'satisfied',dueDay:null}));
 const result=await j('aftercare-events?unit='+unit),rows=result.events.filter(x=>x.intakeId===intakeId),final=rows.at(-1).snapshot;
 assert.equal(rows.length,11);assert.equal(final.orderCode,original.snapshot.order.code);assert.equal(final.term.days,60);assert.equal(final.returns[0].termAtOpening,'not_registered');assert.equal(final.returns[0].term,null);assert.equal(final.returns[1].term.days,30);assert.equal(final.returns[1].resolution,'repaired');assert.equal(final.followup.result,'satisfied');
 assert.deepEqual((await j('workshop-events?unit='+unit)).events,before.events);assert.equal(result.commerceWrites,false);assert.equal(result.publicAccess,false);assert.equal(result.paymentStatus,'not_registered');
 const [,isolated]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_aftercare_events`]);assert.equal(isolated[0].n,0);
 const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_aftercare_events','DELETE') d,has_table_privilege(current_user,'anna_auto.pilot_aftercare_events','UPDATE') u")).rows[0];assert.deepEqual(priv,{d:false,u:false});
 const active=(await j('units')).units.find(x=>x.id===unit);await j('activate',{unitId:unit,id:unit,active:false,version:active.version});assert.equal((await api('aftercare',make('followup',11,{result:'closed',dueDay:null}))).status,409);assert.equal((await j('aftercare-events?unit='+unit)).events.length,11);await j('activate',{unitId:unit,id:unit,active:true,version:active.version+1});
});

test('equipe versionada, atribuição de item, pausas, custo, exclusão de concorrência e OS protegida',async()=>{
 const staff=crypto.randomUUID(),otherStaff=crypto.randomUUID(),save={id:staff,professionalId:staff,unitId:unit,revision:0,label:'Profissional fictício 1',role:'mechanic',hourlyCents:5000};
 assert.equal((await api('team-save',{...save,label:'Nome real'})).status,400);await j('team-save',save);assert.equal((await j('team-save',save)).replayed,true);
 assert.equal((await api('team-save',{...save,id:otherStaff,professionalId:otherStaff})).status,409);
 await j('team-save',{...save,id:otherStaff,professionalId:otherStaff,label:'Profissional fictício 2',role:'assistant',hourlyCents:2000});
 await j('team-save',{...save,id:crypto.randomUUID(),revision:1,hourlyCents:6000});
 principal='teacher';const n=touches;assert.equal((await api('team?unit='+unit)).status,403);assert.equal((await api('team-save',save)).status,403);assert.equal(touches,n);principal='master';
 assert.equal((await call('/v1/public/team')).status,404);
 const intakeId=crypto.randomUUID(),st=await j('state?unit='+unit),km=Math.max(...st.intakes.map(i=>i.odometer));
 await j('intake',{unitId:unit,id:intakeId,vehicleId:vehicle,appointmentId:null,category:'evaluation',odometer:km+1,checklist:{identificationChecked:true,conditionRecorded:true,accessoriesDeclared:false}});
 const w=(action,revision,extra={})=>({id:crypto.randomUUID(),unitId:unit,intakeId,revision,action,...extra});
 await j('workshop',w('quote',0,{items:[{code:'service',qty:1,unitCents:5000},{code:'evaluation',qty:1,unitCents:2000}]}));await j('workshop',w('approve',1));await j('workshop',w('open',2));
 const makeAssign=(idx,f=staff,fr=2)=>{const id=crypto.randomUUID();return {id,assignmentId:id,unitId:unit,intakeId,action:'assign',revision:0,workshopRevision:3,itemIndex:idx,professionalId:f,professionalRevision:fr}};
 assert.equal((await api('labor',makeAssign(0,staff,1))).status,409);assert.equal((await api('labor',makeAssign(7))).status,409);
 const a=makeAssign(0),b=makeAssign(1);
 await j('labor',a);assert.equal((await j('labor',a)).replayed,true);assert.equal((await api('labor',makeAssign(0,otherStaff,1))).status,409);
 await j('labor',b);
 const event=(assignmentId,action,revision,workshopRevision)=>({id:crypto.randomUUID(),unitId:unit,assignmentId,action,revision,workshopRevision});
 assert.equal((await api('labor',event(a.id,'start',1,3))).status,409);
 await j('workshop',w('start',3,{box:2}));
 const start=event(a.id,'start',1,4);await j('labor',start);assert.equal((await j('labor',start)).replayed,true);
 assert.equal((await api('labor',event(b.id,'start',1,4))).status,409);
 assert.equal((await api('workshop',w('task',4,{index:0}))).status,409);
 assert.equal((await api('team-toggle',{id:crypto.randomUUID(),unitId:unit,professionalId:staff,revision:2,active:false})).status,409);
 assert.equal((await api('labor',event(a.id,'cancel',2,4))).status,409);
 await j('team-save',{...save,id:crypto.randomUUID(),revision:2,hourlyCents:7000});
 clockValue=new Date('2027-01-05T15:15:00Z');await j('labor',event(a.id,'pause',2,4));await j('labor',event(b.id,'start',1,4));
 assert.equal((await api('labor',event(a.id,'resume',3,4))).status,409);
 clockValue=new Date('2027-01-05T15:20:00Z');await j('labor',event(b.id,'complete',2,4));await j('workshop',w('task',4,{index:1}));
 assert.equal((await api('labor',event(a.id,'resume',3,4))).status,409);
 await j('labor',event(a.id,'resume',3,5));clockValue=new Date('2027-01-05T15:30:00Z');const complete=event(a.id,'complete',4,5);await j('labor',complete);assert.equal((await j('labor',complete)).replayed,true);
 await j('workshop',w('task',5,{index:0}));await j('workshop',w('review',6));await j('workshop',w('deliver',7));
 const team=await j('team?unit='+unit),aLast=team.labor.filter(x=>x.assignmentId===a.id).at(-1),bLast=team.labor.filter(x=>x.assignmentId===b.id).at(-1);
 assert.equal(aLast.snapshot.hourlyCents,6000);assert.equal(aLast.snapshot.workedMs,25*60000);assert.equal(aLast.snapshot.costCents,2500);assert.equal(bLast.snapshot.workedMs,5*60000);assert.equal(bLast.snapshot.costCents,500);assert.equal(aLast.status,'completed');
 await j('team-toggle',{id:crypto.randomUUID(),unitId:unit,professionalId:staff,revision:3,active:false});
 const latestWork=new Map();for(const e of (await j('workshop-events?unit='+unit)).events)latestWork.set(e.intakeId,e);const otherWork=[...latestWork.values()].find(e=>e.snapshot.order?.status==='working');
 const assignId=crypto.randomUUID(),c={id:assignId,assignmentId:assignId,unitId:unit,intakeId:otherWork.intakeId,action:'assign',revision:0,workshopRevision:otherWork.revision,itemIndex:0,professionalId:otherStaff,professionalRevision:1};
 await j('labor',c);assert.equal((await api('workshop',{id:crypto.randomUUID(),unitId:unit,intakeId:otherWork.intakeId,revision:otherWork.revision,action:'cancel_os',reason:'administrative',commerceChecked:true})).status,409);await j('labor',event(c.id,'cancel',1,otherWork.revision));const reassign=crypto.randomUUID();await j('labor',{...c,id:reassign,assignmentId:reassign});await j('labor',event(reassign,'cancel',1,otherWork.revision));
 const x1=crypto.randomUUID(),x2=crypto.randomUUID(),attempts=await Promise.all([api('labor',{...c,id:x1,assignmentId:x1}),api('labor',{...c,id:x2,assignmentId:x2})]);assert.deepEqual(attempts.map(x=>x.status).sort(),[200,409]);await j('labor',event(attempts[0].status===200?x1:x2,'cancel',1,otherWork.revision));
 const [,isolated]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT (SELECT count(*) FROM anna_auto.pilot_team_revisions)+(SELECT count(*) FROM anna_auto.pilot_labor_events) AS n`]);assert.equal(Number(isolated[0].n),0);
 const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_team_revisions','DELETE') d,has_table_privilege(current_user,'anna_auto.pilot_labor_events','UPDATE') u")).rows[0];assert.deepEqual(priv,{d:false,u:false});assert.equal(team.commerceWrites,false);assert.equal(team.paymentStatus,'not_registered');
 clockValue=new Date('2027-01-05T15:00:00Z');
});

test('prévia Master de quatro perfis com projeções segregadas, sem habilitar conta',async()=>{
 const staff=Object.values(Object.fromEntries((await j('team?unit='+unit)).staff.map(x=>[x.professionalId,x]))).find(x=>x.active);
 const fetchRole=(role,professional)=>j('profile-preview?unit='+unit+'&role='+role+(professional?'&professional='+professional:''));
 const owner=await fetchRole('owner'),recep=await fetchRole('reception'),cash=await fetchRole('cashier'),mechanic=await fetchRole('mechanic',staff.professionalId);
 assert.equal(owner.preview,true);assert.equal(owner.readOnly,true);assert.equal(owner.staffWrites,false);assert.ok(owner.data.reception.length);assert.ok(owner.data.cashier.length);
 assert.equal(recep.data.cashier.length,0);assert.ok(recep.data.reception.length);assert.ok(recep.data.appointments.length);assert.equal(recep.data.mechanics.length,0);assert.ok(!JSON.stringify(recep.data).includes('totalCents'));
 assert.equal(cash.data.reception.length,0);assert.equal(cash.data.appointments.length,0);assert.ok(cash.data.cashier.every(x=>['ready','delivered'].includes(x.status)&&Object.keys(x).length===3));
 assert.equal(mechanic.data.reception.length,0);assert.equal(mechanic.data.cashier.length,0);assert.ok(mechanic.data.mechanics.every(x=>Object.keys(x).every(k=>['assignment_id','code','title','item_index','status'].includes(k))));
 assert.equal((await api('profile-preview?unit='+unit+'&role=master')).status,400);
 assert.equal((await api('profile-preview?unit='+unit+'&role=mechanic&professional='+other)).status,403);
 const g=await j('staff-grants?unit='+unit);assert.equal(g.enabled,false);assert.equal(g.grants.length,0);
 assert.equal((await call('/v1/staff/workspace')).status,403);assert.equal((await api('staff-grant',{})).status,403);
});
test('vínculo Portal individual, consulta limitada e revogação em laboratório',async()=>{
 const old=env.MASTER_AUTH,sub=crypto.randomUUID(),email='reception@example.invalid',id=crypto.randomUUID();let permitted=true,memberOrg=org;
 try{
 env.PILOT_STAFF_ENABLED='true';
 env.MASTER_AUTH={fetch:async req=>{const u=new URL(req.url),p=u.pathname;
 if(p==='/v1/auth/verify')return Response.json({authenticated:true,user_id:principal==='master'?actor:sub});
 if(p==='/v1/admin/authorize')return Response.json({authenticated:true,admin_authorized:principal==='master'});
 if(p==='/v1/admin/institutions')return Response.json({items:[{id:org,status:'active',parent_institution_id:null}]});
 if(p==='/v1/admin/user-modules')return Response.json({institution_id:org,institution_status:'active',user:{id:sub,email,role:'operator',active:true},modules:[{code:'anna-auto',status:'available',effective:permitted,user_enabled:permitted,institution_enabled:true}]});
 if(p==='/v1/institution/me')return Response.json({authorized:true,institutions:[{id:memberOrg,role:'operator'}],modules:permitted?[{code:'anna-auto'}]:[]});
 return new Response(null,{status:404});}};
 const p={id,grantId:id,unitId:unit,revision:0,email,role:'reception',professionalId:null};
 permitted=false;assert.equal((await api('staff-grant',p)).status,403);permitted=true;
 await j('staff-grant',p);assert.equal((await j('staff-grant',p)).replayed,true);
 principal='staff';const r=await call('/v1/staff/workspace');assert.equal(r.status,200);const d=await r.json();assert.equal(d.preview,false);assert.equal(d.role,'reception');assert.equal(d.staffWrites,false);assert.equal(d.data.cashier.length,0);
 assert.equal((await call('/v1/staff/workspace',{})).status,405);assert.equal((await api('units')).status,403);
 memberOrg=other;assert.equal((await call('/v1/staff/workspace')).status,403);memberOrg=org;permitted=false;assert.equal((await call('/v1/staff/workspace')).status,403);permitted=true;
 principal='master';await j('staff-grant',{id:crypto.randomUUID(),grantId:id,unitId:unit,revision:1});principal='staff';assert.equal((await call('/v1/staff/workspace')).status,403);
 }finally{principal='master';env.MASTER_AUTH=old;delete env.PILOT_STAFF_ENABLED;}
});
test('contrato de frota, vigência, teto, OS entregue única, encerramento e isolamento',async()=>{
 const id=crypto.randomUUID(),c0={id,contractId:id,unitId:unit,fleetId:fleet,label:'Contrato fictício 1',startsOn:'2026-01-01',endsOn:'2028-01-01',ceilingCents:20000,intervalDays:90,intervalKm:5000};
 assert.equal((await api('contract-save',{...c0,endsOn:'2026-02-30'})).status,400);
 assert.equal((await api('contract-save',{...c0,fleetId:other})).status,409);
 await j('contract-save',c0);assert.equal((await j('contract-save',c0)).replayed,true);
 const w=(await j('workshop-events?unit='+unit)).events.filter(x=>x.snapshot.order?.status==='delivered')[0];
 const p={id:crypto.randomUUID(),unitId:unit,contractId:id,intakeId:w.intakeId,workshopRevision:w.revision};
 assert.equal((await api('contract-service',{...p,workshopRevision:1})).status,409);
 const tiny=crypto.randomUUID();await j('contract-save',{...c0,id:tiny,contractId:tiny,label:'Contrato fictício 2',ceilingCents:1});assert.equal((await api('contract-service',{...p,id:crypto.randomUUID(),contractId:tiny})).status,409);
 await j('contract-service',p);assert.equal((await j('contract-service',p)).replayed,true);
 assert.equal((await api('contract-service',{...p,id:crypto.randomUUID()})).status,409);
 const close={id:crypto.randomUUID(),unitId:unit,contractId:id};await j('contract-close',close);assert.equal((await j('contract-close',close)).replayed,true);
 const d=await j('contracts?unit='+unit);assert.equal(d.contracts.length,3);assert.equal(d.contracts.find(x=>x.contractId===id&&x.revision===2).active,false);assert.equal(d.services.length,1);assert.equal(d.services[0].totalCents,w.snapshot.quote.totalCents);
 const [,r]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_contract_services`]);assert.equal(r[0].n,0);
});
test('processo institucional, conferência e dossiê fiscal fictício, sem duplicar OS',async()=>{
 const d=await j('contracts?unit='+unit),service=d.services[0],id=crypto.randomUUID(),empty={conditions:false,documents:false,scope:false},full={conditions:true,documents:true,scope:true};
 const p={id,caseId:id,unitId:unit,revision:0,customerId:customer,contractId:service.contractId,label:'Processo fictício 1',kind:'institutional',deadline:'2027-02-01',status:'draft',checklist:empty};
 assert.equal((await api('institutional-case',{...p,kind:'tender'})).status,409);
 assert.equal((await api('institutional-case',{...p,contractId:other})).status,409);
 await j('institutional-case',p);assert.equal((await j('institutional-case',p)).replayed,true);
 const b=crypto.randomUUID(),bempty={acceptance:false,amount:false,documentReference:false},bfull={acceptance:true,amount:true,documentReference:true};
 const bp={id:b,billingId:b,unitId:unit,revision:0,caseId:id,caseRevision:1,serviceId:service.id,status:'draft',checklist:bempty};
 assert.equal((await api('institutional-billing',bp)).status,409);
 const rev={id:crypto.randomUUID(),caseId:id,unitId:unit,revision:1,status:'reviewed',checklist:full};
 assert.equal((await api('institutional-case',{...rev,checklist:empty})).status,400);await j('institutional-case',rev);
 await j('institutional-billing',{...bp,caseRevision:2});assert.equal((await j('institutional-billing',{...bp,caseRevision:2})).replayed,true);
 const duplicate=crypto.randomUUID();assert.equal((await api('institutional-billing',{...bp,id:duplicate,billingId:duplicate,caseRevision:2})).status,409);
 const end={id:crypto.randomUUID(),caseId:id,unitId:unit,revision:2,status:'closed',checklist:full};assert.equal((await api('institutional-case',end)).status,409);
 assert.equal((await api('institutional-billing',{id:crypto.randomUUID(),billingId:b,unitId:unit,revision:1,status:'reviewed',checklist:bempty})).status,400);
 await j('institutional-billing',{id:crypto.randomUUID(),billingId:b,unitId:unit,revision:1,status:'reviewed',checklist:bfull});
 await j('institutional-billing',{id:crypto.randomUUID(),billingId:b,unitId:unit,revision:2,status:'closed',checklist:bfull});
 await j('institutional-case',end);
 const res=await j('institutional?unit='+unit);assert.equal(res.cases.length,3);assert.equal(res.billing.length,3);assert.equal(res.billing.at(-1).status,'closed');assert.equal(res.billing.at(-1).totalCents,service.totalCents);assert.equal(res.fiscalStatus,'not_issued');assert.equal(res.paymentStatus,'not_registered');
 const [,r]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_billing_revisions`]);assert.equal(r[0].n,0);
 const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_billing_revisions','DELETE') d,has_table_privilege(current_user,'anna_auto.pilot_institutional_revisions','UPDATE') u")).rows[0];assert.deepEqual(priv,{d:false,u:false});
});
test('licitação fictícia de órgão público sem contrato, cancelamento preservado',async()=>{
 const person=crypto.randomUUID();await j('customer',{unitId:unit,id:person,label:'Cliente fictício 002',kind:'public_body'});
 const id=crypto.randomUUID(),checklist={conditions:false,documents:false,scope:false},p={id,caseId:id,unitId:unit,revision:0,customerId:person,contractId:null,label:'Processo fictício 2',kind:'tender',deadline:'2027-03-01',status:'draft',checklist};
 await j('institutional-case',p);await j('institutional-case',{id:crypto.randomUUID(),caseId:id,unitId:unit,revision:1,status:'cancelled',checklist});
 const r=await j('institutional?unit='+unit);assert.equal(r.cases.filter(x=>x.caseId===id).at(-1).status,'cancelled');
});
test('adicional separado, decisão única e proteção do orçamento original',async()=>{
 const intakeId=(await j('state?unit='+unit)).intakes.find(i=>i.odometer===1100).id,latest=(await j('workshop-events?unit='+unit)).events.filter(e=>e.intakeId===intakeId).at(-1);
 const grant=async()=>{const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''),tokenHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join('');return {token,p:{id:crypto.randomUUID(),unitId:unit,intakeId,revision:latest.revision,code:'service',qty:1,unitCents:2500,tokenHash,consent:true}}};
 const view=token=>call('/v1/supplement/view',{token},{Authorization:''}),decide=(token,decision)=>call('/v1/supplement/decide',{token,decision},{Authorization:''}),act=(id,action)=>({id,unitId:unit,action});
 const a=await grant(),b=await grant(),c=await grant();
 assert.equal((await api('supplement-propose',{...a.p,code:'part'})).status,400);await j('supplement-propose',a.p);assert.equal((await api('workshop',{id:crypto.randomUUID(),unitId:unit,intakeId,revision:latest.revision,action:'cancel_os',reason:'administrative',commerceChecked:true})).status,409);assert.equal((await j('supplement-propose',a.p)).replayed,true);assert.equal((await api('supplement-propose',b.p)).status,409);assert.equal((await api('supplement-action',act(a.p.id,'complete'))).status,409);
 const r=await view(a.token);assert.equal(r.status,200,await r.clone().text());const d=await r.json();assert.deepEqual(Object.keys(d.proposal).sort(),['baseCents','code','protocol','qty','unitCents']);assert.equal(d.proposal.baseCents,100);assert.equal(d.proposal.unitCents,2500);
 assert.equal((await view(b.token)).status,404);assert.equal((await decide(a.token,'reject')).status,200);assert.equal((await decide(a.token,'approve')).status,404);
 await j('supplement-propose',b.p);await j('supplement-action',act(b.p.id,'cancel'));assert.equal((await view(b.token)).status,404);
 await j('supplement-propose',c.p);let accepted=await decide(c.token,'approve');assert.equal(accepted.status,200,await accepted.clone().text());assert.equal((await (await decide(c.token,'approve')).json()).replayed,true);assert.equal((await view(c.token)).status,404);assert.equal((await api('supplement-action',act(c.p.id,'cancel'))).status,409);
 const w=await j('workshop-events?unit='+unit);assert.deepEqual(w.events.filter(e=>e.intakeId===intakeId).at(-1).snapshot.quote,latest.snapshot.quote);assert.equal(w.supplements.find(x=>x.id===c.p.id).status,'approve');assert.equal(JSON.stringify(w.supplements).includes(c.p.tokenHash),false);
 const [,iso]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_supplements`]);assert.equal(iso[0].n,0);
 const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_supplements','DELETE') d,has_column_privilege(current_user,'anna_auto.pilot_supplements','unit_cents','UPDATE') u")).rows[0];assert.deepEqual(priv,{d:false,u:false});
});
test('acompanhamento privado atualizado, limitado, revogável e sem login',async()=>{
 const intakeId=(await j('state?unit='+unit)).intakes.find(i=>i.odometer===1100).id;
 const make=async()=>{const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''),tokenHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join('');return {token,p:{id:crypto.randomUUID(),unitId:unit,intakeId,tokenHash,consent:true}}};
 const view=token=>call('/v1/followup/view',{token},{Authorization:''});
 const g=await make(),g2=await make();assert.equal((await api('followup-link-issue',{...g.p,consent:false})).status,400);await j('followup-link-issue',g.p);assert.equal((await j('followup-link-issue',g.p)).replayed,true);assert.equal((await api('followup-link-issue',g2.p)).status,409);
 let r=await view(g.token);assert.equal(r.status,200,await r.clone().text());let d=await r.json();assert.deepEqual(Object.keys(d.followup).sort(),['protocol','status','updatedAt']);assert.equal(d.followup.status,'working');assert.equal((await view(g2.token)).status,404);
 const latest=(await j('workshop-events?unit='+unit)).events.filter(e=>e.intakeId===intakeId).at(-1);await j('workshop',{id:crypto.randomUUID(),unitId:unit,intakeId,revision:latest.revision,action:'task',index:0});
 const after=(await j('workshop-events?unit='+unit)).events.filter(e=>e.intakeId===intakeId).at(-1);const review={id:crypto.randomUUID(),unitId:unit,intakeId,revision:after.revision,action:'review'};assert.equal((await api('workshop',review)).status,409);const extra=(await j('workshop-events?unit='+unit)).supplements.find(x=>x.intakeId===intakeId&&x.status==='approve');assert.ok(extra);await j('supplement-action',{id:extra.id,unitId:unit,action:'complete'});assert.equal((await j('supplement-action',{id:extra.id,unitId:unit,action:'complete'})).replayed,true);await j('workshop',review);
 const final=(await j('workshop-events?unit='+unit)).events.filter(e=>e.intakeId===intakeId).at(-1);assert.equal(final.snapshot.quote.totalCents,100);assert.equal(final.snapshot.supplements.length,1);
 const draft=await j('commerce-draft?unit='+unit+'&intake='+intakeId);assert.equal(draft.financialDraft.totalCents,2600);assert.equal(draft.orderDraft.totalCents,2600);assert.equal(inspectDraft(draft.orderDraft).totalCents,2600);assert.equal(draft.financialDraft.items.length,2);const cash=await j('profile-preview?unit='+unit+'&role=cashier');assert.equal(cash.data.cashier.find(x=>x.code===final.snapshot.order.code).totalCents,2600);d=await (await view(g.token)).json();assert.equal(d.followup.status,'ready');assert.equal((await call('/v1/followup/view',{token:g.token,extra:true},{Authorization:''})).status,404);
 const list=(await j('workshop-events?unit='+unit)).followupLinks;assert.equal(list.find(x=>x.id===g.p.id).status,'active');assert.equal(JSON.stringify(list).includes(g.p.tokenHash),false);
 rateOk=false;assert.equal((await view(g.token)).status,429);rateOk=true;
 await j('followup-link-revoke',{id:g.p.id,unitId:unit});assert.equal((await view(g.token)).status,404);
 await j('followup-link-issue',g2.p);
 const u=(await j('units')).units.find(x=>x.id===unit);await j('activate',{unitId:unit,id:unit,active:false,version:u.version});assert.equal((await view(g2.token)).status,404);await j('activate',{unitId:unit,id:unit,active:true,version:u.version+1});assert.equal((await view(g2.token)).status,404);
 const [,iso]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_followup_links`]);assert.equal(iso[0].n,0);
 const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_followup_links','DELETE') d,has_column_privilege(current_user,'anna_auto.pilot_followup_links','token_hash','UPDATE') u")).rows[0];assert.deepEqual(priv,{d:false,u:false});
});
test('vistoria e imagem restritas ao tenant, sem edição ou exclusão',async()=>{
 const r=(await j('workshop-events?unit='+unit)).inspections;assert.equal(r.length,8);assert.equal(r.filter(x=>x.phase==='receipt').length,5);assert.equal(r.filter(x=>x.phase==='delivery').length,3);
 const photo=r.find(x=>x.imageCount===1);assert.ok(photo);assert.equal((await api('inspection-detail?unit='+other+'&id='+photo.id)).status,404);
 const [,iso]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_inspections`]);assert.equal(iso[0].n,0);
 const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_inspections','DELETE') d,has_table_privilege(current_user,'anna_auto.pilot_inspections','UPDATE') u")).rows[0];assert.deepEqual(priv,{d:false,u:false});
 const {safeJpeg}=await import('../src/inspection.mjs');assert.ok(safeJpeg(sampleImage));let raw=Uint8Array.from(atob(sampleImage),c=>c.charCodeAt(0)),forged=new Uint8Array(raw.length+8);forged.set(raw.subarray(0,2));forged.set([255,225,0,6,69,88,73,70],2);forged.set(raw.subarray(2),10);assert.equal(safeJpeg(btoa(String.fromCharCode(...forged))),false);
 assert.equal(safeJpeg(sampleImage+'AAAA'),false);
});
test('cancelar, reabrir e corrigir OS sem apagar histórico nem cobrar novamente',async()=>{
 const state=await j('state?unit='+unit),km=Math.max(...state.intakes.map(x=>x.odometer)),intakeId=crypto.randomUUID();
 await j('intake',{unitId:unit,id:intakeId,vehicleId:vehicle,appointmentId:null,category:'evaluation',odometer:km+1,checklist:{identificationChecked:true,conditionRecorded:true,accessoriesDeclared:false}});
 const make=(action,revision,extra={})=>({id:crypto.randomUUID(),unitId:unit,intakeId,revision,action,...extra}),exc=(action,revision,extra={})=>make(action,revision,{reason:'administrative',commerceChecked:true,...extra});
 await j('workshop',make('quote',0,{items:[{code:'service',qty:1,unitCents:5000}]}));await j('workshop',make('approve',1));await j('workshop',make('open',2));
 const original=(await j('workshop-events?unit='+unit)).events.filter(e=>e.intakeId===intakeId).at(-1).snapshot;
 const f0={id:crypto.randomUUID(),unitId:unit,intakeId,revision:0,workshopRevision:3,day:'2027-01-06',time:'10:30',reason:'initial'};assert.equal((await api('forecast-save',{...f0,day:'2027-01-02'})).status,400);await j('forecast-save',f0);assert.equal((await j('forecast-save',f0)).replayed,true);assert.equal((await api('forecast-save',{...f0,id:crypto.randomUUID()})).status,409);
 const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''),tokenHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join(''),g={id:crypto.randomUUID(),unitId:unit,intakeId,tokenHash,consent:true};await j('followup-link-issue',g);assert.equal(Date.parse((await (await call('/v1/followup/view',{token},{Authorization:''})).json()).followup.expectedAt),Date.parse('2027-01-06T13:30:00.000Z'));
 assert.equal((await api('workshop',exc('cancel_os',3,{commerceChecked:false}))).status,400);
 const cancel=exc('cancel_os',3);await j('workshop',cancel);assert.equal((await j('workshop',cancel)).replayed,true);assert.equal((await api('workshop',{...cancel,reason:'duplicate'})).status,409);
 assert.equal((await api('commerce-draft?unit='+unit+'&intake='+intakeId)).status,409);
 assert.equal((await (await call('/v1/followup/view',{token},{Authorization:''})).json()).followup.status,'canceled');assert.equal((await api('workshop',make('start',4,{box:1}))).status,409);
 await j('workshop',exc('reopen_os',4,{index:null}));assert.equal((await (await call('/v1/followup/view',{token},{Authorization:''})).json()).followup.expectedAt,undefined);const f1={...f0,id:crypto.randomUUID(),revision:1,workshopRevision:5,time:'12:30',reason:'adjustment'};await j('forecast-save',f1);assert.equal(Date.parse((await (await call('/v1/followup/view',{token},{Authorization:''})).json()).followup.expectedAt),Date.parse('2027-01-06T15:30:00Z'));await j('workshop',make('start',5,{box:2}));
 assert.equal((await api('workshop',exc('correct_task',6,{index:0}))).status,409);
 await j('workshop',make('task',6,{index:0}));assert.equal((await api('workshop',exc('cancel_os',7))).status,409);
 await j('workshop',exc('correct_task',7,{index:0,reason:'checked_by_mistake'}));assert.equal((await api('workshop',make('review',8))).status,409);
 await j('workshop',make('task',8,{index:0}));await j('workshop',make('review',9));const draft1=(await j('commerce-draft?unit='+unit+'&intake='+intakeId)).financialDraft;assert.equal(draft1.totalCents,5000);
 await j('workshop',exc('reopen_os',10,{index:0,reason:'redo_required'}));
 assert.equal((await j('commerce-draft?unit='+unit+'&intake='+intakeId)).financialDraft,null);
 await j('workshop',make('start',11,{box:2}));await j('workshop',make('task',12,{index:0}));await j('workshop',make('review',13));
 const draft2=(await j('commerce-draft?unit='+unit+'&intake='+intakeId)).financialDraft;assert.deepEqual(draft1,draft2);
 const current=make('deliver',14);await inspectionFixture(current,'delivery');assert.equal((await api('workshop',exc('reopen_os',14,{index:0}))).status,409);
 await j('workshop',current);assert.equal((await api('workshop',exc('cancel_os',15))).status,409);assert.equal((await api('workshop',exc('reopen_os',15,{index:0}))).status,409);
 const history=(await j('workshop-events?unit='+unit)).events.filter(e=>e.intakeId===intakeId);assert.equal(history.length,15);assert.deepEqual(history.filter(x=>['cancel_os','reopen_os','correct_task'].includes(x.action)).map(x=>x.action),['cancel_os','reopen_os','correct_task','reopen_os']);assert.deepEqual(history.at(-1).snapshot.quote,original.quote);assert.equal(history.at(-1).snapshot.order.code,original.order.code);assert.equal(history.at(-1).snapshot.order.status,'delivered');
 assert.equal((await (await call('/v1/followup/view',{token},{Authorization:''})).json()).followup.status,'delivered');await j('followup-link-revoke',{id:g.id,unitId:unit});
 const priv=(await db.query("SELECT has_column_privilege(current_user,'anna_auto.pilot_workshop_events','exception_action','UPDATE') u")).rows[0];assert.deepEqual(priv,{u:false});
});
test('integração Master: agendamento solicitado, plano preventivo e estimativa de custos',async()=>{
 const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''),tokenHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,'0')).join(''),g={id:crypto.randomUUID(),unitId:unit,vehicleId:vehicle,tokenHash,consent:true};await j('booking-link-issue',g);
 const view=await call('/v1/booking/view',{token},{Authorization:''});assert.equal(view.status,200,await view.clone().text());const v=await view.json();assert.equal(v.booking.status,'active');assert.ok(v.slots.length);const slot=v.slots[0];const req={token,day:slot.day,start:slot.start,category:'preventive'};
 const submission=await call('/v1/booking/request',req,{Authorization:''});assert.equal(submission.status,200,await submission.clone().text());assert.equal((await submission.json()).status,'pending');assert.equal((await (await call('/v1/booking/request',req,{Authorization:''})).json()).replayed,true);await j('booking-decide',{id:g.id,unitId:unit,decision:'approved'});assert.equal((await j('booking-decide',{id:g.id,unitId:unit,decision:'approved'})).replayed,true);assert.equal((await j('state?unit='+unit)).appointments.filter(a=>a.id===g.id).length,1);assert.equal((await j('booking-requests?unit='+unit)).bookingRequests.find(x=>x.id===g.id).status,'approved');await j('booking-link-revoke',{id:g.id,unitId:unit});
 const m=(await j('preventive?unit='+unit)).meters.find(x=>x.vehicleId===vehicle);assert.ok(m);let id=crypto.randomUUID();const p={id,planId:id,unitId:unit,vehicleId:vehicle,category:'oil',dueDay:null,dueKm:m.odometer,intervalDays:null,intervalKm:1000,reminderEnabled:true,revision:0};await j('preventive-save',p);let plan=(await j('preventive?unit='+unit)).plans.find(x=>x.planId===id);assert.equal(plan.status,'due');assert.equal(plan.showReminder,true);await j('preventive-complete',{id:crypto.randomUUID(),planId:id,unitId:unit,revision:1,confirmed:true});plan=(await j('preventive?unit='+unit)).plans.find(x=>x.planId===id);assert.equal(plan.dueKm,m.odometer+1000);assert.equal(plan.showReminder,false);
 const orders=(await j('profit?unit='+unit)).orders,o=orders.find(x=>x.source.workshopRevision===15&&x.source.status==='delivered');assert.ok(o);const cost={id:crypto.randomUUID(),unitId:unit,intakeId:o.intakeId,revision:o.revision,workshopRevision:o.source.workshopRevision,partsCosts:[],laborExtraCents:2000,additionalCostCents:500};await j('profit-save',cost);assert.equal((await j('profit-save',cost)).replayed,true);const saved=(await j('profit?unit='+unit)).orders.find(x=>x.intakeId===o.intakeId).estimate;assert.equal(saved.approvedCents,5000);assert.equal(saved.totalCostCents,2500);assert.equal(saved.grossMarginCents,2500);assert.equal(saved.grossMarginPercent,50);
 const [,iso]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT (SELECT count(*) FROM anna_auto.pilot_booking_requests)+(SELECT count(*) FROM anna_auto.pilot_preventive_revisions)+(SELECT count(*) FROM anna_auto.pilot_profit_estimates) AS n`]);assert.equal(Number(iso[0].n),0);
});
test('inativação preserva histórico e RLS sem alteração de registros',async()=>{assert.equal((await api('backup?unit='+unit)).status,409);const u=(await j('units')).units.find(x=>x.id===unit);await j('activate',{unitId:unit,id:unit,active:false,version:u.version});assert.equal((await api('customer',{...c,id:crypto.randomUUID(),label:'Cliente fictício 002'})).status,409);const s=await j('state?unit='+unit);assert.equal(s.customers.length,2);assert.equal(s.intakes.length,6);const [,r]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_intakes`]);assert.equal(r[0].n,0);const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_intakes','DELETE') del,has_table_privilege(current_user,'anna_auto.pilot_intakes','UPDATE') upd")).rows[0];assert.deepEqual(priv,{del:false,upd:false});});
test('contato comercial fictício versionado, idempotente e restrito ao Master',async()=>{const p={unitId:unit,id:crypto.randomUUID(),revision:0,phone:'8600000000',confirmed:true};assert.equal((await api('showcase-contact-save',{...p,confirmed:false})).status,400);assert.equal((await j('showcase-contact-save',p)).contactRevision,1);assert.equal((await j('showcase-contact-save',p)).contactRevision,1);assert.equal((await api('showcase-contact-save',{...p,id:crypto.randomUUID()})).status,409);assert.equal((await j('units')).units.find(x=>x.id===unit).commercialPhone,p.phone);assert.equal((await j('showcase-contact-save',{...p,id:crypto.randomUUID(),revision:1,phone:''})).contactRevision,2);assert.equal((await j('units')).units.find(x=>x.id===unit).commercialPhone,'');});
test('cópia segregada, 26 grupos, duas chaves e abertura em base separada',async()=>{
 const response=await j('backup?unit='+unit),p=response.archive;
 assert.equal(p.mode,'read_only_archive');assert.equal(Object.keys(p.records).length,26);assert.equal(p.records.intakes.length,6);
 assert.equal(p.records.bookings.length,1);assert.equal(p.records.preventive.length,2);assert.equal(p.records.profit_estimates.length,1);assert.equal(p.records.forecasts.length,2);assert.equal(p.records.inspections.length,10);assert.equal(p.records.inspections.filter(x=>x.images.length).length,1);assert.ok(p.records.inspections.every(x=>!Object.hasOwn(x,'created_by')));assert.equal(p.records.supplements.length,3);assert.ok(p.records.supplements.every(x=>!Object.hasOwn(x,'token_hash')&&!Object.hasOwn(x,'decided_by')));assert.equal(p.records.institutional.length,5);assert.equal(p.records.billing.length,3);
 assert.ok(p.records.quote_links.length>0);assert.ok(p.records.quote_links.every(x=>!Object.hasOwn(x,'token_hash')));
 assert.ok(p.records.workshop.every(x=>!Object.hasOwn(x,'actor')&&!Object.hasOwn(x,'request')));
 const legacy=structuredClone(p);delete legacy.records.supplements;delete legacy.records.inspections;delete legacy.records.forecasts;delete legacy.records.bookings;delete legacy.records.preventive;delete legacy.records.profit_estimates;delete legacy.records.showcase_contacts;for(const x of legacy.records.intakes)delete x.inspection_required;for(const x of legacy.records.workshop)delete x.snapshot.supplements;const oldArchive=await sealArchive(legacy);assert.deepEqual(await openArchive(oldArchive.archive,oldArchive.keys[0]),legacy);
 const {archive,keys}=await sealArchive(p);assert.notEqual(keys[0],keys[1]);assert.deepEqual(await openArchive(archive,keys[0]),p);assert.deepEqual(await openArchive(archive,keys[1]),p);
 await assert.rejects(openArchive(archive,'A'.repeat(43)));const broken=structuredClone(archive);broken.cipher=(broken.cipher[0]==='A'?'B':'A')+broken.cipher.slice(1);await assert.rejects(openArchive(broken,keys[0]));
 const bad=structuredClone(p);bad.records.contract_services[0].total_cents++;await assert.rejects(sealArchive(bad));
 for(const k of keys){const recovered=await openArchive(archive,k),isolated=await PGlite.create();try{await isolated.exec('CREATE TABLE archive_groups(kind text PRIMARY KEY, records jsonb NOT NULL)');for(const [kind,records] of Object.entries(recovered.records))await isolated.query('INSERT INTO archive_groups VALUES($1,$2::jsonb)',[kind,JSON.stringify(records)]);const rows=(await isolated.query('SELECT kind,records FROM archive_groups')).rows;assert.deepEqual(Object.fromEntries(rows.map(x=>[x.kind,x.records])),p.records);assert.deepEqual(summarizeArchive(recovered),summarizeArchive(p));}finally{await isolated.close()}}
 const baseline=await j('state?unit='+unit);assert.equal(baseline.intakes.length,6);assert.equal(baseline.unit.active,false);
 principal='wrong-org';assert.equal((await api('backup?unit='+unit)).status,403);principal='master';
});
after(()=>db.close());


test('operação individual da recepção, administrador, mecânico e caixa: ciclo completo e bloqueios',async()=>{
 const old=env.MASTER_AUTH,roles=['owner','reception','mechanic','cashier'],users=Object.fromEntries(roles.map(r=>[r,{id:crypto.randomUUID(),email:r+'@example.invalid',role:r==='owner'?'institution_admin':'operator'}]));
 const u=crypto.randomUUID(),f=crypto.randomUUID(),friend=crypto.randomUUID(),grants={};let who='master',allowed=true;
 const login=()=>who==='master'?'Bearer x.y.z':'Bearer x.'+Buffer.from(JSON.stringify({sub:users[who].id,email:users[who].email})).toString('base64url')+'.z';
 const staff=(a,p)=>call('/v1/staff/'+a,p,{Authorization:login()});
 const ok=async(a,p)=>{const r=await staff(a,p),d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;};
 const make=(extra)=>({unitId:u,id:crypto.randomUUID(),...extra});
 try{
  env.PILOT_STAFF_ENABLED='true';env.PILOT_STAFF_OPERATIONS_ENABLED='true';
  env.MASTER_AUTH={fetch:async req=>{const url=new URL(req.url),p=url.pathname,person=users[who];
   if(p==='/v1/auth/verify')return Response.json({authenticated:true,user_id:person?.id??actor});
   if(p==='/v1/admin/authorize')return Response.json({authenticated:true,admin_authorized:who==='master'});
   if(p==='/v1/admin/institutions')return Response.json({items:[{id:org,status:'active',parent_institution_id:null}]});
   if(p==='/v1/admin/user-modules'){const user=Object.values(users).find(v=>v.email===url.searchParams.get('email'));return Response.json({institution_id:org,institution_status:'active',user:{...user,active:true},modules:[{code:'anna-auto',status:'available',effective:allowed,user_enabled:allowed,institution_enabled:true}]});}
   if(p==='/v1/institution/me')return Response.json({authorized:true,institutions:[{id:org,role:person?.role}],modules:allowed?[{code:'anna-auto'}]:[]});
   return new Response(null,{status:404});
  }};
  await j('unit',{id:u,name:'Oficina fictícia operação',profile:'mixed',boxes:2});await j('activate',{id:u,unitId:u,version:1,active:true});
  for(const r of roles){if(r==='mechanic'){for(const [id,n] of [[f,80],[friend,81]])await j('team-save',{id,professionalId:id,unitId:u,revision:0,label:'Profissional fictício '+n,role:'mechanic',hourlyCents:4000});}const id=crypto.randomUUID();grants[r]=id;await j('staff-grant',{id,grantId:id,unitId:u,revision:0,email:users[r].email,role:r,professionalId:r==='mechanic'?f:null});}
  who='reception';delete env.PILOT_STAFF_OPERATIONS_ENABLED;assert.equal((await ok('workspace')).staffWrites,false);assert.equal((await staff('customer',make({label:'Cliente fictício 999',kind:'person'}))).status,403);env.PILOT_STAFF_OPERATIONS_ENABLED='true';let ws=await ok('workspace');assert.equal(ws.staffWrites,true);assert.equal(ws.workshop,null);assert.equal(ws.team,null);assert.equal(ws.entries.length,0);
  const c=make({label:'Cliente fictício 888',kind:'person'}),v=make({customerId:c.id,fleetId:null,plate:'TESTE-0888',vehicleType:'car',brand:'Marca exemplo',model:'Modelo exemplo',modelYear:2024,odometer:1000});await ok('customer',c);await ok('vehicle',v);
  const ap=make({vehicleId:v.id,day:civilDate(),start:720,end:750,box:1,category:'evaluation'});await ok('appointment',ap);
  const i=make({vehicleId:v.id,appointmentId:ap.id,category:'evaluation',odometer:1001,checklist:{identificationChecked:true,conditionRecorded:true,accessoriesDeclared:true}});await ok('intake',i);assert.equal((await ok('intake',i)).replayed,true);
  await ok('inspection-save',make({intakeId:i.id,phase:'receipt',odometer:1001,document:documentFor('receipt'),images:[]}));
  const w=(action,revision,extra={})=>make({intakeId:i.id,action,revision,...extra});
  assert.equal((await staff('workshop',w('quote',0,{items:[{code:'service',qty:1,unitCents:7500}]}))).status,403);
  assert.equal((await staff('customer',{...c,unitId:unit})).status,403);
  who='owner';ws=await ok('workspace');assert.ok(ws.workshop);assert.ok(ws.team);
  await ok('workshop',w('quote',0,{items:[{code:'service',qty:1,unitCents:7500},{code:'other',qty:1,unitCents:500}]}));await ok('workshop',w('approve',1));await ok('workshop',w('open',2));await ok('workshop',w('start',3,{box:1}));
  const ass=(professionalId,itemIndex)=>{const id=crypto.randomUUID();return {id,assignmentId:id,unitId:u,intakeId:i.id,action:'assign',revision:0,workshopRevision:4,itemIndex,professionalId,professionalRevision:1}};
  const a=ass(f,0),b=ass(friend,1);await ok('labor',a);await ok('labor',b);
  who='mechanic';ws=await ok('workspace');assert.equal(ws.details,null);assert.equal(ws.workshop,null);assert.equal(ws.team,null);assert.equal(ws.entries.length,1);assert.equal(ws.entries[0].assignmentId,a.id);assert.equal(JSON.stringify(ws).includes('hourlyCents'),false);
  const labor=(aid,action,revision)=>make({assignmentId:aid,action,revision,workshopRevision:4});
  assert.equal((await staff('labor',labor(b.id,'start',1))).status,403);
  assert.equal((await staff('labor',a)).status,403);
  assert.equal((await staff('workshop',w('task',4,{index:0}))).status,403);
  const start=labor(a.id,'start',1);await ok('labor',start);assert.equal((await ok('labor',start)).replayed,true);await ok('labor',labor(a.id,'pause',2));await ok('labor',labor(a.id,'resume',3));await ok('labor',labor(a.id,'complete',4));
  who='owner';await ok('labor',labor(b.id,'start',1));await ok('labor',labor(b.id,'complete',2));await ok('workshop',w('task',4,{index:0}));await ok('workshop',w('task',5,{index:1}));await ok('workshop',w('review',6));
  who='reception';await ok('inspection-save',make({intakeId:i.id,phase:'delivery',odometer:1001,document:documentFor('delivery'),images:[]}));
  who='owner';await ok('workshop',w('deliver',7));
  who='cashier';ws=await ok('workspace');assert.equal(ws.staffWrites,false);assert.equal(ws.details,null);assert.equal(ws.team,null);assert.equal(ws.entries.length,1);
  const draft=await ok('financial-draft?intake='+i.id);assert.equal(draft.financialDraft.totalCents,8000);assert.equal(inspectDraft(draft.scopedOrderDraft,{organizationId:org,unitId:u}).totalCents,8000);assert.equal(draft.scopedOrderDraft.unitId,u);assert.equal(draft.canPost,false);assert.equal(draft.paymentStatus,'not_registered');assert.equal(draft.fiscalStatus,'not_issued');
  assert.equal((await staff('financial-draft?intake='+crypto.randomUUID())).status,403);
  assert.equal((await staff('intake',i)).status,403);
  allowed=false;assert.equal((await staff('workspace')).status,403);allowed=true;
  who='master';await j('staff-grant',{id:crypto.randomUUID(),grantId:grants.mechanic,unitId:u,revision:1});
  who='mechanic';assert.equal((await staff('labor',start)).status,403);
  who='master';await j('activate',{id:u,unitId:u,version:2,active:false});who='cashier';assert.equal((await staff('financial-draft?intake='+i.id)).status,403);
  who='master';for(const r of ['owner','reception','cashier'])await j('staff-grant',{id:crypto.randomUUID(),grantId:grants[r],unitId:u,revision:1});
 }finally{env.MASTER_AUTH=old;delete env.PILOT_STAFF_ENABLED;delete env.PILOT_STAFF_OPERATIONS_ENABLED;}
 function civilDate(){return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).format(clockValue);}
});

