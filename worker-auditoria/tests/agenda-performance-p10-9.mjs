// P10.9: benchmark repeatable on an explicitly disposable local Postgres only.
// BASELINE_SRC points to the previous version's src folder. No internet or real auth.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID,generateKeyPairSync,sign} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {Pool,types} from 'pg';
import {handleStudyGuides} from '../src/study-guides.js';
import {agendaPendingTasks} from '../src/agenda-pending-tasks.js';
const url=process.env.AGENDA_TEST_DATABASE_URL;assert.ok(url);const dburl=new URL(url);assert.equal(dburl.hostname,'127.0.0.1');assert.equal(dburl.pathname,'/agenda_test');
const source=process.env.BASELINE_SRC;assert.ok(source,'Informe a pasta src do commit anterior');
const baseline=(await import(pathToFileURL(path.resolve(source,'study-guides.js')).href)).handleStudyGuides;
const oldPending=(await import(pathToFileURL(path.resolve(source,'agenda-pending-tasks.js')).href)).agendaPendingTasks;
types.setTypeParser(1082,x=>x);
const poolMax=Number(process.env.LOAD_POOL||8),db=new Pool({connectionString:url,max:poolMax,statement_timeout:30000,connectionTimeoutMillis:30000});
const q=(s,...p)=>db.query(s,p),uid=()=>randomUUID();
const {privateKey,publicKey}=generateKeyPairSync('ed25519'),key={...publicKey.export({format:'jwk'}),kid:'p10-8',alg:'EdDSA',use:'sig'},issuer='https://load-test.invalid',jwks=issuer+'/jwks';
let queries=0,jwksCalls=0,dbBytes=0,apiBytes=0;
const adapter=()=>async(parts,...values)=>{queries++;const rows=(await db.query(parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,''),values)).rows;dbBytes+=Buffer.byteLength(JSON.stringify(rows));return rows};
globalThis.fetch=async input=>{assert.equal(String(input),jwks,'Rede externa bloqueada');jwksCalls++;return {url:jwks,ok:true,json:async()=>({keys:[key]})}};
const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url'),tokens=new Map();
function jwt(id){if(!tokens.has(id)){const now=Math.floor(Date.now()/1000),data=enc({alg:'EdDSA',kid:key.kid})+'.'+enc({iss:issuer,sub:id,iat:now,exp:now+900});tokens.set(id,data+'.'+sign(null,Buffer.from(data),privateKey).toString('base64url'))}return tokens.get(id)}
const env={DATABASE_URL:'test-only',AUTH_ISSUER:issuer,AUTH_JWKS_URL:jwks},base='https://load-test.invalid/v1/agenda/study-guides',results=[];
let metrics=[];
async function call(handler,actor,inst,route,params={},expected=200,body=null){
 const u=new URL(base+route);u.searchParams.set('institution_id',inst);for(const [k,v] of Object.entries(params))u.searchParams.set(k,v);
 const start=performance.now();let status=0;
 try{const r=await handler(new Request(u,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+jwt(actor),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env,{},u,adapter);status=r.status;const raw=await r.text();apiBytes+=Buffer.byteLength(raw);const d=JSON.parse(raw);assert.equal(r.status,expected,route+': '+JSON.stringify(d.error||''));return d;}finally{metrics.push({ms:performance.now()-start,ok:status===expected})}
}
async function stage(name,n,tasks){
 metrics=[];const before={queries,jwksCalls,dbBytes,apiBytes},start=performance.now();let cursor=0;const errors=[];
 await Promise.all(Array.from({length:n},async()=>{while(cursor<tasks.length){const task=tasks[cursor++];try{await task()}catch(e){errors.push(String(e.message).slice(0,250))}}}));
 const elapsed=performance.now()-start,t=metrics.map(x=>x.ms).sort((a,b)=>a-b),p=x=>Math.round(t[Math.max(0,Math.ceil(t.length*x)-1)]||0);
 const result={name,concurrency:n,requests:metrics.length,sql_queries:queries-before.queries,jwks_requests:jwksCalls-before.jwksCalls,db_json_bytes:dbBytes-before.dbBytes,response_bytes:apiBytes-before.apiBytes,p50_ms:p(.5),p95_ms:p(.95),p99_ms:p(.99),seconds:+(elapsed/1000).toFixed(3),errors:errors.length,http_errors:metrics.filter(x=>!x.ok).length,examples:errors.slice(0,3)};results.push(result);console.log('P10_9 '+JSON.stringify(result));assert.equal(errors.length,0);
 return result
}
try{
 const empty=await q("SELECT to_regclass('public.agenda_daily_entries') AS t");assert.equal(empty.rows[0].t,null,'Use banco local vazio, descartável');
 await db.query(await readFile(new URL('./agenda-schema.sql',import.meta.url),'utf8'));
 for(const file of ['agenda-class-diary.sql','agenda-diary-calendar.sql','agenda-diary-closures.sql','agenda-diary-curriculum.sql','agenda-diary-interoperability.sql','organization-performance-p10.sql','agenda-reviewer-profile.sql'])await db.query(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
 await q("CREATE SCHEMA business; CREATE VIEW business.master_effective_institution_modules AS SELECT institution_id,module_id,enabled FROM public.institution_modules");
 const a=uid(),b=uid(),admin=uid(),foreigner=uid(),module=uid(),teachers=Array.from({length:500},()=>uid()),assignments=teachers.map(()=>uid());
 await q("INSERT INTO institutions(id,name,slug) VALUES($1,'Escola carga','load-a'),($2,'Outra escola','load-b')",a,b);
 await q("INSERT INTO modules(id,code,name,status) VALUES($1,'agenda','Agenda','available')",module);
 await q("INSERT INTO institution_modules(institution_id,module_id) VALUES($1,$3),($2,$3)",a,b,module);
 const all=[...teachers,admin,foreigner];await q("INSERT INTO app_users(id,email,display_name) SELECT id,id::text||'@example.invalid','Fixture '||n FROM unnest($1::uuid[]) WITH ORDINALITY AS x(id,n)",all);
 await q("INSERT INTO memberships(institution_id,user_id,role) SELECT $1,id,'teacher' FROM unnest($2::uuid[]) u(id)",a,teachers);
 await q("INSERT INTO memberships(institution_id,user_id,role) VALUES($1,$2,'institution_admin'),($3,$4,'teacher')",a,admin,b,foreigner);
 await q("INSERT INTO user_module_permissions(institution_id,user_id,module_id,enabled) SELECT $1,id,$2,true FROM unnest($3::uuid[]) u(id)",a,module,teachers);
 await q("INSERT INTO user_module_permissions(institution_id,user_id,module_id,enabled) VALUES($1,$2,$3,true)",b,foreigner,module);
 await q("INSERT INTO agenda_teaching_assignments(id,institution_id,teacher_user_id,academic_year,grade,classroom,subject) SELECT id,$1,teacher,2027,'5º ano','Turma '||n,'Ciências' FROM unnest($2::uuid[],$3::uuid[]) WITH ORDINALITY AS x(id,teacher,n)",a,assignments,teachers);
 await q("INSERT INTO agenda_daily_entries(assignment_id,author_id,agenda_date,content,status) SELECT id,teacher_user_id,d::date,jsonb_build_object('classContent',repeat('Conteúdo fictício. ',20),'classActivity','Atividade','homeActivity','Revisão'),CASE WHEN extract(day FROM d)::int%10=0 THEN 'submitted' ELSE 'draft' END FROM agenda_teaching_assignments CROSS JOIN generate_series('2027-01-01'::date,'2027-06-29'::date,'1 day') d WHERE institution_id=$1",a);
 await q("INSERT INTO agenda_class_diary(entry_id,confirmed_by,lesson_count,taught_content,source_updated_at) SELECT e.id,e.author_id,2,'Conteúdo confirmado fictício',e.updated_at FROM agenda_daily_entries e WHERE EXTRACT(DOY FROM e.agenda_date)::int%2=0");
 await q("ANALYZE");
 const integrity=async()=>{const {rows}=await q("SELECT (SELECT count(*)::int FROM agenda_daily_entries) AS daily,(SELECT count(*)::int FROM agenda_class_diary) AS confirmed,(SELECT count(*)::int FROM agenda_teaching_assignments) AS assignments");return rows[0]};
 const original=await integrity();assert.equal(original.daily,90000);assert.equal(original.confirmed,45000);assert.equal(original.assignments,500);
 console.log('P10_9_FIXTURE '+JSON.stringify(original));
 for(const [actor,params] of [[teachers[0],{month:'2027-06',limit:30,summary:'1'}],[admin,{month:'2027-06',limit:30,summary:'1'}],[teachers[0],{month:'2027-06',limit:5,offset:5,summary:'1'}]]){
  const prior=await call(baseline,actor,a,'/daily-entries',params),next=await call(handleStudyGuides,actor,a,'/daily-entries',params);assert.deepEqual(next,prior);
 }
 for(const actor of [teachers[0],admin]){
  const params={year:2027,assignment_id:assignments[0],month:'2027-06',compact:'1'};
  assert.deepEqual(await call(handleStudyGuides,actor,a,'/class-diary',params),await call(baseline,actor,a,'/class-diary',params));
 }
 const expectedPending=(await oldPending(adapter(),a,teachers[0],false,true,false,{limit:30,offset:0,paged:true})).total;
 const workload=(handler,i,compact=false)=>async()=>{const [daily,diary,pending]=await Promise.all([call(handler,teachers[i],a,'/daily-entries',{month:'2027-06',limit:30,...(compact?{summary:'1'}:{})}),call(handler,teachers[i],a,'/class-diary',{year:2027,assignment_id:assignments[i],month:'2027-06',...(compact?{compact:'1'}:{})}),call(handler,teachers[i],a,'/pending-tasks',{limit:30})]);assert.equal(daily.entries.length,29);assert.ok(daily.entries.every(e=>e.author_id===teachers[i]));if(compact)assert.ok(daily.entries.every(e=>e.summary_only===true&&!e.content));assert.equal(diary.entries.length,29);assert.equal(diary.selected.id,assignments[i]);assert.equal(pending.total,expectedPending);assert.equal(pending.tasks.length,30)};
 for(const n of [200,500]){
  await stage('baseline '+n,n,teachers.slice(0,n).map((_,i)=>workload(baseline,i,true)));
  await stage('otimizado '+n,n,teachers.slice(0,n).map((_,i)=>workload(handleStudyGuides,i,true)));
 }
 // Extra network roundtrips occur only when opening a list item. Verify exact content.
 await stage('Detalhe sob demanda 50',50,teachers.slice(0,50).map((actor,i)=>async()=>{const list=await call(handleStudyGuides,actor,a,'/daily-entries',{month:'2027-06',limit:1,summary:'1'}),id=list.entries[0].id;assert.ok(!list.entries[0].content);const detail=await call(handleStudyGuides,actor,a,'/daily-entries',{entry_id:id,limit:1});assert.equal(detail.entries[0].id,id);assert.ok(detail.entries[0].content.classContent)}));
 const until=performance.now()+10000;
 await stage('Sustentado 10s / 50 usuários',50,teachers.slice(0,50).map((_,i)=>async()=>{let j=i;while(performance.now()<until){await workload(handleStudyGuides,j%teachers.length,true)();j+=50;await new Promise(r=>setTimeout(r,200))}}));
 // 2027 diary tasks as of a fixed date; compare semantically (no production clock manipulation).
 const prior=await oldPending(adapter(),a,teachers[0],false,true,false,{limit:30,offset:0,paged:true},'2027-06-29');
 const next=await agendaPendingTasks(adapter(),a,teachers[0],false,true,false,{limit:30,offset:0,paged:true},'2027-06-29');assert.equal(next.total,prior.total);assert.deepEqual(next.counts,prior.counts);assert.deepEqual(next.tasks,prior.tasks);
 const beforeAdmin=await call(baseline,admin,a,'/class-diary',{year:2027,assignment_id:assignments[0],month:'2027-06'});
 const afterAdmin=await call(handleStudyGuides,admin,a,'/class-diary',{year:2027,assignment_id:assignments[0],month:'2027-06',compact:'1'});
 assert.equal(beforeAdmin.assignments.length,500);assert.equal(afterAdmin.assignments.length,1);assert.deepEqual(afterAdmin.entries,beforeAdmin.entries);assert.deepEqual(afterAdmin.selected,beforeAdmin.selected);
 await call(handleStudyGuides,teachers[0],b,'/daily-entries',{},403);
 await call(handleStudyGuides,foreigner,a,'/daily-entries',{},403);
 await q("UPDATE user_module_permissions SET enabled=false WHERE institution_id=$1 AND user_id=$2 AND module_id=$3",a,teachers[0],module);
 await call(handleStudyGuides,teachers[0],a,'/daily-entries',{},403);
 await q("UPDATE user_module_permissions SET enabled=true WHERE institution_id=$1 AND user_id=$2 AND module_id=$3",a,teachers[0],module);
 assert.deepEqual(await integrity(),original);
 await stage('Gravação 500 usuários',500,teachers.map((actor,i)=>async()=>{const d=await call(handleStudyGuides,actor,a,'/daily-entries',{},201,{assignment_id:assignments[i],agenda_date:'2027-06-30',content:{classContent:'Novo registro sintético'}});assert.ok(d.id)}));
 const final=await integrity();assert.deepEqual(final,{...original,daily:90500});
 await stage('Repetição bloqueada 50',50,teachers.slice(0,50).map((actor,i)=>async()=>{await call(handleStudyGuides,actor,a,'/daily-entries',{},409,{assignment_id:assignments[i],agenda_date:'2027-06-30',content:{classContent:'Não sobrescrever'}})}));
 assert.deepEqual(await integrity(),final);
 const report={environment:{postgres:(await q('SHOW server_version')).rows[0].server_version,pool:poolMax,users:500,history:90000,auth:'JWT real assinado; JWKS local simulado',cpu:process.env.LOAD_CPU||'não limitado'},results,integrity:{before:original,after:final},manager_response_bytes:{before:Buffer.byteLength(JSON.stringify(beforeAdmin)),after:Buffer.byteLength(JSON.stringify(afterAdmin))},simulated_2027_pending:next.total};
 await writeFile(process.env.LOAD_OUTPUT||'p10-9-results.json',JSON.stringify(report,null,2));console.log('P10_9_DONE '+JSON.stringify(report));
}finally{await db.end()}
