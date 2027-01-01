import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {makeWorker} from '../src/worker.mjs';import {listProfit,mutateProfit} from '../src/profit.mjs';
test('estimativas persistentes: revisão, repetição, isolamento e invalidação',async()=>{
 const db=await PGlite.create();
 try{
 const dir=new URL('../db/migrations/',import.meta.url);
 const files=(await fs.readdir(dir)).filter(x=>/^\d+.*\.sql$/.test(x)).sort();for(const f of files)await db.exec(await fs.readFile(new URL(f,dir),'utf8'));
 await db.exec("CREATE ROLE runtime NOLOGIN NOBYPASSRLS; GRANT USAGE ON SCHEMA anna_auto TO runtime; GRANT SELECT,INSERT ON ALL TABLES IN SCHEMA anna_auto TO runtime; GRANT UPDATE(active,version) ON anna_auto.units TO runtime; GRANT UPDATE(status,version) ON anna_auto.pilot_appointments TO runtime; SET ROLE runtime");
 const sql=(strings,...values)=>{const text=strings.reduce((s,x,i)=>s+(i?'$'+i:'')+x,'');return {text,values,then:(ok,no)=>db.query(text,values).then(r=>ok(r.rows),no)}};sql.transaction=queries=>db.transaction(async tx=>{const result=[];for(const q of queries)result.push((await tx.query(q.text,q.values)).rows);return result});
 const org=crypto.randomUUID(),actor=crypto.randomUUID(),other=crypto.randomUUID(),unit=crypto.randomUUID(),customer=crypto.randomUUID(),vehicle=crypto.randomUUID(),intake=crypto.randomUUID(),s={organizationId:org,subject:actor};
 const env={DATABASE_URL:'fixture',PILOT_ORGANIZATION_ID:org,MASTER_AUTH:{fetch:async req=>Response.json(new URL(req.url).pathname==='/v1/auth/verify'?{authenticated:true,user_id:actor}:new URL(req.url).pathname==='/v1/admin/authorize'?{authenticated:true,admin_authorized:true}:{items:[{id:org,status:'active',parent_institution_id:null}]})}};
 const worker=makeWorker({createSql:()=>sql,clock:()=>new Date('2027-01-05T15:00:00Z')});
 const post=async(path,p)=>{const r=await worker.fetch(new Request('https://auto.example.invalid/v1/admin/'+path,{method:'POST',headers:{Origin:'https://annaone.com.br',Authorization:'Bearer x.y.z','Content-Type':'application/json'},body:JSON.stringify(p)}),env);const body=await r.json();assert.equal(r.status,200,JSON.stringify(body));return body;};
 await post('unit',{id:unit,name:'Oficina fictícia lucro',profile:'mixed',boxes:2});await post('activate',{unitId:unit,id:unit,active:true,version:1});
 await post('customer',{unitId:unit,id:customer,label:'Cliente fictício 001',kind:'person'});
 await post('vehicle',{unitId:unit,id:vehicle,customerId:customer,fleetId:null,vehicleType:'car',brand:'Marca fictícia',model:'Modelo fictício',modelYear:2020,plate:'TESTE-9191',odometer:1000});
 await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${org},true)`,sql`INSERT INTO anna_auto.pilot_intakes(organization_id,unit_id,id,vehicle_id,code,odometer,category,checklist,created_by) VALUES(${org}::uuid,${unit}::uuid,${intake}::uuid,${vehicle}::uuid,'AU-00000001',1000,'evaluation','{"identificationChecked":true,"conditionRecorded":true,"accessoriesDeclared":false}'::jsonb,${actor}::uuid)`]);
 const event=(action,revision,extra={})=>post('workshop',{unitId:unit,id:crypto.randomUUID(),intakeId:intake,action,revision,...extra});
 await event('quote',0,{items:[{code:'part',qty:2,unitCents:4000}]});await event('approve',1);await event('open',2);
 const p={id:crypto.randomUUID(),unitId:unit,intakeId:intake,revision:0,workshopRevision:3,partsCosts:[{index:0,costCents:3000}],laborExtraCents:0,additionalCostCents:500};
 assert.equal((await mutateProfit(sql,s,p)).replayed,false);assert.equal((await mutateProfit(sql,s,p)).replayed,true);
 await assert.rejects(()=>mutateProfit(sql,s,{...p,additionalCostCents:1}),/utilizado/);
 assert.equal((await listProfit(sql,s,unit)).orders[0].estimate.grossMarginCents,4500);
 await assert.rejects(()=>listProfit(sql,{...s,organizationId:other},unit),/indisponível/);
 await event('start',3,{box:1});assert.equal((await listProfit(sql,s,unit)).orders[0].stale,true);
 await assert.rejects(()=>mutateProfit(sql,s,{...p,id:crypto.randomUUID(),revision:1}),/alterada/);
 await event('cancel_os',4,{reason:'customer_request',commerceChecked:true});assert.equal((await listProfit(sql,s,unit)).orders.length,0);
 assert.equal((await listProfit(sql,s,unit)).history.length,1);
 assert.deepEqual((await db.query("SELECT has_table_privilege(current_user,'anna_auto.pilot_profit_estimates','DELETE') d,has_table_privilege(current_user,'anna_auto.pilot_profit_estimates','UPDATE') u")).rows[0],{d:false,u:false});
 }finally{await db.close();}
});
