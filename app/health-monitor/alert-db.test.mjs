import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
const db=new PGlite();
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
create table public.health_monitor_checks(id bigint generated always as identity primary key,service_code text not null,checked_at timestamptz not null,healthy boolean not null,latency_ms int,details text,unique(checked_at,service_code));
grant select on public.health_monitor_checks to service_role;
insert into health_monitor_checks(service_code,checked_at,healthy,latency_ms) values
('anna_one',now()-interval '1 min',false,10),('anna_one',now()-interval '61 min',false,10),
('anna_flow_public',now()-interval '1 min',false,10),('anna_flow_public',now()-interval '61 min',true,10),('anna_flow_public',now()-interval '121 min',false,10),
('nexus_portal',now()-interval '1 min',false,10),('nexus_portal',now()-interval '181 min 10 sec',false,10),
('agenda_portal',now()-interval '181 min',false,10),
('classroom_portal',now()-interval '1 min',true,6000),('classroom_portal',now()-interval '61 min',true,7000),
('display_portal',now()-interval '1 min',true,6000),('display_portal',now()-interval '61 min',true,10),
('reception_portal',now()-interval '1 min',true,10),('reception_portal',now()-interval '61 min',false,10),
('inventory_portal',now()+interval '1 day',true,10);`);
await db.exec(await readFile(new URL('./edge/migrations/20261223204000_health_alert_policies.sql',import.meta.url),'utf8'));
const actor='11111111-1111-4111-8111-111111111111';const read=async()=>Object.fromEntries((await db.query('select * from health_monitor_alert_state_v1()')).rows.map(x=>[x.service_code,x]));
test('28 policies, recurrence, gaps, stale, recovered, latency, absent and future samples',async()=>{const r=await read();assert.equal(Object.keys(r).length,28);for(const [code,state] of Object.entries({anna_one:'confirmed_failure',anna_flow_public:'single_failure',nexus_portal:'single_failure',agenda_portal:'stale',classroom_portal:'latency_warning',display_portal:'single_latency',reception_portal:'healthy',inventory_portal:'no_sample',connect_portal:'no_sample'}))assert.equal(r[code].state,state,code);assert.equal(r.anna_one.consecutive,2);assert.equal(r.nexus_portal.consecutive,1)});
const update=async(code,rev,enabled,required=2,stale=180,latency=5000)=>(await db.query('select health_monitor_alert_policy_update_v1($1,$2,$3,$4,$5,$6,$7) result',[code,rev,enabled,required,stale,latency,actor])).rows[0].result;
test('only service role; policy change is audited once, optimistic conflict, no-op, invalid input',async()=>{for(const role of ['anon','authenticated']){await db.exec('set role '+role);try{await assert.rejects(read());await assert.rejects(update('anna_one',1,false));await assert.rejects(db.query('select * from health_monitor_alert_policy_audit'))}finally{await db.exec('reset role')}}await db.exec('set role service_role');try{assert.equal((await update('anna_one',1,false)).status,'updated');assert.equal((await read()).anna_one.state,'disabled');assert.equal((await update('anna_one',1,true)).status,'conflict');assert.equal((await update('anna_one',2,false)).status,'unchanged');assert.equal((await update('anna_one',2,true,1)).status,'invalid');assert.equal((await update('not_known',1,true)).status,'not_found');const audits=(await db.query('select * from health_monitor_alert_policy_audit')).rows;assert.equal(audits.length,1);assert.equal(audits[0].actor_id,actor);assert.equal(audits[0].prior.enabled,true);assert.equal(audits[0].current.enabled,false);await assert.rejects(db.exec('delete from health_monitor_alert_policy_audit'));await assert.rejects(db.exec('update health_monitor_alert_policy_audit set revision=99'));assert.equal((await update('anna_one',2,true,3)).status,'updated');assert.equal((await read()).anna_one.state,'single_failure')}finally{await db.exec('reset role')}});
test('existing telemetry untouched by settings',async()=>{assert.equal((await db.query('select count(*)::int n from health_monitor_checks')).rows[0].n,15)});
test.after(()=>db.close());
