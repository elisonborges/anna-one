import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {randomUUID,generateKeyPairSync,sign} from "node:crypto";
import {Pool,types} from "pg";
import {handleStudyGuides} from "../src/study-guides.js";
import {handleOrganizationUsers} from "../src/organization-users.js";
import {handleOrganizationInvites} from "../src/organization-invites.js";
import {handleOrganizationAudit} from "../src/organization-audit.js";
const url=process.env.AGENDA_TEST_DATABASE_URL;
assert.ok(url,"Banco local obrigatório");assert.equal(new URL(url).hostname,"127.0.0.1");assert.equal(new URL(url).pathname,"/agenda_test");
types.setTypeParser(1082,x=>x);
const db=new Pool({connectionString:url,max:Number(process.env.LOAD_POOL||20),statement_timeout:30000,connectionTimeoutMillis:10000});
const q=(s,...p)=>db.query(s,p);
const adapter=()=>async(parts,...values)=>{queryCount++;return (await db.query(parts.reduce((s,p,i)=>s+(i?"$"+i:"")+p,""),values)).rows};
const {privateKey,publicKey}=generateKeyPairSync("ed25519"),key={...publicKey.export({format:"jwk"}),kid:"load-key",alg:"EdDSA",use:"sig"};
const issuer="https://load-test.invalid",jwks=issuer+"/jwks";
globalThis.fetch=async(input)=>{assert.equal(String(input),jwks,"Rede externa bloqueada");return {url:jwks,ok:true,json:async()=>({keys:[key]})}};
const enc=o=>Buffer.from(JSON.stringify(o)).toString("base64url"),tokens=new Map();
const jwt=id=>{if(tokens.has(id))return tokens.get(id);const now=Math.floor(Date.now()/1000),data=enc({alg:"EdDSA",kid:key.kid})+"."+enc({iss:issuer,sub:id,iat:now,exp:now+900});const t=data+"."+sign(null,Buffer.from(data),privateKey).toString("base64url");tokens.set(id,t);return t};
const env={DATABASE_URL:"test-only",AUTH_ISSUER:issuer,AUTH_JWKS_URL:jwks};
const base="https://worker.invalid",results=[];
let activeMetric=null,queryCount=0,bytes=0;
async function call(handler,path,actor,inst,body,expected=200,extra={}){
 const u=new URL(base+path);if(inst)u.searchParams.set("institution_id",inst);for(const [k,v] of Object.entries(extra))u.searchParams.set(k,v);
 const start=performance.now();let status=0;
 try{const r=await handler(new Request(u,{method:body?"POST":"GET",headers:{...(actor?{Authorization:"Bearer "+jwt(actor)}:{}),"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})}),env,{},u,adapter);
 status=r.status;const raw=await r.text();bytes+=Buffer.byteLength(raw);const d=JSON.parse(raw);if(status!==expected)throw Error(path+" HTTP "+status+" "+String(d.error||"").slice(0,140));return d;
 }finally{if(activeMetric)activeMetric.push({ms:performance.now()-start,status,ok:status===expected})}
}
const org=(actor,inst,body,status=200)=>call(handleOrganizationUsers,"/v1/admin/organization-users",actor,inst,body,status);
const invite=(actor,inst,body,status=200)=>call(handleOrganizationInvites,inst?"/v1/admin/organization-invitations":"/v1/organization-invitation",actor,inst,body,status);
const agenda=(actor,inst,path="",body,status=200,extra={})=>call(handleStudyGuides,"/v1/agenda/study-guides"+path,actor,inst,body,status,extra);
async function stage(name,concurrency,tasks){
 const metrics=[];const q0=queryCount,b0=bytes;activeMetric=metrics;let cursor=0,failed=0;const errors=[],start=performance.now();
 await Promise.all(Array.from({length:Math.min(concurrency,tasks.length)},async()=>{while(true){const i=cursor++;if(i>=tasks.length)return;try{await tasks[i]()}catch(e){failed++;if(errors.length<5)errors.push(String(e.message).slice(0,200))}}}));
 const elapsed=performance.now()-start;activeMetric=null;const times=metrics.map(x=>x.ms).sort((a,b)=>a-b),percentile=p=>Math.round(times[Math.max(0,Math.ceil(times.length*p)-1)]||0);
 const row={name,concurrency,tasks:tasks.length,requests:metrics.length,sql_queries:queryCount-q0,response_bytes:bytes-b0,errors:metrics.filter(x=>!x.ok).length,failed_tasks:failed,seconds:+(elapsed/1000).toFixed(3),rps:+(metrics.length/(elapsed/1000)).toFixed(2),p50_ms:percentile(.5),p95_ms:percentile(.95),p99_ms:percentile(.99),max_ms:percentile(1),examples:errors};results.push(row);console.log("LOAD_RESULT "+JSON.stringify(row));return row
}
try{
 await db.query(await readFile(new URL("./agenda-schema.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/agenda-class-diary.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/agenda-diary-calendar.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/agenda-diary-closures.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/agenda-diary-curriculum.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/agenda-diary-interoperability.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/organization-user-intake.sql",import.meta.url),"utf8"));
 await db.query('CREATE SCHEMA neon_auth; CREATE TABLE neon_auth."user"(id uuid PRIMARY KEY,email text NOT NULL,"emailVerified" boolean NOT NULL DEFAULT false)');
 await db.query(await readFile(new URL("../migrations/organization-user-invites.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/organization-membership-profiles.sql",import.meta.url),"utf8"));
 await db.query("CREATE SCHEMA business; CREATE TABLE business.test_commercial_rights(institution_id uuid,module_id uuid,enabled boolean,PRIMARY KEY(institution_id,module_id)); CREATE VIEW business.master_effective_institution_modules AS SELECT institution_id,module_id,bool_or(enabled) AS enabled FROM (SELECT institution_id,module_id,enabled FROM public.institution_modules UNION ALL SELECT institution_id,module_id,enabled FROM business.test_commercial_rights) rights GROUP BY institution_id,module_id");
 await db.query(await readFile(new URL("../migrations/organization-permission-batches.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/organization-membership-lifecycle.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/agenda-assignment-import.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/organization-audit.sql",import.meta.url),"utf8"));

 const [a,b,admin,otherAdmin,module]=Array.from({length:5},()=>randomUUID());
 await q("INSERT INTO institutions(id,name,slug) VALUES($1,'Escola carga A','load-a'),($2,'Escola carga B','load-b')",a,b);
 await q("INSERT INTO modules(id,code,name,status) VALUES($1,'agenda','Agenda','available')",module);
 for(const inst of [a,b])await q("INSERT INTO institution_modules(institution_id,module_id) VALUES($1,$2)",inst,module);
 for(const [id,inst] of [[admin,a],[otherAdmin,b]]){await q("INSERT INTO app_users(id,email,display_name) VALUES($1,$2,'Admin teste')",id,id+"@example.invalid");await q("INSERT INTO memberships(institution_id,user_id,role) VALUES($1,$2,'institution_admin')",inst,id)}
 const teachers=Array.from({length:500},(_,i)=>({id:randomUUID(),name:"Docente "+i,email:"prof"+i+"@example.invalid",role:"teacher",department:"Ensino",job_title:"Professor"}));
 const rows=teachers.map(({id,...r})=>r);const schoolIds=teachers.map(x=>x.id);
 await stage("Cadastro: prévia 500",1,[async()=>{const d=await org(admin,a,{action:"preview",rows});assert.equal(d.rows.length,500);assert.ok(d.rows.every(x=>x.result==="new_request"))}]);
 await stage("Cadastro: importação 500",1,[async()=>assert.equal((await org(admin,a,{action:"import",rows,confirmed:true},201)).created,500)]);
 const pending=(await org(admin,a)).pending;assert.equal(pending.length,500);
 const requests=new Map(pending.map(x=>[x.email,x.id])),links=new Map();
 await stage("Convites: emissão 500",25,teachers.map(x=>async()=>{const d=await invite(admin,a,{action:"issue",request_id:requests.get(x.email),confirmed:true});links.set(x.id,new URL(d.link).hash.slice(1))}));
 // A identidade Auth verificada é uma fixture; nenhum e-mail ou conta real.
 await q('INSERT INTO neon_auth."user"(id,email,"emailVerified") SELECT * FROM unnest($1::uuid[],$2::text[],$3::boolean[])',schoolIds,teachers.map(x=>x.email),teachers.map(()=>true));
 await stage("Convites: aceite 500",25,teachers.map(x=>async()=>{assert.ok((await invite(x.id,null,{action:"accept",token:links.get(x.id)})).ok)}));
 assert.equal((await q("SELECT count(*)::int n FROM memberships WHERE institution_id=$1 AND role='teacher' AND active",a)).rows[0].n,500);
 let grant;
 await stage("Permissões: prévia 500",1,[async()=>{grant=await org(admin,a,{action:"permissions_preview",user_ids:schoolIds,module_ids:[module],enabled:true});assert.equal(grant.changed,500)}]);
 await stage("Permissões: aplicação 500",1,[async()=>assert.equal((await org(admin,a,{action:"permissions_apply",user_ids:schoolIds,module_ids:[module],enabled:true,snapshot:grant.snapshot,confirmed:true,reason:"Teste de carga"})).changed,500)]);
 const ar=teachers.map((x,i)=>({email:x.email,academic_year:2027,grade:"5º ano",classroom:"Turma "+i,subject:"Ciências"}));let preview;
 await stage("Atribuições: prévia 500",1,[async()=>{preview=await agenda(admin,a,"/assignment-import",{action:"preview",rows:ar});assert.equal(preview.new_count,500)}]);
 await stage("Atribuições: importação 500",1,[async()=>assert.equal((await agenda(admin,a,"/assignment-import",{action:"import",rows:ar,snapshot:preview.rows,confirmed:true},201)).created,500)]);
 const assignments=(await q("SELECT id,teacher_user_id FROM agenda_teaching_assignments WHERE institution_id=$1",a)).rows;assert.equal(assignments.length,500);
 const map=new Map(assignments.map(x=>[x.teacher_user_id,x.id]));
 // 180 days per teacher, representative annual workload (synthetic).
 await q("INSERT INTO agenda_daily_entries(assignment_id,author_id,agenda_date,content,status) SELECT id,teacher_user_id,d::date,jsonb_build_object('classContent',repeat('Conteúdo fictício. ',20),'classActivity','Atividade','homeActivity','Revisão'),CASE WHEN extract(day FROM d)::int%10=0 THEN 'submitted' ELSE 'draft' END FROM agenda_teaching_assignments CROSS JOIN generate_series('2027-01-01'::date,'2027-06-29'::date,'1 day') d WHERE institution_id=$1",a);
 const historical=(await q("SELECT count(*)::int n FROM agenda_daily_entries e JOIN agenda_teaching_assignments t ON t.id=e.assignment_id WHERE t.institution_id=$1",a)).rows[0].n;assert.equal(historical,90000);
 // Include one original revision per agenda, and confirmations for half the entries.
 await q("INSERT INTO public.agenda_daily_entry_history(entry_id,actor_id,snapshot) SELECT id,author_id,to_jsonb(e) FROM public.agenda_daily_entries e");
 await q("INSERT INTO public.agenda_class_diary(entry_id,confirmed_by,lesson_count,taught_content,source_updated_at) SELECT id,author_id,2,content->>'classContent',updated_at FROM public.agenda_daily_entries WHERE extract(day FROM agenda_date)::int%2=0");
 await q("INSERT INTO public.agenda_class_diary_history(entry_id,actor_id,snapshot) SELECT entry_id,confirmed_by,to_jsonb(d) FROM public.agenda_class_diary d");
 await q("ANALYZE");
 const storage=async()=> (await q("SELECT relname,pg_total_relation_size(oid)::float8 AS bytes FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN ('agenda_daily_entries','agenda_daily_entry_history','agenda_class_diary','agenda_class_diary_history','agenda_teaching_assignments','app_users','memberships','user_module_permissions') ORDER BY relname")).rows;
 const beforeStorage=await storage();
 await db.query(await readFile(new URL("../migrations/organization-performance-p10.sql",import.meta.url),"utf8"));await q("ANALYZE");
 const afterStorage=await storage();
 const readTask=(x,optimized)=>async()=>{const [daily,diary,pending]=await Promise.all([agenda(x.id,a,"/daily-entries",null,200,optimized?{month:"2027-06",limit:30}:{}),agenda(x.id,a,"/class-diary",null,200,{year:2027,assignment_id:map.get(x.id),...(optimized?{month:"2027-06"}:{})}),agenda(x.id,a,"/pending-tasks",null,200,optimized?{limit:30}:{})]);assert.equal(daily.entries.length,optimized?29:180);assert.ok(daily.entries.every(e=>e.author_id===x.id));assert.equal(diary.entries.length,optimized?29:180);assert.equal(pending.total,164);assert.equal(pending.tasks.length,optimized?30:164)};
 for(const n of [25,100,200,500])await stage("Mensal paginado "+n,n,teachers.slice(0,n).map(x=>readTask(x,true)));
 // Explicitly verify paging, date validation and no cross-institution access.
 const x=teachers[0],full=await agenda(x.id,a,"/daily-entries"),p1=await agenda(x.id,a,"/daily-entries",null,200,{limit:30}),p2=await agenda(x.id,a,"/daily-entries",null,200,{limit:30,offset:30});
 assert.equal(p1.pagination.has_more,true);assert.equal(new Set([...p1.entries,...p2.entries].map(e=>e.id)).size,60);assert.deepEqual([...p1.entries,...p2.entries].map(e=>e.id),full.entries.slice(0,60).map(e=>e.id));
 const exact=await agenda(x.id,a,"/daily-entries",null,200,{entry_id:full.entries[0].id,limit:30});assert.equal(exact.entries.length,1);assert.equal(exact.entries[0].id,full.entries[0].id);const other=await agenda(teachers[1].id,a,"/daily-entries",null,200,{entry_id:full.entries[0].id,limit:30});assert.equal(other.entries.length,0);
 const pend=await agenda(x.id,a,"/pending-tasks",null,200,{limit:30,offset:150});assert.equal(pend.total,164);assert.equal(pend.tasks.length,14);assert.equal(pend.pagination.has_more,false);
 await agenda(x.id,a,"/daily-entries",null,400,{month:"2027-13"});await agenda(x.id,a,"/pending-tasks",null,400,{limit:201});await agenda(x.id,a,"/class-diary",null,400,{year:2027,month:"2028-01",assignment_id:map.get(x.id)});
 const until=performance.now()+60000;const sustain=Array.from({length:50},(_,i)=>async()=>{let j=i;while(performance.now()<until){await readTask(teachers[j%teachers.length],true)();j+=50;await new Promise(r=>setTimeout(r,1000))}});
 await stage("Sustentado mensal 60s / 50 usuários",50,sustain);
 // A second institution with a shared teacher is an isolation check.
 await q("INSERT INTO memberships(institution_id,user_id,role) VALUES($1,$2,'teacher')",b,teachers[0].id);
 await q("INSERT INTO user_module_permissions(institution_id,user_id,module_id,enabled) VALUES($1,$2,$3,true)",b,teachers[0].id,module);
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Fortaleza",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const audit=()=>call(handleOrganizationAudit,"/v1/admin/organization-audit",admin,a,null,200,{from:today,to:today});
 await stage("Administração: lista e auditoria",5,Array.from({length:20},()=>async()=>{const d=await org(admin,a);assert.equal(d.people.length,501);const h=await audit();assert.equal(h.current_summary.active_assignments,500)}));
 await stage("Gravação simultânea: 500 agendas",500,teachers.map(x=>async()=>{const d=await agenda(x.id,a,"/daily-entries",{assignment_id:map.get(x.id),agenda_date:"2027-06-30",content:{classContent:"Registro fictício de carga"}},201);assert.ok(d.id)}));
 const after=(await q("SELECT count(*)::int n FROM agenda_daily_entries e JOIN agenda_teaching_assignments t ON t.id=e.assignment_id WHERE t.institution_id=$1",a)).rows[0].n;
 await stage("Isolamento: acessos indevidos bloqueados",50,teachers.slice(1,101).map(x=>async()=>{await agenda(x.id,b,"/daily-entries",null,403);await org(x.id,a,null,403)}));
 await stage("Suspensão de 500 vínculos",1,[async()=>{const p={action:"lifecycle_preview",user_ids:schoolIds,operation:"suspend"},d=await org(admin,a,p);assert.equal((await org(admin,a,{...p,action:"lifecycle_apply",snapshot:d.snapshot,confirmed:true,reason:"Teste de carga"})).changed,500)}]);
 await stage("Revogação pós-suspensão",100,teachers.map(x=>async()=>{await agenda(x.id,a,"/daily-entries",null,403)}));
 assert.equal((await agenda(teachers[0].id,b,"/daily-entries")).entries.length,0);
 const integrity={historical,after,expected_after:90500,active_a:(await q("SELECT count(*)::int n FROM memberships WHERE institution_id=$1 AND active AND role='teacher'",a)).rows[0].n,second_institution_preserved:true};
 const capacity={database_bytes:Number((await q("SELECT pg_database_size(current_database()) AS bytes")).rows[0].bytes),relations:await storage(),daily_history:Number((await q("SELECT count(*) AS n FROM agenda_daily_entry_history")).rows[0].n),confirmed:Number((await q("SELECT count(*) AS n FROM agenda_class_diary")).rows[0].n),diary_history:Number((await q("SELECT count(*) AS n FROM agenda_class_diary_history")).rows[0].n)};console.log("CAPACITY_STORAGE "+JSON.stringify(capacity));console.log("LOAD_INTEGRITY "+JSON.stringify(integrity));await writeFile("load-results.json",JSON.stringify({environment:{postgres:"18 local",pool:Number(process.env.LOAD_POOL||20),auth:"JWT signed; verified identities fixture",users:500,history:historical},results,integrity,capacity,storage:{before:beforeStorage,after:afterStorage}},null,2));
 assert.equal(after,90500);assert.equal(integrity.active_a,0);assert.ok(results.every(x=>x.failed_tasks===0&&x.errors===0),"Falhas detectadas em carga");
}finally{await db.end()}
