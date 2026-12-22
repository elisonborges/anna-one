// Optional real PostgreSQL-engine integration (PGlite, installed in a temporary directory).
// PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node tests/schedule-db.mjs
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {handleSchedule} from '../schedule.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const pg=new PGlite();
const o='10000000-0000-4000-8000-000000000001',o2='10000000-0000-4000-8000-000000000002',p='20000000-0000-4000-8000-000000000001',p2='20000000-0000-4000-8000-000000000002';
const a='30000000-0000-4000-8000-000000000001',b='30000000-0000-4000-8000-000000000002',foreign='30000000-0000-4000-8000-000000000003';
await pg.exec(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
await pg.exec("ALTER TABLE teamhub.projects ADD COLUMN card_type text NOT NULL DEFAULT 'project', ADD COLUMN completion_status text NOT NULL DEFAULT 'active', ADD COLUMN manager_subject text, ADD COLUMN paused_at timestamptz; ALTER TABLE teamhub.tasks ADD COLUMN archived_at timestamptz, ADD COLUMN deleted_at timestamptz");
const migration=await readFile(new URL('../migrations/0040-project-schedules.sql',import.meta.url),'utf8');
await pg.exec(migration);await pg.exec(migration);
await pg.query("INSERT INTO teamhub.organizations(id,name,slug) VALUES ($1,'A','a'),($2,'B','b')",[o,o2]);
await pg.query("INSERT INTO teamhub.projects(id,organization_id,name,manager_subject) VALUES ($1,$2,'A1','manager'),($3,$4,'B1','other')",[p,o,p2,o2]);
await pg.query("INSERT INTO teamhub.tasks(id,organization_id,project_id,title,created_by_subject) VALUES ($1,$2,$3,'Task A','manager'),($4,$2,$3,'Task B','manager'),($5,$6,$7,'Foreign','other')",[a,o,p,b,foreign,o2,p2]);
const sql=async(parts,...args)=>(await pg.query(parts.reduce((s,v,i)=>s+v+(i<args.length?'$'+(i+1):''),''),args)).rows;
const base={p:'/api/projects/'+p+'/schedule',org:o,subject:'manager',role:'manager',sql,validId:()=>true,canManageProject:async()=>true,reply:(_,status,data)=>({status,data})};
async function call(method,body={},overrides={}){
 let result;await handleSchedule({...base,req:{method},json:async()=>body,...overrides,reply:(_,status,data)=>{result={status,data}}});return result;
}
const plan=[{task_id:a,start:'2027-01-01',end:'2027-01-02',milestone:false,predecessors:[]},{task_id:b,start:'2027-01-03',end:'2027-01-03',milestone:true,predecessors:[a]}];
assert.equal((await call('GET')).data.revision,0);
assert.equal((await call('PUT',{revision:0,plan})).data.revision,1);
assert.equal((await call('GET')).data.duration_days,2);
await assert.rejects(call('PUT',{revision:0,plan}),e=>e.status===409);
await assert.rejects(call('PUT',{revision:1,plan:[{...plan[0],task_id:foreign}]}),e=>e.status===400);
await assert.rejects(call('PUT',{revision:1,plan},{role:'member',canManageProject:async()=>false}),e=>e.status===403);
assert.equal((await call('GET',{}, {role:'member',canManageProject:async()=>false})).data.editable,false);
assert.equal((await call('PUT',{revision:1,plan})).data.revision,2);
await pg.query('UPDATE teamhub.projects SET paused_at=now() WHERE id=$1',[p]);
await assert.rejects(call('PUT',{revision:2,plan}),e=>e.status===409);
await pg.query('UPDATE teamhub.tasks SET archived_at=now() WHERE id=$1',[a]);
const after=(await call('GET')).data;assert.equal(after.plan.length,1);assert.deepEqual(after.plan[0].predecessors,[]);
const audit=await pg.query("SELECT count(*)::int AS n FROM teamhub.activities WHERE action='project.schedule.updated'");assert.equal(audit.rows[0].n,2);
assert.equal((await pg.query('SELECT count(*)::int AS n FROM teamhub.tasks')).rows[0].n,3);
await assert.rejects(pg.query("INSERT INTO teamhub.project_schedules(organization_id,project_id,revision,plan,updated_by_subject) VALUES ($1,$2,1,'[]','bad')",[o2,p]));
await pg.close();console.log('SQL migration idempotent; insert, update, optimistic conflict, role, pause, foreign task/FK, archive and atomic audit verified.');
