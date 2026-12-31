import {test,after} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {makeWorker} from '../src/worker.mjs';import {inspectDraft} from '../../anna-gestao-comercial/web/commercial-draft.mjs';
const db=await PGlite.create();await db.exec(await fs.readFile(new URL('../db/migrations/001_foundation.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/002_workshop.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/003_quote_links.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/004_parts.sql',import.meta.url),'utf8'));await db.exec(await fs.readFile(new URL('../db/migrations/005_aftercare.sql',import.meta.url),'utf8'));await db.exec("CREATE ROLE runtime NOLOGIN NOBYPASSRLS; GRANT USAGE ON SCHEMA anna_auto TO runtime; GRANT SELECT,INSERT ON ALL TABLES IN SCHEMA anna_auto TO runtime; GRANT UPDATE(active,version) ON anna_auto.units TO runtime; GRANT UPDATE(status,version) ON anna_auto.pilot_appointments TO runtime; GRANT UPDATE(revoked_at,consumed_at,decision,decision_event_id) ON anna_auto.pilot_quote_links TO runtime; SET ROLE runtime");
const sql=(strings,...values)=>{const text=strings.reduce((s,x,i)=>s+(i?'$'+i:'')+x,'');return {text,values,then:(ok,no)=>db.query(text,values).then(r=>ok(r.rows),no)}};sql.transaction=queries=>db.transaction(async tx=>{const rows=[];for(const q of queries)rows.push((await tx.query(q.text,q.values)).rows);return rows});
const org='10000000-0000-4000-8000-000000000001',actor='10000000-0000-4000-8000-000000000002',other='10000000-0000-4000-8000-000000000003',unit=crypto.randomUUID(),customer=crypto.randomUUID(),fleet=crypto.randomUUID(),vehicle=crypto.randomUUID(),appointment=crypto.randomUUID();let principal='master',touches=0,rateOk=true;
const env={DATABASE_URL:'fixture',QUOTE_LIMIT:{limit:async()=>({success:rateOk})},PILOT_ORGANIZATION_ID:org,MASTER_AUTH:{fetch:async req=>{const path=new URL(req.url).pathname;return Response.json(path==='/v1/auth/verify'?{authenticated:principal!=='invalid',user_id:actor}:path==='/v1/admin/authorize'?{authenticated:true,admin_authorized:['master','wrong-org'].includes(principal)}:{items:[{id:principal==='wrong-org'?other:org,status:'active',parent_institution_id:null}]})}}};
const worker=makeWorker({createSql:()=>{touches++;return sql},clock:()=>new Date('2027-01-05T15:00:00Z')});
const call=(path,p,headers={})=>worker.fetch(new Request('https://auto.example.invalid'+path,{method:p?'POST':'GET',headers:{Origin:'https://annaone.com.br',Authorization:'Bearer x.y.z',...(p?{'Content-Type':'application/json'}:{}),...headers},body:p?JSON.stringify(p):undefined}),env);
const api=(path,p)=>call('/v1/admin/'+path,p);const j=async(path,p)=>{const r=await api(path,p);const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;};
const u={id:unit,name:'Oficina fictícia piloto',profile:'mixed',boxes:2},c={unitId:unit,id:customer,label:'Cliente fictício 001',kind:'company'},f={unitId:unit,id:fleet,customerId:customer,label:'Frota fictícia 001',costCenter:'CC-001'},v={unitId:unit,id:vehicle,customerId:customer,fleetId:fleet,plate:'TESTE-0001',vehicleType:'car',brand:'Marca exemplo',model:'Modelo exemplo',modelYear:2024,odometer:1000},a={unitId:unit,id:appointment,vehicleId:vehicle,day:'2027-01-05',start:720,end:750,box:1,category:'evaluation'};
test('Portal Master, origem e tenant antes de tocar banco; dados públicos bloqueados',async()=>{for(const [r,status] of [['invalid',401],['teacher',403],['wrong-org',403]]){principal=r;const n=touches;assert.equal((await api('units')).status,status);assert.equal(touches,n)}principal='master';assert.equal((await call('/v1/admin/units',null,{Authorization:''})).status,401);assert.equal((await call('/v1/admin/units',null,{Origin:'https://evil.invalid'})).status,403);assert.equal((await call('/v1/public/vehicles')).status,404);assert.equal((await call('/health/db')).status,200);});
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
 const waiting=await handoff();assert.equal(waiting.orderDraft,null);assert.equal(waiting.financialDraft,null);assert.equal(waiting.materialDraft.stockReserved,false);assert.equal(waiting.materialDraft.stockConsumed,false);assert.equal(waiting.materialDraft.items[0].productId,ref.packet.products[0].productId);assert.equal(waiting.materialDraft.items[0].qtyMillis,1000);
 await j('workshop',make('start',3,{box:2}));await j('workshop',make('task',4,{index:0}));await j('workshop',make('task',5,{index:1}));await j('workshop',make('review',6));const done=await handoff();const preview=inspectDraft(done.orderDraft);assert.equal(preview.totalCents,7500);assert.equal(preview.canPost,false);assert.equal(done.materialDraft.stockConsumed,false);assert.equal(done.financialDraft.schema,"anna.auto.financial-draft.v1");assert.equal(done.financialDraft.totalCents,7500);assert.equal(done.financialDraft.idempotencyKey+":materials",done.materialDraft.idempotencyKey);assert.equal(done.financialDraft.orderCode,done.materialDraft.orderCode);assert.equal(done.financialDraft.items.find(x=>x.code==="catalog_part").productId,done.materialDraft.items[0].productId);assert.equal(done.financialDraft.items.find(x=>x.code==="catalog_part").referenceId,done.materialDraft.items[0].referenceId);assert.equal(done.financialDraft.paymentStatus,"not_registered");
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

test('inativação preserva histórico e RLS sem alteração de registros',async()=>{const u=(await j('units')).units.find(x=>x.id===unit);await j('activate',{unitId:unit,id:unit,active:false,version:u.version});assert.equal((await api('customer',{...c,id:crypto.randomUUID(),label:'Cliente fictício 002'})).status,409);const s=await j('state?unit='+unit);assert.equal(s.customers.length,1);assert.equal(s.intakes.length,4);const [,r]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${other},true)`,sql`SELECT count(*)::int n FROM anna_auto.pilot_intakes`]);assert.equal(r[0].n,0);const priv=(await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_intakes','DELETE') del,has_table_privilege(current_user,'anna_auto.pilot_intakes','UPDATE') upd")).rows[0];assert.deepEqual(priv,{del:false,upd:false});});
after(()=>db.close());

