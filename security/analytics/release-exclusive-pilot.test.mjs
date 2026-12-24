import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const sql=await readFile(new URL('./release-exclusive-pilot-20261224.sql',import.meta.url),'utf8');
const catalog=await readFile(new URL('../../service-desk/api/portal-catalog-release.sql',import.meta.url),'utf8');
const A='2a17b944-5d32-426a-b73d-8ae2a870db86',B='4836b5d6-80bd-4603-8b6f-a213af4c67fb',C='64c5fd32-048a-44c5-8618-666db9a599c8',M='3231bf59-5048-4854-8852-c7b325d69f1d',OTHER='00000000-0000-4000-8000-000000000031',U='00000000-0000-4000-8000-000000000041';
async function fixture(){
 const db=new PGlite();
 await db.exec(`CREATE SCHEMA business; CREATE SCHEMA anna_audit;
 CREATE TABLE public.modules(id uuid PRIMARY KEY,code text UNIQUE,name text,status text);
 CREATE TABLE public.institutions(id uuid PRIMARY KEY,name text,slug text,status text,parent_institution_id uuid,organization_kind text);
 CREATE TABLE public.institution_modules(institution_id uuid REFERENCES institutions,module_id uuid REFERENCES modules,enabled boolean,PRIMARY KEY(institution_id,module_id));
 CREATE TABLE business.master_commercial_active(institution_id uuid,module_id uuid);
 CREATE VIEW business.master_effective_institution_modules AS SELECT institution_id,module_id,bool_or(manual_enabled) AS manual_enabled,bool_or(commercial_enabled) AS commercial_enabled,bool_or(manual_enabled OR commercial_enabled) AS enabled FROM (SELECT institution_id,module_id,enabled AS manual_enabled,false AS commercial_enabled FROM institution_modules UNION ALL SELECT institution_id,module_id,false,true FROM business.master_commercial_active) s GROUP BY institution_id,module_id;
 CREATE TABLE public.user_module_permissions(institution_id uuid,user_id uuid,module_id uuid,enabled boolean,PRIMARY KEY(institution_id,user_id,module_id));
 CREATE TABLE anna_audit.audit_logs(id bigint generated always as identity PRIMARY KEY,actor_user_id uuid,institution_id uuid,action text,entity_type text,entity_id text,details jsonb,request_id text);
 INSERT INTO public.modules VALUES ('${M}','anna-analytics','AnnA Analytics','planned'),('${OTHER}','other','Other','available');
 INSERT INTO public.institutions VALUES ('${A}','AnnA One','anna-one','active',NULL,'independent'),('${B}','Other','other','active',NULL,'matrix'),('${C}','Branch','branch','active','${B}','branch');
 INSERT INTO public.institution_modules VALUES ('${B}','${OTHER}',true);
 INSERT INTO public.user_module_permissions VALUES ('${B}','${U}','${OTHER}',true);
 INSERT INTO anna_audit.audit_logs(action,entity_type,entity_id,details,request_id) VALUES ('existing','module','existing','{}','original');`);
 await db.exec(catalog);return db;
}
async function rows(db,q){return (await db.query(q)).rows}
async function assertUnchanged(db){assert.equal((await rows(db,`SELECT status FROM modules WHERE id='${M}'`))[0].status,'planned');assert.deepEqual(await rows(db,`SELECT request_id FROM anna_audit.audit_logs ORDER BY id`),[{request_id:'original'}]);assert.equal((await rows(db,`SELECT count(*)::int AS n FROM user_module_permissions WHERE module_id='${OTHER}'`))[0].n,1)}
test('atomic release allows only AnnA One, no individual grant and preserves other data',async()=>{const db=await fixture();try{
 await db.exec(sql);
 assert.deepEqual(await rows(db,`SELECT status FROM modules WHERE id='${M}'`),[{status:'available'}]);
 assert.deepEqual(await rows(db,`SELECT institution_id,enabled FROM institution_modules WHERE module_id='${M}'`),[{institution_id:A,enabled:true}]);
 assert.deepEqual(await rows(db,`SELECT i.id,c.can_grant FROM institutions i CROSS JOIN LATERAL organization_permission_catalog(i.id) c WHERE c.code='anna-analytics' ORDER BY i.id`),[{id:A,can_grant:true},{id:B,can_grant:false},{id:C,can_grant:false}]);
 assert.deepEqual(await rows(db,`SELECT institution_id,user_id,module_id,enabled FROM user_module_permissions`),[{institution_id:B,user_id:U,module_id:OTHER,enabled:true}]);
 assert.equal((await rows(db,`SELECT count(*)::int AS n FROM institution_modules WHERE module_id='${OTHER}' AND enabled`))[0].n,1);
 const audit=await rows(db,`SELECT actor_user_id,institution_id,action,request_id FROM anna_audit.audit_logs ORDER BY id`);
 assert.equal(audit.length,3);assert.equal(audit[0].request_id,'original');assert.equal(audit[1].actor_user_id,null);assert.equal(audit[2].institution_id,A);assert.equal(audit[2].actor_user_id,null);
 await assert.rejects(db.exec(sql),/expected planned/);
 assert.equal((await rows(db,'SELECT count(*)::int AS n FROM anna_audit.audit_logs'))[0].n,3);
 }finally{await db.close()}});
for(const [name,setup] of [
 ['existing other release',`INSERT INTO institution_modules VALUES ('${B}','${M}',true)`],
 ['existing commercial grant',`INSERT INTO business.master_commercial_active VALUES ('${B}','${M}')`],
 ['existing individual permission',`INSERT INTO user_module_permissions VALUES ('${A}','${U}','${M}',false)`],
 ['inactive AnnA One',`UPDATE institutions SET status='inactive' WHERE id='${A}'`],
 ['wrong institution slug',`UPDATE institutions SET slug='not-anna-one' WHERE id='${A}'`],
 ['audit failure',`ALTER TABLE anna_audit.audit_logs ADD CONSTRAINT deny_event CHECK(request_id='original')`],
])test('rollback on '+name,async()=>{const db=await fixture();try{await db.exec(setup);await assert.rejects(db.exec(sql));await assertUnchanged(db);if(!name.includes('release'))assert.deepEqual(await rows(db,`SELECT institution_id FROM institution_modules WHERE module_id='${M}'`),[])}finally{await db.close()}});
