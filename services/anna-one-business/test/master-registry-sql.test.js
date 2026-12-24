// Runs with npm test; uses an isolated disposable PostgreSQL runtime.
// Uses real Business foundation migrations and no production records.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const path=n=>new URL('../../../app/business/db/'+n,import.meta.url);
const db=new PGlite();await db.waitReady;
const ids=Object.fromEntries(['owner','viewer','nonmaster','foreign','tenant','otherTenant','matrix','branch','outside','inactive','group','otherGroup','party','request'].map((k,i)=>[k,'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]));
const q=s=>db.query(s);
const count=async(s)=>Number((await q(s)).rows[0].n);
let checks=0;const check=(condition,message)=>{assert.ok(condition,message);checks++;};
const denial=async(s)=>{await assert.rejects(q(s),e=>['42501','22023'].includes(e.code));checks++;};
try{
 await db.exec(`CREATE ROLE anna_business_runtime LOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER;
 CREATE ROLE unrelated LOGIN;
 CREATE TABLE public.app_users(id uuid PRIMARY KEY);
 CREATE TABLE public.platform_admins(user_id uuid PRIMARY KEY REFERENCES public.app_users);
 CREATE TABLE public.institution_groups(id uuid PRIMARY KEY,name text);
 CREATE TABLE public.institutions(id uuid PRIMARY KEY,name text,status text,client_code text,organization_kind text,parent_institution_id uuid,group_id uuid);`);
 for(const f of ['001-foundation.sql','002-registry-write.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(readFileSync(new URL('../provisioning.example.sql',import.meta.url),'utf8'));
 for(const f of ['003-company-classifications.sql','004-institution-links.sql'])await db.exec(readFileSync(path(f),'utf8'));
 await db.exec(`INSERT INTO public.app_users VALUES ('${ids.owner}'),('${ids.viewer}'),('${ids.nonmaster}'),('${ids.foreign}');
 INSERT INTO public.platform_admins VALUES ('${ids.owner}'),('${ids.viewer}'),('${ids.foreign}');
 INSERT INTO public.institution_groups VALUES ('${ids.group}','Grupo fictício'),('${ids.otherGroup}','Outro grupo fictício');
 INSERT INTO public.institutions VALUES
 ('${ids.matrix}','Matriz fictícia','active','CLI001','matrix',NULL,'${ids.group}'),
 ('${ids.branch}','Filial fictícia','active','CLI002','branch','${ids.matrix}','${ids.group}'),
 ('${ids.outside}','Unidade fora de escopo','active','CLI003','independent',NULL,'${ids.otherGroup}'),
 ('${ids.inactive}','Unidade suspensa','suspended','CLI004','independent',NULL,NULL);
 INSERT INTO business.tenants(id,code,name,kind) VALUES ('${ids.tenant}','INT_TST','Interno fictício','internal'),('${ids.otherTenant}','EXT_TST','Externo fictício','customer');
 INSERT INTO business.tenant_memberships(tenant_id,user_id,role) VALUES
 ('${ids.tenant}','${ids.owner}','owner'),('${ids.tenant}','${ids.viewer}','registry_viewer'),
 ('${ids.tenant}','${ids.nonmaster}','owner'),('${ids.otherTenant}','${ids.foreign}','owner');
 INSERT INTO core.parties(id,tenant_id,kind,legal_name,cnpj_root,created_by) VALUES ('${ids.party}','${ids.tenant}','PJ','Pessoa jurídica fictícia','12ABC345','${ids.owner}');`);
 await db.exec(readFileSync(path('083-master-registry-projection.sql'),'utf8'));
 await db.exec('SET SESSION AUTHORIZATION anna_business_runtime');
 const set=async(actor,tenant=ids.tenant)=>db.exec(`SELECT set_config('anna.actor_id','${actor}',false),set_config('anna.tenant_id','${tenant}',false)`);
 const projection=async(scope)=>(await q(`SELECT business.master_registry_projection(ARRAY[${scope.map(id=>"'"+id+"'").join(',')}]::uuid[]) AS p`)).rows[0].p;
 await set(ids.owner);const p=await projection([ids.matrix,ids.branch]);check(p.scope_complete&&p.institutions.length===2,'scope');check(p.groups.length===1&&p.groups[0].id===ids.group,'only linked group');check(p.institutions.find(x=>x.id===ids.branch).parent_institution_id===ids.matrix,'central parent');check(p.institutions.find(x=>x.id===ids.matrix).organization_kind==='matrix','classification');check(!JSON.stringify(p).includes(ids.outside),'no outside rows');
 const onlyBranch=await projection([ids.branch]);check(onlyBranch.institutions[0].parent_institution_id===null,'outside parent masked');check((await projection([])).institutions.length===0,'empty scope');
 await denial(`SELECT business.master_registry_projection(ARRAY['${ids.matrix}','${ids.matrix}']::uuid[])`);
 await denial('SELECT * FROM public.institutions');await denial('SELECT * FROM public.institution_groups');
 check((await q(`SELECT business.institution_link_allowed('${ids.matrix}') AS ok`)).rows[0].ok,'active link');
 check(!(await q(`SELECT business.institution_link_allowed('${ids.inactive}') AS ok`)).rows[0].ok,'inactive link');
 await denial(`SELECT * FROM business.link_institution('${ids.inactive}','${ids.party}',NULL,'${ids.request}')`);
 check((await q(`SELECT * FROM business.link_institution('${ids.matrix}','${ids.party}',NULL,'${ids.request}')`)).rows.length===1,'active link inserted');
 check((await q(`SELECT * FROM business.link_institution('${ids.matrix}','${ids.party}',NULL,'${ids.request}')`)).rows.length===0,'duplicate no insertion');
 await set(ids.viewer);check((await projection([ids.matrix])).scope_complete,'viewer reads');check(!(await q(`SELECT business.institution_link_allowed('${ids.branch}') AS ok`)).rows[0].ok,'viewer cannot link');
 await set(ids.nonmaster);await denial(`SELECT business.master_registry_projection(ARRAY['${ids.matrix}']::uuid[])`);
 await set(ids.foreign,ids.otherTenant);await denial(`SELECT business.master_registry_projection(ARRAY['${ids.matrix}']::uuid[])`);
 await db.exec('SET SESSION AUTHORIZATION postgres');await set(ids.owner);
 check(await count('SELECT count(*) AS n FROM core.institution_links')===1,'single synthetic link');
 check(await count('SELECT count(*) AS n FROM business.audit_events')===1,'single synthetic audit entry');
 check(await count('SELECT count(*) AS n FROM public.institutions')===4,'central data preserved');
 await db.exec('SET SESSION AUTHORIZATION unrelated');await denial(`SELECT business.master_registry_projection(ARRAY['${ids.matrix}']::uuid[])`);
 console.log('SQL migration 083: '+checks+' isolated assertions passed.');
}finally{await db.close();}
