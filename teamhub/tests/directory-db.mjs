// Optional SQL-only fixture: run using PGLITE_MODULE=... node tests/directory-db.mjs
// No production database or actual user data.
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');const db=new PGlite();
const src=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
const org='00000000-0000-4000-8000-000000000001',project='10000000-0000-4000-8000-000000000001',
 active='20000000-0000-4000-8000-000000000001',inactive='20000000-0000-4000-8000-000000000002',newUser='20000000-0000-4000-8000-000000000003',newUser2='20000000-0000-4000-8000-000000000004',
 issuer='20000000-0000-4000-8000-000000000005',invite='30000000-0000-4000-8000-000000000001',inv2='30000000-0000-4000-8000-000000000002',inv3='30000000-0000-4000-8000-000000000003';
await db.exec(`CREATE SCHEMA teamhub;
CREATE TABLE teamhub.memberships(organization_id uuid,auth_subject text,role text,active boolean,PRIMARY KEY(organization_id,auth_subject));
CREATE TABLE teamhub.member_profiles(auth_subject text PRIMARY KEY,email text,display_name text,updated_at timestamptz);
CREATE TABLE teamhub.activities(id uuid DEFAULT gen_random_uuid(),organization_id uuid,actor_subject text,action text);
CREATE TABLE teamhub.invitations(id uuid PRIMARY KEY,organization_id uuid,role text,project_id uuid,production_role text,individual_target numeric,invited_by_subject text,inviter_institution_id uuid,inviter_institution_name text,status text,expires_at timestamptz,accepted_by_subject text,accepted_at timestamptz);
CREATE TABLE teamhub.project_members(organization_id uuid,project_id uuid,auth_subject text,added_by_subject text,PRIMARY KEY(organization_id,project_id,auth_subject));
CREATE TABLE teamhub.production_settings(organization_id uuid,project_id uuid);
CREATE TABLE teamhub.production_assignments(organization_id uuid,project_id uuid,auth_subject text,production_role text,individual_target numeric,PRIMARY KEY(organization_id,project_id,auth_subject));
CREATE TABLE teamhub.employee_institution_links(organization_id uuid,auth_subject text,institution_id uuid,institution_name text,invited_by_subject text,invitation_id uuid,active boolean DEFAULT true,PRIMARY KEY(organization_id,auth_subject,institution_id));
INSERT INTO teamhub.memberships VALUES('${org}','${active}','manager',true),('${org}','${inactive}','member',false);
INSERT INTO teamhub.invitations(id,organization_id,role,project_id,invited_by_subject,status,expires_at) VALUES
('${invite}','${org}','member','${project}','${issuer}','pending',now()+interval '1 day'),
('${inv2}','${org}','member','${project}','${issuer}','pending',now()+interval '1 day'),
('${inv3}','${org}','member','${project}','${issuer}','pending',now()+interval '1 day');`);
const payload=[{auth_subject:active,email:'a@x.test',display_name:'A',role:'admin'},{auth_subject:inactive,email:'b@x.test',display_name:'B',role:'member'},{auth_subject:newUser,email:'c@x.test',display_name:'C',role:'member'}];
// Include WITH prefix in the captured SQL, with no source eval.
const start=src.indexOf('const rows=await sql`WITH input AS (',src.indexOf("p==='/api/members/sync'"));
const end=src.indexOf('`;\n  return reply(res,200,rows[0]',start);
const raw=src.slice(start+'const rows=await sql`'.length,end);
const params=[];const values={'JSON.stringify(payload)':JSON.stringify(payload),org,subject:issuer};
const query=raw.replace(/\$\{([^}]+)\}/g,(_,key)=>{assert.ok(Object.hasOwn(values,key),key);params.push(values[key]);return '$'+params.length});
const sync=await db.query(query,params);assert.equal(sync.rows[0].created,1);
assert.equal((await db.query('SELECT role FROM teamhub.memberships WHERE auth_subject=$1',[active])).rows[0].role,'manager');
assert.equal((await db.query('SELECT active FROM teamhub.memberships WHERE auth_subject=$1',[inactive])).rows[0].active,false);
assert.equal((await db.query('SELECT role FROM teamhub.memberships WHERE auth_subject=$1',[newUser])).rows[0].role,'member');
// Actual acceptance statement with prefix intact
async function acceptSql(id,subject){
 const a=src.indexOf('const linked=await sql`WITH candidate AS (');const b=src.indexOf('`;\n  if(!linked.length)',a);
 const text=src.slice(a+'const linked=await sql`'.length,b);const args=[];const vals={'invitation.id':id,subject};
 return db.query(text.replace(/\$\{([^}]+)\}/g,(_,k)=>{assert.ok(Object.hasOwn(vals,k),k);args.push(vals[k]);return '$'+args.length}),args)
}
assert.equal((await acceptSql(invite,active)).rows.length,1);
assert.equal((await db.query('SELECT role FROM teamhub.memberships WHERE auth_subject=$1',[active])).rows[0].role,'manager');
assert.equal((await db.query('SELECT count(*)::int n FROM teamhub.project_members WHERE auth_subject=$1',[active])).rows[0].n,1);
assert.equal((await acceptSql(invite,active)).rows.length,0);
assert.equal((await acceptSql(inv2,inactive)).rows.length,0);
assert.equal((await db.query('SELECT status FROM teamhub.invitations WHERE id=$1',[inv2])).rows[0].status,'pending');
assert.equal((await acceptSql(inv3,newUser2)).rows.length,1);
assert.equal((await db.query('SELECT role FROM teamhub.memberships WHERE auth_subject=$1',[newUser2])).rows[0].role,'member');
await db.close();
console.log('SQL fixtures passed: roster idempotence/role preservation/suspension, invitation existing and new member, duplicate/revoked local link.');
