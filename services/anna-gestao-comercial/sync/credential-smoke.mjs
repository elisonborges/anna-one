// One-shot smoke with two short-lived restricted lab credentials. No data writes.
import assert from 'node:assert/strict';
import {neon} from '@neondatabase/serverless';
import worker from './portal-worker.mjs';
const lab='lab-anna-one',org='2a17b944-5d32-426a-b73d-8ae2a870db86',sub='11111111-1111-4111-8111-111111111111',host='ep-twilight-lab-b69sexcn.c-2.sa-east-1.aws.neon.tech';
function connection(key,prefix){const value=process.env[key],u=new URL(value);assert.equal(u.hostname,host);assert.equal(u.pathname,'/commerce');assert.ok(u.username.startsWith(prefix));assert.equal(u.searchParams.get('sslmode'),'require');return neon(value)}
const control=connection('LAB_CONTROL_DATABASE_URL','anna_commerce_sync_lab_control_'),ingest=connection('LAB_INGEST_DATABASE_URL','anna_commerce_sync_lab_guarded_');
const auth='Bearer aaa.bbb.ccc',env={LAB_CONTROL_DATABASE_URL:process.env.LAB_CONTROL_DATABASE_URL,LAB_INGEST_DATABASE_URL:process.env.LAB_INGEST_DATABASE_URL,PILOT_ORGANIZATION_ID:org,LAB_ORGANIZATION:lab,PILOT_ENABLED:'false',MASTER_AUTH:{fetch:async req=>Response.json(new URL(req.url).pathname==='/v1/auth/verify'?{authenticated:true,user_id:sub}:new URL(req.url).pathname==='/v1/admin/authorize'?{authenticated:true,admin_authorized:true}:{items:[{id:org,status:'active',parent_institution_id:null}]})}};
const req=(path,options={})=>new Request('https://sync.invalid'+path,{headers:{Origin:'https://annaone.com.br',Authorization:auth,...options.headers},...options});
const r=await worker.fetch(req('/v1/pilot/context'),env);assert.equal(r.status,200);const c=await r.json();assert.equal(c.controlAvailable,true);assert.equal(c.transportConfigured,false);assert.equal(c.enabled,false);
assert.equal((await worker.fetch(req('/v1/pilot/dashboard?day=2026-12-31'),env)).status,200);
assert.equal((await worker.fetch(req('/v1/lab/summary',{method:'POST',body:'{}'}),env)).status,503);
await assert.rejects(control.query('SELECT * FROM anna_commerce_sync_lab.installations'),/permission denied/);
await assert.rejects(control.query("SELECT * FROM anna_commerce_sync_lab.daily_for_authorized_service('lab-other',current_date)"),/permission denied/);
await assert.rejects(ingest.query("SELECT * FROM anna_commerce_sync_lab.daily_for_master_pilot(current_date)"),/permission denied/);
await assert.rejects(ingest.query('SELECT * FROM anna_commerce_sync_lab.controls'),/permission denied/);
const key=await ingest.query("SELECT anna_commerce_sync_lab.key_for_enabled_pilot('lab-anna-one','lab-none',$1) AS k",[sub]);assert.equal(key[0].k,null);
console.log('Restricted Neon credentials: Master mock context and dashboard, disabled HTTP ingress, four denied SQL reads, paused key lookup. No data written.');
