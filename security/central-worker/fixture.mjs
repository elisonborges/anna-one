import {role,roleSql,statements,qualified} from './provision.mjs';
import assert from 'node:assert/strict';
// Only used with the upstream synthetic fixture; missing production relations are never ignored by the real migration.
export async function restrictedFixture(db){
 const url=process.env.AGENDA_TEST_DATABASE_URL;
 assert.equal(new URL(url).hostname,'127.0.0.1');
 assert.equal(new URL(url).pathname,'/agenda_test');
 if(!(await db.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[role])).rowCount)await db.query(roleSql);
 const auth=await db.query("SELECT to_regclass('neon_auth.user') AS obj");
 if(auth.rows[0].obj)await db.query('ALTER TABLE neon_auth."user" ADD COLUMN IF NOT EXISTS name text, ADD COLUMN IF NOT EXISTS banned boolean, ADD COLUMN IF NOT EXISTS secret_test text');
 for(const s of statements()){
  let found;
  if(s.kind==='schema')found=(await db.query('SELECT to_regnamespace($1) IS NOT NULL AS ok',[s.name])).rows[0].ok;
  else if(s.kind==='function')found=(await db.query("SELECT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid WHERE n.nspname||'.'||p.proname=$1 AND pg_get_function_identity_arguments(p.oid)=$2) AS ok",[s.name,s.args])).rows[0].ok;
  else found=(await db.query('SELECT to_regclass($1) IS NOT NULL AS ok',[s.name])).rows[0].ok;
  if(!found)continue;
  if(s.kind==='policy')await db.query('ALTER TABLE '+qualified(s.name)+' ENABLE ROW LEVEL SECURITY');
  await db.query(s.sql);
 }
 await db.query('CREATE SCHEMA anna_classroom; CREATE TABLE anna_classroom.student_secret(id int); INSERT INTO anna_classroom.student_secret VALUES(1); CREATE TABLE public.unrelated_secret(id int);');
 const check=await db.query("SELECT has_table_privilege($1,'anna_classroom.student_secret','SELECT') AS classroom,has_table_privilege($1,'public.unrelated_secret','SELECT') AS unrelated,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=$1",[role]);
 assert.ok(Object.values(check.rows[0]).every(v=>v===false));
 await db.query('SET ROLE '+role);
 try {
  for(const query of ['SELECT * FROM anna_classroom.student_secret','SELECT * FROM public.unrelated_secret','CREATE TABLE public.no_permission(id integer)'])
    await assert.rejects(db.query(query),{code:'42501'});
  if(auth.rows[0].obj)await assert.rejects(db.query('SELECT secret_test FROM neon_auth."user"'),{code:'42501'});
 } finally { await db.query('RESET ROLE'); }
 let calls=0;
 return async (parts,...values)=>{
  await db.query('SET ROLE '+role);
  try{
   calls++;
   return (await db.query(parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,''),values)).rows;
  }catch(e){console.error('RESTRICTED SQL FAILED',e.code,e.message);throw e;}
  finally{await db.query('RESET ROLE');}
 };
}
