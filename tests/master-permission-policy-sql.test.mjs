// Executes the checked-in central Worker SQL read projections using exclusively synthetic, in-memory PostgreSQL.
// This source is a historical repository reference, NOT the complete live Worker deployment.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '../services/anna-one-business/node_modules/@electric-sql/pglite/dist/index.js';
import {institutionDecision,individualDecision} from '../app/master-permission-matrix.mjs';
const source=readFileSync(new URL('../worker-auditoria/src/http-handler.js',import.meta.url),'utf8');
const sql1=source.match(/const modules = await sql`(SELECT DISTINCT mo\.name, mo\.code[\s\S]*?ORDER BY mo\.name)`/)[1].replaceAll('${identity.userId}','$1');
const sql2=source.match(/const modules=await sql`(SELECT mo\.id,mo\.code,mo\.name,mo\.status,COALESCE\(im\.manual_enabled[\s\S]*?ORDER BY mo\.name)`/)[1].replaceAll('${institutionId}','$1');
const U=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
test('SQL central: liberação, herança legada, permissão explícita, suspensão e revogação isoladas',{timeout:60000},async()=>{
 const db=new PGlite();let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
 try{
  await db.exec(`CREATE SCHEMA business;
  CREATE TABLE public.institutions(id uuid PRIMARY KEY,name text,status text,parent_institution_id uuid);
  CREATE TABLE public.modules(id uuid PRIMARY KEY,code text,name text,status text);
  CREATE TABLE public.memberships(user_id uuid,institution_id uuid,role text,active boolean,PRIMARY KEY(user_id,institution_id));
  CREATE TABLE public.user_module_permissions(institution_id uuid,user_id uuid,module_id uuid,enabled boolean,PRIMARY KEY(institution_id,user_id,module_id));
  CREATE TABLE public.institution_modules(institution_id uuid,module_id uuid,enabled boolean,PRIMARY KEY(institution_id,module_id));
  CREATE TABLE business.fixture_commercial(institution_id uuid,module_id uuid,enabled boolean);
  CREATE VIEW business.master_effective_institution_modules AS SELECT institution_id,module_id,bool_or(manual) AS manual_enabled,bool_or(commercial) AS commercial_enabled,bool_or(manual OR commercial) AS enabled FROM (SELECT institution_id,module_id,enabled AS manual,false commercial FROM public.institution_modules UNION ALL SELECT institution_id,module_id,false,enabled FROM business.fixture_commercial) s GROUP BY institution_id,module_id;
  INSERT INTO public.institutions VALUES ('${U(1)}','Matriz fictícia','active',NULL),('${U(2)}','Filial fictícia','active','${U(1)}'),('${U(3)}','Outra instituição','active',NULL);
  INSERT INTO public.modules VALUES ('${U(10)}','agenda','Agenda','available'),('${U(11)}','anna-display','Display','available'),('${U(12)}','service-desk','Serviço','available');
  INSERT INTO public.memberships VALUES ('${U(20)}','${U(2)}','teacher',true),('${U(21)}','${U(2)}','institution_admin',true),('${U(22)}','${U(3)}','institution_admin',true);
  INSERT INTO public.institution_modules VALUES ('${U(1)}','${U(10)}',true),('${U(2)}','${U(10)}',true),('${U(1)}','${U(11)}',true),('${U(3)}','${U(10)}',true),('${U(1)}','${U(12)}',true),('${U(2)}','${U(12)}',true);
  INSERT INTO business.fixture_commercial VALUES ('${U(2)}','${U(11)}',true);`);
  const modules=async u=>(await db.query(sql1,[U(u)])).rows.map(r=>r.code).sort();
  const matrix=async i=>(await db.query(sql2,[U(i)])).rows;
  const org={id:U(2),status:'active'},m=async code=>(await matrix(2)).find(x=>x.code===code);
  eq(await modules(20),[]);eq(await modules(21),['agenda']);eq(await modules(22),['agenda']);eq((await m('anna-display')).commercial_enabled,true);eq((await m('anna-display')).enabled,false);
  await db.query('INSERT INTO public.user_module_permissions VALUES ($1,$2,$3,true)',[U(2),U(20),U(10)]);
  eq(await modules(20),['agenda']);eq(institutionDecision(org,await m('agenda')).state,'eligible');
  await db.query('INSERT INTO public.user_module_permissions VALUES ($1,$2,$3,false)',[U(2),U(21),U(10)]);
  eq(await modules(21),[]); // Any explicit row removes legacy implicit admin allowance.
  eq(individualDecision(org,await m('agenda'),{id:U(10),code:'agenda',user_enabled:false,effective:false},{active:true,role:'institution_admin'}).state,'review');
  await db.query('UPDATE public.institution_modules SET enabled=false WHERE institution_id=$1 AND module_id=$2',[U(1),U(10)]);
  eq(await modules(20),[]);eq(institutionDecision(org,await m('agenda')).state,'parent');eq(await modules(22),['agenda']);
  await db.query('UPDATE public.institution_modules SET enabled=true WHERE institution_id=$1 AND module_id=$2',[U(1),U(10)]);eq(await modules(20),['agenda']);
  await db.query("UPDATE public.institutions SET status='suspended' WHERE id=$1",[U(2)]);eq(await modules(20),[]);eq(institutionDecision({...org,status:'suspended'},await m('agenda')).state,'suspended');
  await db.query("UPDATE public.institutions SET status='active' WHERE id=$1",[U(2)]);
  await db.query('UPDATE public.memberships SET active=false WHERE institution_id=$1 AND user_id=$2',[U(2),U(20)]);eq(await modules(20),[]);
  await db.query('UPDATE public.memberships SET active=true WHERE institution_id=$1 AND user_id=$2',[U(2),U(20)]);
  await db.query('UPDATE public.user_module_permissions SET enabled=false WHERE institution_id=$1 AND user_id=$2 AND module_id=$3',[U(2),U(20),U(10)]);eq(await modules(20),[]);
  await db.query('INSERT INTO public.user_module_permissions VALUES ($1,$2,$3,true)',[U(2),U(20),U(11)]);eq(await modules(20),['anna-display']);
  await db.query('INSERT INTO public.institution_modules VALUES ($1,$2,true)',[U(2),U(11)]);
  await db.query('UPDATE public.institution_modules SET enabled=false WHERE institution_id=$1 AND module_id=$2',[U(2),U(11)]);eq(await modules(20),['anna-display']);eq((await m('anna-display')).commercial_enabled,true);eq((await m('anna-display')).enabled,false);
  await db.query('UPDATE business.fixture_commercial SET enabled=false WHERE institution_id=$1 AND module_id=$2',[U(2),U(11)]);eq(await modules(20),[]);
  await db.query('INSERT INTO public.user_module_permissions VALUES ($1,$2,$3,true)',[U(2),U(20),U(12)]);eq(await modules(20),[]); // dedicated gate is outside aggregate.
  eq(await modules(22),['agenda']);eq(Number((await db.query('SELECT count(*) n FROM public.user_module_permissions')).rows[0].n),4);
  console.log('SQL da referência central: '+checks+' verificações, sem conexão com produção.');
 }finally{await db.close();}
});
