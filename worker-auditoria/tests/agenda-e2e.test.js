import {runAgendaDistribution} from "../src/agenda-distribution-job.js";
import {runAgendaNotifications} from "../src/agenda-notification-job.js";
import {agendaArchiveYear} from "../src/agenda-archive.js";
import {agendaPendingTasks} from "../src/agenda-pending-tasks.js";
import {handleAgendaPeople} from "../src/agenda-people.js";
import {handleAnnaStorage} from "../src/anna-storage.js";
import {handleOrganizationAudit,auditFilters} from "../src/organization-audit.js";
import {handleOrganizationInvites,newInviteToken,inviteHash} from "../src/organization-invites.js";
import {handleOrganizationUsers,normalizeIntake} from "../src/organization-users.js";
import {validateExportTemplate,validateCodes,createExport} from "../src/agenda-diary-interoperability.js";
import {validateCurriculumItem,curriculumCoverage,handleDiaryCurriculum} from "../src/agenda-diary-curriculum.js";
import {handleDiaryClosure,closureBounds} from "../src/agenda-diary-closure.js";
import {handleDiaryReplication,validateReplication} from "../src/agenda-diary-replication.js";
import {validateCalendar,validateSchedule,calculateDiaryPlan} from "../src/agenda-diary-calendar.js";
import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {randomUUID,generateKeyPairSync,sign} from "node:crypto";
import {handleStudyGuides} from "../src/study-guides.js";
import {handleClassDiary,validDiaryYear,validDiaryConfirmation,diaryToday} from "../src/agenda-class-diary.js";
const url=process.env.AGENDA_TEST_DATABASE_URL;
test("Fluxos autenticados da Agenda em PostgreSQL isolado",{skip:!url},async(t)=>{
 assert.equal(new URL(url).hostname,"127.0.0.1","A homologação só pode utilizar banco local descartável");
 assert.equal(new URL(url).pathname,"/agenda_test");
 const {Client,types}=await import("pg");types.setTypeParser(1082,x=>x);
 const db=new Client({connectionString:url});await db.connect();t.after(()=>db.end());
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
 await db.query(await readFile(new URL("../migrations/anna-storage.sql",import.meta.url),"utf8"));
 await db.query(await readFile(new URL("../migrations/agenda-reviewer-profile.sql",import.meta.url),"utf8"));
 const [a,b,teacher,other,manager,printer,foreign,revoked,module,assignment]=Array.from({length:10},()=>randomUUID());
 const q=(sql,...p)=>db.query(sql,p);
 await q("INSERT INTO institutions(id,name,slug) VALUES ($1,'Escola fictícia A','e2e-a'),($2,'Escola fictícia B','e2e-b')",a,b);
 await q("INSERT INTO modules(id,code,name,status) VALUES ($1,'agenda','Agenda','available')",module);
 for(const inst of [a,b])await q("INSERT INTO institution_modules(institution_id,module_id) VALUES($1,$2)",inst,module);
 for(const [id,role,inst] of [[teacher,"teacher",a],[other,"teacher",a],[manager,"manager",a],[printer,"technician",a],[foreign,"manager",b],[revoked,"teacher",a]]){
   await q("INSERT INTO app_users(id,display_name,email) VALUES($1,$2,$3)",id,role,id+"@example.invalid");
   await q("INSERT INTO memberships(institution_id,user_id,role) VALUES($1,$2,$3)",inst,id,role);
   await q("INSERT INTO user_module_permissions(institution_id,user_id,module_id,enabled) VALUES($1,$2,$3,$4)",inst,id,module,id!==revoked);
 }
 await q("INSERT INTO agenda_teaching_assignments(id,institution_id,teacher_user_id,academic_year,grade,classroom,subject) VALUES($1,$2,$3,2026,'5º','A','Ciências')",assignment,a,teacher);
 const {privateKey,publicKey}=generateKeyPairSync("ed25519"),key={...publicKey.export({format:"jwk"}),kid:"e2e-key",alg:"EdDSA",use:"sig"};
 const issuer="https://agenda-test.invalid",jwks=issuer+"/jwks",oldFetch=globalThis.fetch;
 let aiCalls=0,aiCorrupt=false,mailCalls=0,mailReject=false,mailMissingReceipt=false;const mailPayloads=[];
 globalThis.fetch=async(input,options)=>{if(String(input)==="https://api.groq.com/openai/v1/chat/completions"){
  aiCalls++;const original=JSON.parse(JSON.parse(options.body).messages[1].content);
  if(aiCorrupt){const k=Object.keys(original)[0];original[k]+=" 999";}
  return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(original)}}]})};
 }if(String(input)==="https://api.resend.com/emails"){mailCalls++;const payload=JSON.parse(options.body);assert.equal(payload.to.length,1);assert.ok(payload.to[0].endsWith("@example.invalid"));mailPayloads.push({payload,idempotency:options.headers["Idempotency-Key"]});return mailReject?{ok:false,status:429,json:async()=>({error:"synthetic"})}:{ok:true,json:async()=>(mailMissingReceipt?{}:{id:"synthetic-resend"})}}assert.equal(String(input),jwks,"Bloqueia chamadas externas no teste");return {url:jwks,ok:true,json:async()=>({keys:[key]})}};
 t.after(()=>{globalThis.fetch=oldFetch});
 const enc=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
 const jwt=id=>{const now=Math.floor(Date.now()/1000),data=enc({alg:"EdDSA",kid:key.kid})+"."+enc({iss:issuer,sub:id,iat:now,exp:now+300});return data+"."+sign(null,Buffer.from(data),privateKey).toString("base64url")};
 const env={DATABASE_URL:"test-only",AUTH_ISSUER:issuer,AUTH_JWKS_URL:jwks};
 const adapter=()=>async(parts,...values)=>(await db.query(parts.reduce((s,p,i)=>s+(i?"$"+i:"")+p,""),values)).rows;
 const call=async(actor,path="",method="GET",body,expected=200,inst=a,extra={})=>{
   const u=new URL("https://worker.invalid/v1/agenda/study-guides"+path);u.searchParams.set("institution_id",inst);for(const [k,v] of Object.entries(extra))u.searchParams.set(k,v);
   const r=await handleStudyGuides(new Request(u,{method,headers:{Authorization:"Bearer "+jwt(actor),"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})}),env,{},u,adapter);
   const result=await r.json();assert.equal(r.status,expected,method+" "+path+" "+JSON.stringify(result));return result;
 };
 // Central de gestão: escopo organizacional exato, sem consulta de identidade externa.
 const [adminA,adminB,masterUser,unit]=Array.from({length:4},()=>randomUUID());
 for(const [id,inst] of [[adminA,a],[adminB,b]]){
  await q("INSERT INTO app_users(id,display_name,email) VALUES($1,'Admin fictício',$2)",id,id+"@example.invalid");
  await q("INSERT INTO memberships(institution_id,user_id,role) VALUES($1,$2,'institution_admin')",inst,id);
 }
 await q("INSERT INTO app_users(id,display_name,email) VALUES($1,'Master fictício',$2)",masterUser,masterUser+"@example.invalid");
 await q("INSERT INTO platform_admins(user_id) VALUES($1)",masterUser);
 await q("INSERT INTO institutions(id,name,slug,parent_institution_id,organization_kind) VALUES($1,'Unidade fictícia','e2e-unit',$2,'branch')",unit,a);
 // Administração Agenda: o mesmo escopo efetivo do portal, sem permissão por função apenas.
 const people=async(actor,inst,expected,body)=>{
  const u=new URL("https://worker.invalid/v1/agenda/people");u.searchParams.set("institution_id",inst);
  const r=await handleAgendaPeople(new Request(u,{method:body?"PUT":"GET",headers:{Authorization:"Bearer "+jwt(actor),"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})}),env,{},u,adapter);
  const d=await r.json();assert.equal(r.status,expected,JSON.stringify(d));return d;
 };
 assert.ok((await people(adminA,a,200)).people.some(x=>x.id===teacher));
 await people(adminA,b,403);await people(manager,a,403);await people(teacher,a,403);
 await q("INSERT INTO user_module_permissions(institution_id,user_id,module_id,enabled) VALUES($1,$2,$3,false)",a,adminA,module);
 await people(adminA,a,403);await people(adminA,a,403,{email:teacher+"@example.invalid",role:"teacher",enabled:false});
 await call(adminA,"","GET",undefined,403);
 await q("DELETE FROM user_module_permissions WHERE institution_id=$1 AND user_id=$2 AND module_id=$3",a,adminA,module);
 await people(masterUser,a,200);await people(masterUser,a,403,{email:masterUser+"@example.invalid",role:"teacher",enabled:true});
 const reviewerUser=randomUUID();await q("INSERT INTO app_users(id,email,display_name) VALUES($1,$2,'Revisor fictício')",reviewerUser,reviewerUser+"@example.invalid");
 await people(adminA,a,404,{email:reviewerUser+"@example.invalid",role:"reviewer",enabled:true});
 await people(masterUser,a,200,{email:reviewerUser+"@example.invalid",role:"reviewer",enabled:true});
 assert.equal((await people(adminA,a,200)).people.find(x=>x.id===reviewerUser).role,"reviewer");
 assert.equal((await q("SELECT role FROM memberships WHERE institution_id=$1 AND user_id=$2",a,reviewerUser)).rows[0].role,"technician");
 await call(reviewerUser,"/reviewer","GET",null,200);
 await call(reviewerUser,"/operations-status","GET",null,403);
 await call(adminA,"/operations-status","GET",null,200);
 await call(adminA,"/operations-status","POST",{action:"ai-test",confirm:true},403);
 await call(masterUser,"/operations-status","POST",{action:"resend-test",confirm:true},503);assert.equal(mailCalls,0);
 for(const path of ["","/assignments","/daily-entries","/class-diary","/print-jobs","/editorial-distribution","/editorial-inbox","/pending-tasks","/archive-year","/communications"])await call(reviewerUser,path,"GET",null,403);
 await call(reviewerUser,"/reviewer","GET",null,403,b);
 await call(teacher,"/reviewer","GET",null,403);
 await call(printer,"/reviewer","GET",null,403);
 await people(masterUser,a,409,{email:teacher+"@example.invalid",role:"reviewer",enabled:true});

 assert.deepEqual((await call(teacher,"/my-assignments")).assignments.map(x=>x.id),[assignment]);
 assert.deepEqual((await call(other,"/my-assignments")).assignments,[]);
 await call(teacher,"/my-assignments","GET",undefined,403,b);
 await call(manager,"/my-assignments","GET",undefined,403);
 await call(printer,"/my-assignments","GET",undefined,403);
 await call(revoked,"/my-assignments","GET",undefined,403);
 const org=async(id,inst,body,expected=200)=>{
  const u=new URL("https://worker.invalid/v1/admin/organization-users");if(inst)u.searchParams.set("institution_id",inst);
  const r=await handleOrganizationUsers(new Request(u,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+jwt(id),"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})}),env,{},u,adapter);
  const d=await r.json();assert.equal(r.status,expected,JSON.stringify(d));return d
 };
 assert.deepEqual((await org(adminA,null)).institutions.map(x=>x.id),[a]);
 assert.equal((await org(masterUser,null)).institutions.length,3);
 assert.equal((await org(teacher,null)).institutions.length,0);
 await org(adminA,b,null,403);await org(adminA,unit,null,403);await org(manager,a,null,403);
 const row={name:"Pessoa fictícia",email:"novo@example.invalid",role:"teacher",department:"Ensino",job_title:"Professor"};
 const existing={...row,email:teacher+"@example.invalid"};
 const external={...row,email:foreign+"@example.invalid"};
 const conflict={...existing,role:"manager"};
 assert.equal((await org(adminA,a,{action:"preview",rows:[existing]})).rows[0].result,"linked");
 assert.equal((await org(adminA,a,{action:"preview",rows:[external]})).rows[0].result,"new_request");
 assert.equal((await org(adminA,a,{action:"preview",rows:[conflict]})).rows[0].result,"conflict");
 await org(adminA,a,{action:"import",confirmed:true,rows:[row,conflict]},409);
 assert.equal((await org(adminA,a)).pending.length,0);
 await org(adminA,a,{action:"import",rows:[row]},400);
 await org(adminA,a,{action:"import",confirmed:true,rows:[row,{...row,email:"NOVO@example.invalid"}]},400);
 await org(adminA,a,{action:"import",confirmed:true,rows:[{...row,role:"institution_admin"}]},400);
 const queued=await org(adminA,a,{action:"import",confirmed:true,rows:[row,existing,external]},201);
 assert.equal(queued.created,2);assert.equal(queued.skipped,1);
 const repeatIntake=await org(adminA,a,{action:"import",confirmed:true,rows:[row]},201);assert.equal(repeatIntake.created,0);
 await org(adminA,a,{action:"import",confirmed:true,rows:[{...row,role:"manager"}]},409);
 assert.equal((await org(adminB,b)).pending.length,0);
 assert.equal((await q("SELECT count(*)::int AS n FROM app_users WHERE email=$1",row.email)).rows[0].n,0);
 assert.equal((await q("SELECT count(*)::int AS n FROM memberships WHERE institution_id=$1 AND user_id=$2",a,foreign)).rows[0].n,0);
 assert.equal((await q("SELECT actor_id FROM organization_user_import_batches WHERE id=$1",queued.batch_id)).rows[0].actor_id,adminA);
 assert.equal((await org(adminA,a)).pending.length,2);
 {
 const requests=(await org(adminA,a)).pending;
 const newRequest=requests.find(x=>x.email===row.email),foreignRequest=requests.find(x=>x.email===external.email);
 const inviteCall=async(actor,inst,body,expected=200,adminRoute=true)=>{
  const u=new URL("https://worker.invalid/v1/"+(adminRoute?"admin/organization-invitations":"organization-invitation"));if(inst)u.searchParams.set("institution_id",inst);
  const req=new Request(u,{method:"POST",headers:{"Content-Type":"application/json",...(actor?{Authorization:"Bearer "+jwt(actor)}:{})},body:JSON.stringify(body)});
  const r=await handleOrganizationInvites(req,env,{},u,adapter);const d=await r.json();assert.equal(r.status,expected,JSON.stringify(d));return d;
 };
 const issueBody={action:"issue",request_id:newRequest.id,confirmed:true};
 await inviteCall(adminB,a,issueBody,403);
 await inviteCall(adminA,b,issueBody,403);
 await inviteCall(adminA,a,{...issueBody,confirmed:false},400);
 const first=await inviteCall(adminA,a,issueBody),oldToken=new URL(first.link).hash.slice(1);
 assert.equal((await inviteCall(null,null,{action:"inspect",token:oldToken},200,false)).invitation.email,row.email);
 const renewed=await inviteCall(adminA,a,issueBody),newToken=new URL(renewed.link).hash.slice(1);
 assert.notEqual(oldToken,newToken);
 await inviteCall(null,null,{action:"inspect",token:oldToken},409,false);
 const newUser=randomUUID();await q('INSERT INTO neon_auth."user"(id,email,"emailVerified") VALUES($1,$2,false)',newUser,row.email);
 await inviteCall(null,null,{action:"accept",token:newToken},401,false);
 await inviteCall(newUser,null,{action:"accept",token:newToken},403,false);
 await q('UPDATE neon_auth."user" SET "emailVerified"=true WHERE id=$1',newUser);
 await inviteCall(other,null,{action:"accept",token:newToken},403,false);
 await inviteCall(adminA,a,{action:"revoke",request_id:newRequest.id,confirmed:true});
 await inviteCall(newUser,null,{action:"accept",token:newToken},409,false);
 const expired=await inviteCall(adminA,a,issueBody),expiredToken=new URL(expired.link).hash.slice(1);
 await q("UPDATE organization_user_invites SET expires_at=now()-interval '1 minute' WHERE request_id=$1",newRequest.id);
 await inviteCall(newUser,null,{action:"accept",token:expiredToken},409,false);
 const finalInvite=await inviteCall(adminA,a,issueBody),finalToken=new URL(finalInvite.link).hash.slice(1);
 assert.equal((await q("SELECT token_hash FROM organization_user_invites WHERE request_id=$1",newRequest.id)).rows[0].token_hash,await inviteHash(finalToken));
 await inviteCall(newUser,null,{action:"accept",token:finalToken},200,false);
 await inviteCall(newUser,null,{action:"accept",token:finalToken},409,false);
 assert.equal((await q("SELECT role FROM memberships WHERE institution_id=$1 AND user_id=$2",a,newUser)).rows[0].role,"teacher");
 assert.equal((await q("SELECT count(*)::int AS n FROM user_module_permissions WHERE user_id=$1",newUser)).rows[0].n,0);
 const existingInvite=await inviteCall(adminA,a,{action:"issue",request_id:foreignRequest.id,confirmed:true});
 await q('INSERT INTO neon_auth."user"(id,email,"emailVerified") VALUES($1,$2,true)',foreign,external.email);
 await inviteCall(foreign,null,{action:"accept",token:new URL(existingInvite.link).hash.slice(1)},200,false);
 assert.equal((await q("SELECT count(*)::int AS n FROM memberships WHERE user_id=$1",foreign)).rows[0].n,2);
 assert.equal((await q("SELECT role FROM memberships WHERE institution_id=$1 AND user_id=$2",b,foreign)).rows[0].role,"manager");
 assert.equal((await org(adminA,a)).pending.length,0);
 assert.equal((await q("SELECT count(*)::int AS n FROM organization_user_invite_events WHERE action='accepted'")).rows[0].n,2);
 // P4: metadados do convite, edição isolada, controle de versão e bloqueio de elevação.
 const peopleA=(await org(adminA,a)).people,profile=peopleA.find(p=>p.id===newUser);
 assert.equal(profile.department,"Ensino");assert.equal(profile.job_title,"Professor");assert.equal(profile.revision,1);
 assert.equal(profile.can_edit,true);assert.equal(profile.role_change_available,true);
 const edit={action:"edit_membership",user_id:newUser,expected_role:"teacher",revision:1,role:"teacher",department:"Ciências",job_title:"Docente",reason:"Atualização institucional",confirmed:true};
 await org(adminB,a,edit,403);
 await org(adminA,b,edit,403);
 await org(manager,a,edit,403);
 await org(adminA,a,{...edit,confirmed:false},400);
 await org(adminA,a,{...edit,role:"institution_admin"},400);
 await org(adminA,a,{...edit,user_id:adminA},403);
 await org(adminA,a,{...edit,user_id:adminB},404);
 assert.equal((await org(adminA,a,edit)).revision,2);
 await org(adminA,a,edit,409);
 const changed=await org(adminA,a,{...edit,revision:2,role:"manager",job_title:"Coordenador",reason:"Mudança de função"});
 assert.equal(changed.role_changed,true);assert.equal(changed.revision,3);
 assert.equal((await q("SELECT role FROM memberships WHERE institution_id=$1 AND user_id=$2",a,newUser)).rows[0].role,"manager");
 assert.equal((await q("SELECT count(*)::int AS n FROM user_module_permissions WHERE user_id=$1",newUser)).rows[0].n,0);
 await org(adminA,a,{...edit,user_id:teacher,revision:0,role:"manager"},409);
 await org(adminA,a,{...edit,user_id:teacher,revision:0,role:"teacher"});
 assert.equal((await org(adminA,a)).people.find(p=>p.id===teacher).role_change_available,false);
 await org(adminA,a,{...edit,user_id:foreign,revision:1,department:"Unidade A"});
 assert.equal((await org(adminB,b)).people.find(p=>p.id===foreign).department,"");
 assert.equal((await org(adminB,b)).people.find(p=>p.id===foreign).role,"manager");
 assert.equal((await q("SELECT display_name FROM app_users WHERE id=$1",newUser)).rows[0].display_name,row.name);
 assert.equal((await q("SELECT count(*)::int AS n FROM organization_membership_events WHERE institution_id=$1 AND user_id=$2",a,newUser)).rows[0].n,3);
 const audit=(await q("SELECT before_state,after_state,reason,actor_id FROM organization_membership_events WHERE institution_id=$1 AND user_id=$2 AND action='role_changed'",a,newUser)).rows[0];
 assert.equal(audit.before_state.role,"teacher");assert.equal(audit.after_state.role,"manager");assert.equal(audit.actor_id,adminA);
 await q("UPDATE memberships SET active=false WHERE institution_id=$1 AND user_id=$2",a,newUser);
 await org(adminA,a,{...edit,expected_role:"manager",revision:3,role:"manager"},409);
 assert.equal((await org(adminA,a)).people.find(p=>p.id===newUser).can_edit,false);

 }


 {
 // P5: isolated branch, manual and commercial entitlements, atomic changes.
 const [personA,personB,unitAdmin,otherModule,blockedModule,plannedModule,deskModule]=Array.from({length:7},()=>randomUUID());
 for(const [id,role] of [[personA,"teacher"],[personB,"manager"],[unitAdmin,"institution_admin"]]){
  await q("INSERT INTO app_users(id,email,display_name) VALUES($1,$2,$3)",id,id+"@example.invalid",role);
  await q("INSERT INTO memberships(institution_id,user_id,role) VALUES($1,$2,$3)",unit,id,role);
 }
 for(const [id,code,status] of [[otherModule,"test-labpc","available"],[blockedModule,"test-blocked","available"],[plannedModule,"test-planned","planned"],[deskModule,"service-desk","available"]])
  await q("INSERT INTO modules(id,code,name,status) VALUES($1,$2,$2,$3)",id,code,status);
 await q("INSERT INTO institution_modules(institution_id,module_id) VALUES($1,$2),($1,$3),($1,$4),($1,$5),($6,$4),($6,$5)",unit,module,blockedModule,plannedModule,deskModule,a);
 await q("INSERT INTO business.test_commercial_rights VALUES($1,$2,true),($3,$2,true)",unit,otherModule,a);
 // A autorização do pai pode vir do Business, sem duplicar concessões manuais.
 await q("UPDATE institution_modules SET enabled=false WHERE institution_id=$1 AND module_id=$2",a,module);
 await q("INSERT INTO business.test_commercial_rights VALUES($1,$2,true)",a,module);
 await people(unitAdmin,unit,200);
 await call(unitAdmin,"","GET",null,200,unit);
 await q("DELETE FROM business.test_commercial_rights WHERE institution_id=$1 AND module_id=$2",a,module);
 await people(unitAdmin,unit,403);await call(unitAdmin,"","GET",null,403,unit);
 await q("UPDATE institution_modules SET enabled=true WHERE institution_id=$1 AND module_id=$2",a,module);
 const catalog=(await org(unitAdmin,unit)).modules;
 assert.equal(catalog.find(m=>m.module_id===module).can_grant,true);
 assert.equal(catalog.find(m=>m.module_id===otherModule).can_grant,true);
 assert.equal(catalog.find(m=>m.module_id===blockedModule).can_grant,false);
 assert.equal(catalog.find(m=>m.module_id===plannedModule).can_grant,false);
 assert.equal(catalog.find(m=>m.module_id===deskModule).supported,true);
 const p={action:"permissions_preview",user_ids:[personA,personB],module_ids:[module,otherModule],enabled:true};
 await org(adminA,unit,p,403);await org(personA,unit,p,403);
 await org(unitAdmin,unit,{...p,user_ids:[personA,foreign]},403);
 await org(unitAdmin,unit,{...p,user_ids:[unitAdmin]},403);
 await org(unitAdmin,unit,{...p,user_ids:[personA,personA]},400);
 await org(unitAdmin,unit,{...p,module_ids:[module,blockedModule]},403);
 await org(unitAdmin,unit,{...p,module_ids:[plannedModule]},403);
 const deskPreview=await org(unitAdmin,unit,{...p,module_ids:[deskModule],enabled:true});assert.equal(deskPreview.changed,2);
 const preview=await org(unitAdmin,unit,p);
 assert.equal(preview.changed,4);assert.equal(preview.requested,4);
 assert.equal((await q("SELECT count(*)::int AS n FROM user_module_permissions WHERE institution_id=$1",unit)).rows[0].n,0);
 const apply={...p,action:"permissions_apply",snapshot:preview.snapshot,reason:"Implantação autorizada",confirmed:true};
 await org(unitAdmin,unit,{...apply,confirmed:false},400);
 await q("UPDATE memberships SET active=false WHERE institution_id=$1 AND user_id=$2",unit,personB);
 await org(unitAdmin,unit,apply,403);
 await q("UPDATE memberships SET active=true WHERE institution_id=$1 AND user_id=$2",unit,personB);
 const saved=await org(unitAdmin,unit,apply);assert.equal(saved.changed,4);
 assert.equal((await q("SELECT count(*)::int AS n FROM user_module_permissions WHERE institution_id=$1 AND enabled",unit)).rows[0].n,4);
 assert.equal((await call(personA,"","GET",null,200,unit)).guides.length,0);
 await org(unitAdmin,unit,apply,409);
 const noop=await org(unitAdmin,unit,p);assert.equal(noop.changed,0);
 assert.equal((await org(unitAdmin,unit,{...apply,snapshot:noop.snapshot})).changed,0);
 const auditBatch=(await q("SELECT * FROM organization_permission_batches WHERE id=$1",saved.batch_id)).rows[0];
 assert.equal(auditBatch.actor_id,unitAdmin);assert.equal(auditBatch.institution_id,unit);assert.equal(auditBatch.changes.length,4);assert.equal(auditBatch.changes[0].enabled,false);
 // Commercial rights removed: grants denied, revocations remain available.
 await q("UPDATE business.test_commercial_rights SET enabled=false WHERE institution_id=$1 AND module_id=$2",a,otherModule);
 await org(unitAdmin,unit,p,403);
 const revoke={...p,enabled:false},rev=await org(unitAdmin,unit,revoke);
 assert.equal(rev.changed,4);
 const revokedBatch=await org(unitAdmin,unit,{...revoke,action:"permissions_apply",snapshot:rev.snapshot,confirmed:true,reason:"Revogação autorizada"});
 assert.equal(revokedBatch.changed,4);
 await call(personA,"","GET",null,403,unit);
 assert.equal((await q("SELECT count(*)::int AS n FROM organization_permission_batches WHERE institution_id=$1",unit)).rows[0].n,2);
 assert.equal((await q("SELECT enabled FROM user_module_permissions WHERE institution_id=$1 AND user_id=$2 AND module_id=$3",a,teacher,module)).rows[0].enabled,true);
 }

 {
 // P6: independent lifecycle fixture, with a second institution and active teaching assignment.
 const [la,lb,ladmin,lteacher,lmanager,lassignment]=Array.from({length:6},()=>randomUUID());
 await q("INSERT INTO institutions(id,name,slug) VALUES($1,'Escola P6 A','p6-a'),($2,'Escola P6 B','p6-b')",la,lb);
 for(const inst of [la,lb])await q("INSERT INTO institution_modules(institution_id,module_id) VALUES($1,$2)",inst,module);
 for(const [id,role,inst] of [[ladmin,"institution_admin",la],[lteacher,"teacher",la],[lteacher,"teacher",lb],[lmanager,"manager",la]]){
  await q("INSERT INTO app_users(id,email,display_name) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING",id,id+"@example.invalid",role);
  await q("INSERT INTO memberships(institution_id,user_id,role) VALUES($1,$2,$3)",inst,id,role);
  if(role!=="institution_admin")await q("INSERT INTO user_module_permissions(institution_id,user_id,module_id,enabled) VALUES($1,$2,$3,true)",inst,id,module);
 }
 await q("INSERT INTO agenda_teaching_assignments(id,institution_id,teacher_user_id,academic_year,grade,classroom,subject) VALUES($1,$2,$3,2027,'5º','A','Ciências')",lassignment,la,lteacher);
 const p={action:"lifecycle_preview",user_ids:[lteacher,lmanager],operation:"suspend"};
 await org(adminA,la,p,403);await org(lteacher,la,p,403);
 await org(ladmin,la,{...p,user_ids:[lteacher,foreign]},403);
 await org(ladmin,la,{...p,user_ids:[ladmin]},403);
 await org(ladmin,la,{...p,user_ids:[lteacher,lteacher]},400);
 const preview=await org(ladmin,la,p);
 assert.equal(preview.requested,2);assert.equal(preview.revoked_permissions,2);assert.equal(preview.snapshot.find(x=>x.user_id===lteacher).assignments,1);
 const apply={...p,action:"lifecycle_apply",snapshot:preview.snapshot,confirmed:true,reason:"Suspensão autorizada"};
 await org(ladmin,la,{...apply,confirmed:false},400);
 await q("UPDATE user_module_permissions SET updated_at=now()+interval '1 second' WHERE institution_id=$1 AND user_id=$2",la,lteacher);
 await org(ladmin,la,apply,409);
 assert.equal((await q("SELECT count(*)::int AS n FROM memberships WHERE institution_id=$1 AND active",la)).rows[0].n,3);
 const fresh=await org(ladmin,la,p);
 const saved=await org(ladmin,la,{...apply,snapshot:fresh.snapshot});assert.equal(saved.changed,2);assert.equal(saved.revoked_permissions,2);
 await call(lteacher,"","GET",null,403,la);await call(lteacher,"","GET",null,200,lb);
 assert.equal((await q("SELECT count(*)::int AS n FROM app_users WHERE id=$1",lteacher)).rows[0].n,1);
 assert.equal((await q("SELECT active FROM agenda_teaching_assignments WHERE id=$1",lassignment)).rows[0].active,true);
 assert.equal((await org(ladmin,la)).people.find(x=>x.id===lteacher).lifecycle_state,"suspended");
 await assert.rejects(q("UPDATE memberships SET active=true WHERE institution_id=$1 AND user_id=$2",la,lteacher),{code:"P7511"});
 await assert.rejects(q("UPDATE user_module_permissions SET enabled=true WHERE institution_id=$1 AND user_id=$2",la,lteacher),{code:"P7511"});
 const change=async(operation,users,expected=200)=>{const body={action:"lifecycle_preview",user_ids:users,operation},d=await org(ladmin,la,body,expected);if(expected!==200)return d;return org(ladmin,la,{...body,action:"lifecycle_apply",snapshot:d.snapshot,confirmed:true,reason:"Operação autorizada"})};
 await change("reactivate",[lteacher]);
 assert.equal((await org(ladmin,la)).people.find(x=>x.id===lteacher).lifecycle_state,"active");
 await call(lteacher,"","GET",null,403,la);
 await call(lteacher,"","GET",null,200,lb);
 await change("terminate",[lteacher,lmanager]);
 assert.equal((await org(ladmin,la)).people.find(x=>x.id===lteacher).lifecycle_state,"terminated");
 await change("reactivate",[lteacher],409);
 await change("reintegrate",[lteacher]);
 await call(lteacher,"","GET",null,403,la);
 const pp={action:"permissions_preview",user_ids:[lteacher],module_ids:[module],enabled:true},pv=await org(ladmin,la,pp);
 await org(ladmin,la,{...pp,action:"permissions_apply",snapshot:pv.snapshot,confirmed:true,reason:"Nova concessão"});
 await call(lteacher,"","GET",null,200,la);
 assert.equal((await q("SELECT count(*)::int AS n FROM organization_lifecycle_batches WHERE institution_id=$1",la)).rows[0].n,4);
 const audit=(await q("SELECT * FROM organization_lifecycle_batches WHERE id=$1",saved.batch_id)).rows[0];assert.equal(audit.actor_id,ladmin);assert.equal(audit.changes.length,2);
 }

 {
 const row={email:teacher+"@example.invalid",academic_year:2027,grade:"5º ano",classroom:"B",subject:"Ciências"};
 const preview={action:"preview",rows:[row]};
 await call(teacher,"/assignment-import","POST",preview,403);
 await call(foreign,"/assignment-import","POST",preview,403);
 await call(manager,"/assignment-import","POST",{...preview,rows:[row,{...row,subject:"ciências"}]},400);
 await call(manager,"/assignment-import","POST",{...preview,rows:[{...row,academic_year:2026}]},400);
 const bad=await call(manager,"/assignment-import","POST",{...preview,rows:[row,{...row,email:revoked+"@example.invalid"},{...row,email:foreign+"@example.invalid"}]});
 assert.equal(bad.new_count,1);assert.equal(bad.blocked_count,2);
 await call(manager,"/assignment-import","POST",{action:"import",rows:[row,{...row,email:revoked+"@example.invalid"},{...row,email:foreign+"@example.invalid"}],snapshot:bad.rows,confirmed:true},409);
 assert.equal((await q("SELECT count(*)::int AS n FROM agenda_teaching_assignments WHERE institution_id=$1 AND academic_year=2027",a)).rows[0].n,0);
 const pv=await call(manager,"/assignment-import","POST",preview);
 assert.equal(pv.new_count,1);
 const apply={action:"import",rows:[row],snapshot:pv.rows,confirmed:true};
 await call(manager,"/assignment-import","POST",{...apply,confirmed:false},400);
 await q("UPDATE user_module_permissions SET enabled=false WHERE institution_id=$1 AND user_id=$2 AND module_id=$3",a,teacher,module);
 await call(manager,"/assignment-import","POST",apply,409);
 await q("UPDATE user_module_permissions SET enabled=true WHERE institution_id=$1 AND user_id=$2 AND module_id=$3",a,teacher,module);
 const saved=await call(manager,"/assignment-import","POST",apply,201);
 assert.equal(saved.created,1);assert.equal(saved.skipped,0);
 const inserted=(await q("SELECT id,active FROM agenda_teaching_assignments WHERE institution_id=$1 AND academic_year=2027 AND classroom='B'",a)).rows[0];
 assert.equal(inserted.active,true);
 const existing=await call(manager,"/assignment-import","POST",{action:"preview",rows:[{...row,subject:"ciências"}]});
 assert.equal(existing.existing_count,1);
 const idem=await call(manager,"/assignment-import","POST",{action:"import",rows:[{...row,subject:"ciências"}],snapshot:existing.rows,confirmed:true},201);
 assert.equal(idem.created,0);
 await q("UPDATE agenda_teaching_assignments SET active=false WHERE id=$1",inserted.id);
 const inactive=await call(manager,"/assignment-import","POST",preview);
 assert.equal(inactive.rows[0].result,"inactive");
 await call(manager,"/assignment-import","POST",{...apply,snapshot:inactive.rows},409);
 assert.equal((await q("SELECT active FROM agenda_teaching_assignments WHERE id=$1",inserted.id)).rows[0].active,false);
 const audit=(await q("SELECT * FROM agenda_assignment_import_batches WHERE id=$1",saved.batch_id)).rows[0];assert.equal(audit.actor_id,manager);assert.deepEqual(audit.assignment_ids,[inserted.id]);
 }

 {
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Fortaleza",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const auditCall=async(id,inst,params={},expected=200)=>{
  const u=new URL("https://worker.invalid/v1/admin/organization-audit");u.searchParams.set("institution_id",inst);u.searchParams.set("from",today);u.searchParams.set("to",today);for(const [k,v] of Object.entries(params))u.searchParams.set(k,v);
  const req=new Request(u,{headers:id?{Authorization:"Bearer "+jwt(id)}:{}});const r=await handleOrganizationAudit(req,env,{},u,adapter);const d=await r.json();assert.equal(r.status,expected,JSON.stringify(d));return d;
 };
 await auditCall(null,a,{},401);await auditCall(teacher,a,{},403);await auditCall(adminA,b,{},403);await auditCall(manager,a,{},403);
 await auditCall(adminA,a,{from:"2027-02-30"},400);await auditCall(adminA,a,{category:"unknown"},400);await auditCall(adminA,a,{size:"1000",page:"2"},400);
 const d=await auditCall(adminA,a);
 assert.equal(d.scope,"P0-P7");assert.equal(d.institution.id,a);assert.ok(d.total>0);
 for(const cat of ["intake","invitations","memberships","assignments"])assert.ok(d.events.some(e=>e.category===cat),cat);
 assert.equal(d.current_summary.total,(await q("SELECT count(*)::int AS n FROM memberships WHERE institution_id=$1",a)).rows[0].n);
 const e=d.events.find(e=>e.category==="invitations");
 const detail=await auditCall(adminA,a,{event_id:e.id,category:e.category});
 assert.equal(detail.event.id,e.id);assert.ok(detail.event.detail.email);assert.ok(!JSON.stringify(detail).includes("token_hash"));
 await auditCall(adminB,b,{event_id:e.id,category:e.category},404);
 const filtered=await auditCall(adminA,a,{category:"invitations",actor_id:adminA});
 assert.ok(filtered.events.length>0);assert.ok(filtered.events.every(x=>x.category==="invitations"&&x.actor_id===adminA));
 const empty=await auditCall(adminA,a,{page:"9999"});assert.equal(empty.events.length,0);assert.equal(empty.total,d.total);
 const full=await auditCall(adminA,a,{size:"1000"});assert.equal(full.events.length,full.total);
 const emptyFilter=await auditCall(adminA,a,{from:"2000-01-01",to:"2000-01-01"});assert.equal(emptyFilter.total,0);assert.equal(emptyFilter.current_summary.total,d.current_summary.total);
 const auditMaster=await auditCall(masterUser,a);assert.equal(auditMaster.total,d.total);
 }

 {
 // P9: one professional travels through all stages, retaining a second institution.
 const [person,school,unitAdmin]=Array.from({length:3},()=>randomUUID()),login=person+"@example.invalid";
 await q("INSERT INTO institutions(id,name,slug) VALUES($1,'Escola integrada','p9-integrada')",school);
 await q("INSERT INTO institution_modules(institution_id,module_id) VALUES($1,$2)",school,module);
 await q("INSERT INTO app_users(id,email,display_name) VALUES($1,$2,'Administrador P9')",unitAdmin,unitAdmin+"@example.invalid");
 await q("INSERT INTO memberships(institution_id,user_id,role) VALUES($1,$2,'institution_admin')",school,unitAdmin);
 const row={email:login,name:"Docente integrado",role:"teacher",department:"Ensino",job_title:"Professor"};
 const pv=await org(unitAdmin,school,{action:"preview",rows:[row]});assert.equal(pv.rows[0].result,"new_request");
 const intake=await org(unitAdmin,school,{action:"import",rows:[row],confirmed:true},201);assert.equal(intake.created,1);
 const pending=(await org(unitAdmin,school)).pending[0];
 const invite=async(actor,body,adminRoute,expected=200)=>{
  const u=new URL("https://worker.invalid/v1/"+(adminRoute?"admin/organization-invitations":"organization-invitation"));if(adminRoute)u.searchParams.set("institution_id",school);
  const r=await handleOrganizationInvites(new Request(u,{method:"POST",headers:{"Content-Type":"application/json",...(actor?{Authorization:"Bearer "+jwt(actor)}:{})},body:JSON.stringify(body)}),env,{},u,adapter);
  const d=await r.json();assert.equal(r.status,expected,JSON.stringify(d));return d;
 };
 const issued=await invite(unitAdmin,{action:"issue",request_id:pending.id,confirmed:true},true),secret=new URL(issued.link).hash.slice(1);
 await q('INSERT INTO neon_auth."user"(id,email,"emailVerified") VALUES($1,$2,true)',person,login);
 await invite(person,{action:"accept",token:secret},false);
 await call(person,"","GET",null,403,school);
 const profile=(await org(unitAdmin,school)).people.find(x=>x.id===person);
 assert.equal(profile.department,"Ensino");assert.equal(profile.role,"teacher");
 await org(unitAdmin,school,{action:"edit_membership",user_id:person,expected_role:"teacher",revision:profile.revision,role:"teacher",department:"Pedagógico",job_title:"Docente",reason:"Revisão de cadastro",confirmed:true});
 const grant=async()=>{const body={action:"permissions_preview",user_ids:[person],module_ids:[module],enabled:true},d=await org(unitAdmin,school,body);return org(unitAdmin,school,{...body,action:"permissions_apply",snapshot:d.snapshot,confirmed:true,reason:"Concessão autorizada"})};
 await grant();await call(person,"","GET",null,200,school);
 // Existing account is independently linked in another school.
 await q("INSERT INTO memberships(institution_id,user_id,role) VALUES($1,$2,'teacher')",b,person);
 await q("INSERT INTO user_module_permissions(institution_id,user_id,module_id,enabled) VALUES($1,$2,$3,true)",b,person,module);
 const ar=[{email:login,academic_year:2027,grade:"5º ano",classroom:"P9",subject:"Ciências"}];
 const ap=await call(unitAdmin,"/assignment-import","POST",{action:"preview",rows:ar},200,school);
 const imported=await call(unitAdmin,"/assignment-import","POST",{action:"import",rows:ar,snapshot:ap.rows,confirmed:true},201,school);
 assert.equal(imported.created,1);
 const assignment=(await q("SELECT id FROM agenda_teaching_assignments WHERE institution_id=$1 AND teacher_user_id=$2",school,person)).rows[0].id;
 const lifecycle=async(operation)=>{const body={action:"lifecycle_preview",user_ids:[person],operation},d=await org(unitAdmin,school,body);return org(unitAdmin,school,{...body,action:"lifecycle_apply",snapshot:d.snapshot,confirmed:true,reason:"Operação integrada"})};
 await lifecycle("suspend");await call(person,"","GET",null,403,school);await call(person,"","GET",null,200,b);
 await lifecycle("reactivate");await call(person,"","GET",null,403,school);await grant();await call(person,"","GET",null,200,school);
 await lifecycle("terminate");await call(person,"","GET",null,403,school);await call(person,"","GET",null,200,b);
 assert.equal((await q("SELECT active FROM agenda_teaching_assignments WHERE id=$1",assignment)).rows[0].active,true);
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Fortaleza",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const u=new URL("https://worker.invalid/v1/admin/organization-audit?"+new URLSearchParams({institution_id:school,from:today,to:today}));
 const res=await handleOrganizationAudit(new Request(u,{headers:{Authorization:"Bearer "+jwt(unitAdmin)}}),env,{},u,adapter);assert.equal(res.status,200);
 const audit=await res.json();assert.deepEqual(new Set(audit.events.map(e=>e.category)),new Set(["intake","invitations","memberships","permissions","lifecycle","assignments"]));
 assert.equal(audit.current_summary.terminated,1);assert.equal(audit.current_summary.active_assignments,1);
 assert.equal((await q("SELECT count(*)::int AS n FROM app_users WHERE id=$1",person)).rows[0].n,1);
 console.log("P9: percurso integrado de cadastro, convite, perfil, acesso, atribuição, suspensão, reativação, desligamento e auditoria.");
 }

 {
 // Storage test: private in-memory R2 contract adapter, real quota functions in Postgres.
 const objects=new Map();let failWrite=false;
 const bucket={head:async k=>objects.get(k)||null,get:async k=>objects.get(k)||null,put:async(k,bytes,opts)=>{if(failWrite)throw Error("provider unavailable");assert.equal(opts.onlyIf.etagDoesNotMatch,"*");if(objects.has(k))return null;const o={size:bytes.length,body:bytes.slice(),customMetadata:opts.customMetadata};objects.set(k,o);return o}};
 const pdf=n=>new TextEncoder().encode("%PDF-1.4\n"+n+"\n%%EOF");
 const storage=async(actor,inst,action,body,expected=200,binding=bucket,id=null)=>{
  const u=new URL("https://worker.invalid/v1/admin/anna-storage");if(inst)u.searchParams.set("institution_id",inst);if(action)u.searchParams.set("action",action);if(id)u.searchParams.set("file_id",id);
  const raw=body instanceof Uint8Array;
  const r=await handleAnnaStorage(new Request(u,{method:body?"POST":"GET",headers:{...(actor?{Authorization:"Bearer "+jwt(actor)}:{}),"Content-Type":raw?"application/pdf":"application/json",...(raw?{"x-file-name":"arquivo.pdf"}:{})},...(body?{body:raw?body:JSON.stringify(body)}:{})}),{...env,ANNA_STORAGE_BUCKET:binding},{},u,adapter);
  assert.equal(r.status,expected,r.status===200&&id?"download":await r.clone().text());
  return id&&r.ok?new Uint8Array(await r.arrayBuffer()):r.json()
 };
 await storage(null,a,null,null,401);
 await storage(teacher,a,null,null,403);
 await storage(adminA,b,null,null,403);
 await storage(adminA,a,"config",{max_bytes:100,confirmed:true},403);
 await storage(masterUser,null,"config",{max_bytes:100,enabled:true,confirmed:true},503,null);
 await storage(masterUser,null,"config",{max_bytes:100,enabled:true,confirmed:true});
 await storage(adminA,a,"upload",pdf("A"),409);
 await storage(masterUser,a,"config",{max_bytes:40,confirmed:true});
 const first=await storage(adminA,a,"upload",pdf("A"),201);
 assert.equal(objects.size,1);
 const same=await storage(adminA,a,"upload",pdf("A"));assert.equal(same.id,first.id);assert.equal(same.duplicate,true);
 assert.equal(objects.size,1);
 assert.deepEqual(await storage(adminA,a,null,null,200,bucket,first.id),pdf("A"));
 await storage(adminB,b,null,null,404,bucket,first.id);
 await storage(adminA,a,"upload",new TextEncoder().encode("not PDF"),400);
 failWrite=true;await storage(adminA,a,"upload",pdf("B"),503);failWrite=false;
 const pending=await storage(adminA,a,null,null);assert.equal(pending.files.filter(x=>x.status==="pending").length,1);
 const second=await storage(adminA,a,"upload",pdf("B"),201);assert.ok(second.id);
 assert.equal(objects.size,2);
 await storage(adminA,a,"upload",pdf("C"),409);
 await storage(masterUser,a,"config",{max_bytes:1,confirmed:true},409);
 const global=await storage(masterUser,null,null,null);assert.equal(Number(global.usage.reserved_bytes),pdf("A").length+pdf("B").length);
 await storage(masterUser,null,"config",{max_bytes:100,enabled:false,confirmed:true});
 await storage(adminA,a,"upload",pdf("A"),503);
 assert.deepEqual(await storage(adminA,a,null,null,200,bucket,first.id),pdf("A"));
 await q("UPDATE anna_storage_operation_months SET reads=1000000 WHERE month=date_trunc('month',now() AT TIME ZONE 'UTC')::date");
 await storage(adminA,a,null,null,429,bucket,first.id);
 console.log("AnnA Storage: cotas, orçamento de operações, bloqueios, duplicidade, recuperação de reserva, download e isolamento validados.");
 }
 const text={classContent:"Experimento fictício",classActivity:"Atividade",homeActivity:"Revisão"};
 await call(revoked,"/daily-entries","GET",null,403);
 await call(foreign,"/daily-entries","GET",null,403);
 assert.equal((await call(foreign,"/daily-entries","GET",null,200,b)).entries.length,0);
 const daily=(await call(teacher,"/daily-entries","POST",{assignment_id:assignment,agenda_date:"2026-11-30",content:text},201)).id;
 assert.equal((await call(other,"/daily-entries")).entries.length,0);
 const brief=await call(teacher,"/daily-entries","GET",null,200,a,{limit:"30",summary:"1"});
 assert.equal(brief.entries[0].id,daily);assert.equal(brief.entries[0].summary_only,true);assert.equal(brief.entries[0].content,undefined);
 const detail=await call(teacher,"/daily-entries","GET",null,200,a,{entry_id:daily,summary:"1"});
 assert.deepEqual(detail.entries[0].content,text);assert.equal((await call(other,"/daily-entries","GET",null,200,a,{entry_id:daily,summary:"1"})).entries.length,0);

 await call(teacher,"/daily-entries","PATCH",{id:daily,action:"submit",content:text});
 await call(manager,"/daily-entries/suggest","POST",{id:daily},503);
 Object.assign(env,{AGENDA_AI_ENABLED:"true",AGENDA_AI_PROVIDER:"groq",AGENDA_AI_API_KEY:"fixture",AGENDA_AI_MODEL:"fixture"});
 await call(teacher,"/daily-entries/suggest","POST",{id:daily},403);
 await call(foreign,"/daily-entries/suggest","POST",{id:daily},404,b);
 assert.equal(aiCalls,0);
 const suggestion=await call(manager,"/daily-entries/suggest","POST",{id:daily});
 assert.deepEqual(suggestion.suggestion,text);assert.equal(suggestion.requires_human_review,true);
 aiCorrupt=true;await call(manager,"/daily-entries/suggest","POST",{id:daily},422);aiCorrupt=false;
 const reviewed=(await call(manager,"/daily-entries","GET",null,200,a,{entry_id:daily})).entries[0];
 assert.equal(reviewed.status,"submitted");assert.deepEqual(reviewed.content,text);assert.equal(reviewed.review_content,null);
 await call(teacher,"/daily-entries","PATCH",{id:daily,action:"approve",content:text},403);
 await call(manager,"/daily-entries","PATCH",{id:daily,action:"return",content:text,note:"Ajustar"});
 assert.equal((await call(teacher,"/pending-tasks")).counts.correction,1);
 await call(teacher,"/daily-entries","PATCH",{id:daily,action:"submit",content:text});
 const queue=await call(reviewerUser,"/reviewer");assert.ok(queue.items.some(x=>x.id===daily&&x.kind==="daily"));
 const reviewItem=await call(reviewerUser,"/reviewer","GET",null,200,a,{kind:"daily",id:daily});
 assert.deepEqual(reviewItem.original,text);
 await call(reviewerUser,"/reviewer","POST",{kind:"daily",id:daily,version:reviewItem.version,action:"suggest",consent:false},400);
 const revision=await call(reviewerUser,"/reviewer","POST",{kind:"daily",id:daily,version:reviewItem.version,action:"suggest",consent:true});
 assert.deepEqual(revision.suggestion,text);
 await call(reviewerUser,"/reviewer","PATCH",{kind:"daily",id:daily,version:"2020-01-01 00:00:00+00",action:"approve",note:"",content:text},409);
 await call(reviewerUser,"/reviewer","PATCH",{kind:"daily",id:daily,version:reviewItem.version,action:"return",note:"",content:text},400);
 await call(reviewerUser,"/reviewer","PATCH",{kind:"daily",id:daily,version:reviewItem.version,action:"return",note:"Devolução testada",content:text});
 assert.equal((await q("SELECT status FROM agenda_daily_entries WHERE id=$1",daily)).rows[0].status,"needs_clarification");
 await call(teacher,"/daily-entries","PATCH",{id:daily,action:"submit",content:text});
 const resubmitted=await call(reviewerUser,"/reviewer","GET",null,200,a,{kind:"daily",id:daily});
 await call(reviewerUser,"/reviewer","PATCH",{kind:"daily",id:daily,version:resubmitted.version,action:"approve",note:"Texto conferido",content:text});
 assert.equal((await q("SELECT reviewer_id FROM agenda_daily_entries WHERE id=$1",daily)).rows[0].reviewer_id,reviewerUser);
 await call(reviewerUser,"/reviewer","PATCH",{kind:"daily",id:daily,version:reviewItem.version,action:"approve",note:"",content:text},409);

 const missingAssignment=randomUUID();
 await q("INSERT INTO agenda_teaching_assignments(id,institution_id,teacher_user_id,academic_year,grade,classroom,subject) VALUES($1,$2,$3,2026,'5º','A','Artes')",missingAssignment,a,other);
 const compiled=await call(manager,"/daily-entries/compile","GET",null,200,a,{day:"2026-11-30",grade:"5º",classroom:"A"});assert.equal(compiled.entries.length,1);assert.equal(compiled.pending,0);assert.deepEqual(compiled.missing_subjects,["Artes"]);
 await q("DELETE FROM agenda_teaching_assignments WHERE id=$1",missingAssignment);
 const payload={grade:"5º",classroom:"A",day:"2026-11-30",entry_ids:[daily],copies:3};
 await call(printer,"/print-jobs","POST",payload,403);
 const job=(await call(manager,"/print-jobs","POST",payload,201)).id;
 await call(manager,"/print-jobs","POST",payload,409);
 await call(printer,"/daily-entries","GET",null,403);
 assert.equal((await call(printer,"/pending-tasks")).counts.print,1);
 const event=randomUUID();
 await call(printer,"/print-jobs","PATCH",{id:job,copies:2,confirmed:true,event_id:event});
 assert.equal((await call(printer,"/print-jobs","PATCH",{id:job,copies:2,confirmed:true,event_id:event})).repeated,true);
 await call(printer,"/print-jobs","PATCH",{id:job,copies:3,confirmed:true,event_id:event},409);
 await call(foreign,"/print-jobs","PATCH",{id:job,copies:2,confirmed:true,event_id:event},404,b);
 await call(foreign,"/print-jobs","PATCH",{id:job,copies:1,confirmed:true},404,b);
 await call(printer,"/print-jobs","PATCH",{id:job,copies:1,confirmed:true});
 assert.equal(Number((await call(printer,"/print-jobs")).jobs[0].printed_copies),3);
 assert.equal((await call(printer,"/pending-tasks")).total,0);
 const scheduled_at=new Date(Date.now()-1000).toISOString();
 await call(manager,"/editorial-distribution","POST",{job_id:job,recipient_ids:[teacher,foreign,revoked],scheduled_at},409);
 assert.equal((await call(teacher,"/editorial-inbox")).documents.length,0);
 await call(manager,"/editorial-distribution","POST",{job_id:job,recipient_ids:[teacher,printer],scheduled_at},409);
 assert.ok(!(await call(manager,"/editorial-distribution")).recipients.some(x=>x.user_id===printer));
 const delivered=await call(manager,"/editorial-distribution","POST",{job_id:job,recipient_ids:[teacher],scheduled_at});assert.equal(delivered.queued,1);
 const repeatDelivery=await call(manager,"/editorial-distribution","POST",{job_id:job,recipient_ids:[teacher],scheduled_at});assert.equal(repeatDelivery.queued,0);assert.equal(repeatDelivery.already_queued,1);
 const inbox=(await call(teacher,"/editorial-inbox")).documents;assert.equal(inbox.length,1);
 await call(other,"/editorial-inbox","PATCH",{id:inbox[0].id},404);
 await call(teacher,"/editorial-inbox","PATCH",{id:inbox[0].id});assert.ok((await call(teacher,"/editorial-inbox")).documents[0].read_at);
 const guide=(await call(manager,"","POST",{grade:"5º",classroom:"A",title:"Roteiro fictício",period:"4ª",academic_year:2026,deadline:"2026-11-30"},201)).id;
 const subject=(await call(manager,"/"+guide+"/subjects","POST",{subject:"Ciências",teacher_user_id:teacher},201)).id;
 await call(manager,"/"+guide,"PATCH",{status:"open"});
 assert.equal((await call(other)).guides.length,0);
 const fields={topics:"Energia",materials:"Livro"};
 await call(teacher,"/subjects/"+subject,"PATCH",{...fields,action:"submitted"});
 await call(manager,"/"+guide,"PATCH",{status:"review"});
 const guideSuggestion=await call(manager,"/guide-suggest","POST",{id:subject});assert.equal(guideSuggestion.requires_human_review,true);assert.deepEqual(guideSuggestion.suggestion,fields);assert.equal((await q("SELECT status FROM agenda_study_guide_subjects WHERE id=$1",subject)).rows[0].status,"submitted");
 await call(manager,"/subjects/"+subject,"PATCH",{...fields,action:"revision"});
 await call(teacher,"/subjects/"+subject,"PATCH",{...fields,action:"submitted"});
 await call(manager,"/"+guide,"PATCH",{status:"published"},409);
 const guideR=await call(reviewerUser,"/reviewer","GET",null,200,a,{kind:"guide",id:subject});
 await call(reviewerUser,"/reviewer","PATCH",{kind:"guide",id:subject,version:guideR.version,action:"return",note:"Conferir materiais",content:{topics:"",materials:""}});
 assert.deepEqual((await q("SELECT topics,materials,status FROM agenda_study_guide_subjects WHERE id=$1",subject)).rows[0],{...fields,status:"revision"});
 await call(teacher,"/subjects/"+subject,"PATCH",{...fields,action:"submitted"});
 const guideResubmitted=await call(reviewerUser,"/reviewer","GET",null,200,a,{kind:"guide",id:subject});
 await call(reviewerUser,"/reviewer","PATCH",{kind:"guide",id:subject,version:guideResubmitted.version,action:"approve",note:"",content:fields});
 const guideHistory=(await q("SELECT editorial_review_history FROM agenda_study_guide_subjects WHERE id=$1",subject)).rows[0].editorial_review_history;assert.deepEqual(guideHistory[0].original,fields);assert.equal(guideHistory[0].actor,reviewerUser);
 await call(reviewerUser,"/"+guide,"PATCH",{status:"published"},403);
 await call(manager,"/"+guide,"PATCH",{status:"published"});
 await call(manager,"/guide-print","POST",{guide_id:guide,copies:2},201);
 assert.ok((await call(teacher,"/notifications")).notifications.length>0);
 const commFields={tipo:"Comunicado",titulo:"Comunicado fictício",texto:"Aula"};
 const comm=(await call(manager,"/communications","POST",{fields:commFields,status:"draft"},201)).id;
 await call(manager,"/communications","PATCH",{id:comm,fields:commFields,status:"review"});
 const commSuggestion=await call(manager,"/communication-suggest","POST",{id:comm});assert.deepEqual(commSuggestion.suggestion,{texto:"Aula"});assert.equal((await q("SELECT status FROM agenda_communications_central WHERE id=$1",comm)).rows[0].status,"review");
 const commR=await call(reviewerUser,"/reviewer","GET",null,200,a,{kind:"communication",id:comm});
 await call(reviewerUser,"/reviewer","PATCH",{kind:"communication",id:comm,version:commR.version,action:"return",note:"Conferir texto",content:{texto:""}});
 assert.equal((await q("SELECT status FROM agenda_communications_central WHERE id=$1",comm)).rows[0].status,"draft");
 await call(manager,"/communications","PATCH",{id:comm,fields:commFields,status:"review"});
 const commResubmitted=await call(reviewerUser,"/reviewer","GET",null,200,a,{kind:"communication",id:comm});
 await call(reviewerUser,"/reviewer","PATCH",{kind:"communication",id:comm,version:commResubmitted.version,action:"approve",note:"",content:{texto:commFields.texto}});
 const commHistory=(await q("SELECT editorial_review_history FROM agenda_communications_central WHERE id=$1",comm)).rows[0].editorial_review_history;assert.equal(commHistory[0].original.texto,"Aula");
 await call(reviewerUser,"/communication-print","POST",{id:comm,copies:1},403);
 await people(adminA,a,200,{email:reviewerUser+"@example.invalid",role:"reviewer",enabled:false});
 await call(reviewerUser,"/reviewer","GET",null,403);
 await people(adminA,a,200,{email:reviewerUser+"@example.invalid",role:"reviewer",enabled:true});
 await call(reviewerUser,"/reviewer","GET",null,200);

 await call(manager,"/communication-print","POST",{id:comm,copies:1},201);
 // Full flow regression: the email distribution screen must not list a revoked user
 // or restricted Revisor/Reprografia profile, even if their membership still exists.
 const mailRecipients=(await call(manager,"/distribution")).recipients;
 assert.ok(mailRecipients.some(x=>x.user_id===teacher),"Professor autorizado precisa aparecer");
 assert.ok(!mailRecipients.some(x=>[revoked,reviewerUser,printer].includes(x.user_id)),"Distribuição e-mail listou usuário sem permissão ou perfil exclusivo");
 await call(manager,"/distribution","POST",{document_id:comm,recipient_ids:[teacher,revoked],scheduled_at},409);
 assert.equal((await q("SELECT count(*)::int AS n FROM public.agenda_distribution WHERE document_id=$1",comm)).rows[0].n,0,"lote inválido não pode enviar parcialmente");

 await call(teacher,"/communications","GET",null,403);
 const period={from:"2020-01-01",to:"2020-12-31"};
 await call(teacher,"/institutional-report","GET",null,403,a,period);
 const rep=await call(manager,"/institutional-report","GET",null,200,a,{from:"2026-11-01",to:"2026-11-30"});assert.equal(rep.daily.approved,1);
 Object.assign(env,{AGENDA_NOTIFICATION_EMAIL_ENABLED:"true",RESEND_API_KEY:"synthetic",RESEND_FROM_EMAIL:"test@example.invalid"});
 const aiCheck=await call(masterUser,"/operations-status","POST",{action:"ai-test",confirm:true});assert.equal(aiCheck.synthetic,true);
 const mailCheck=await call(masterUser,"/operations-status","POST",{action:"resend-test",confirm:true});assert.equal(mailCheck.message_id,"synthetic-resend");assert.equal(mailCheck.delivery_confirmed,false);assert.equal(mailCalls,1);
 await call(masterUser,"/operations-status","POST",{action:"resend-test",confirm:true,to:"other@example.invalid"},400);
 {
 // Full scheduled dispatch scenario against real local SQL, with all external calls blocked/mocked.
 Object.assign(env,{AGENDA_RESEND_FROM_EMAIL:"agenda@example.invalid"});
 await call(manager,"/distribution","POST",{document_id:comm,recipient_ids:[teacher,teacher],scheduled_at},400);
 assert.equal((await call(manager,"/distribution","POST",{document_id:comm,recipient_ids:[teacher,other],scheduled_at})).queued,2);
 assert.equal((await call(manager,"/distribution","POST",{document_id:comm,recipient_ids:[teacher,other],scheduled_at})).already_queued,2);
 await runAgendaDistribution({...env,AGENDA_DISTRIBUTION_ENABLED:"false"},adapter);assert.equal(mailCalls,1);
 await q("UPDATE user_module_permissions SET enabled=false WHERE user_id=$1 AND institution_id=$2 AND module_id=$3",other,a,module);
 await runAgendaDistribution({...env,AGENDA_DISTRIBUTION_ENABLED:"true"},adapter);
 const queue=(await q("SELECT id,recipient_id,status,attempts,error FROM public.agenda_distribution WHERE document_id=$1",comm)).rows;
 const sent=queue.find(x=>x.recipient_id===teacher),blocked=queue.find(x=>x.recipient_id===other);
 assert.equal(sent.status,"sent");assert.equal(blocked.status,"failed");assert.match(blocked.error,/revogado/);
 assert.equal(mailCalls,2);assert.deepEqual(mailPayloads.at(-1).payload.to,[teacher+"@example.invalid"]);assert.equal(mailPayloads.at(-1).payload.from,"AnnA Agenda <agenda@example.invalid>");
 await runAgendaDistribution({...env,AGENDA_DISTRIBUTION_ENABLED:"true"},adapter);assert.equal(mailCalls,2);
 // A restored grant requires explicit retry; an HTTP 429 is not counted as delivery.
 await q("UPDATE user_module_permissions SET enabled=true WHERE user_id=$1 AND institution_id=$2 AND module_id=$3",other,a,module);
 await call(manager,"/distribution","PATCH",{id:blocked.id,action:"retry"});
 mailReject=true;await runAgendaDistribution({...env,AGENDA_DISTRIBUTION_ENABLED:"true"},adapter);mailReject=false;
 const retried=(await q("SELECT status,error,attempts FROM public.agenda_distribution WHERE id=$1",blocked.id)).rows[0];
 assert.equal(retried.status,"failed");assert.equal(retried.error,"HTTP 429");assert.equal(retried.attempts,2);
 await call(manager,"/distribution","PATCH",{id:blocked.id,action:"retry"});
 await runAgendaDistribution({...env,AGENDA_DISTRIBUTION_ENABLED:"true"},adapter);
 assert.equal((await q("SELECT status FROM public.agenda_distribution WHERE id=$1",blocked.id)).rows[0].status,"sent");
 assert.equal(mailPayloads.at(-1).idempotency,mailPayloads.at(-2).idempotency);
 await call(manager,"/distribution","PATCH",{id:blocked.id,action:"retry"},409);
 // A 2xx without a provider protocol is uncertain, not delivery, and requires manual verification.
 assert.equal((await call(manager,"/distribution","POST",{document_id:comm,recipient_ids:[adminA],scheduled_at})).queued,1);
 mailMissingReceipt=true;await runAgendaDistribution({...env,AGENDA_DISTRIBUTION_ENABLED:"true"},adapter);mailMissingReceipt=false;
 const uncertain=(await q("SELECT status,attempts,error FROM public.agenda_distribution WHERE document_id=$1 AND recipient_id=$2",comm,adminA)).rows[0];assert.equal(uncertain.status,"failed");assert.equal(uncertain.attempts,3);assert.match(uncertain.error,/incerto/);
 // Delayed reminders must re-check current authorization and exclude exclusive roles.
 const marker="mail-pilot-"+randomUUID();
 for(const id of [teacher,revoked,printer,reviewerUser])await q("INSERT INTO public.agenda_notifications(institution_id,recipient_id,guide_id,event_key,title,message) VALUES($1,$2,$3,$4,'Teste de notificação','Fictício')",a,id,guide,marker);
 const beforeMail=mailPayloads.length;await runAgendaNotifications({...env,AGENDA_NOTIFICATION_EMAIL_ENABLED:"false"},adapter);assert.equal(mailPayloads.length,beforeMail);
 await runAgendaNotifications({...env,AGENDA_NOTIFICATION_EMAIL_ENABLED:"true"},adapter);
 const emitted=mailPayloads.slice(beforeMail);assert.ok(emitted.length>0);
 assert.ok(emitted.every(x=>x.payload.to.every(email=>![revoked,printer,reviewerUser].some(id=>email===id+"@example.invalid"))));
 const markers=(await q("SELECT recipient_id,email_sent_at FROM public.agenda_notifications WHERE event_key=$1",marker)).rows;
 assert.ok(markers.find(x=>x.recipient_id===teacher).email_sent_at);assert.ok(markers.filter(x=>x.recipient_id!==teacher).every(x=>!x.email_sent_at));
 console.log("PILOTO EMAIL: lote atômico, remetente, bloqueio de perfis, revogação em fila, retry HTTP 429, idempotência e notificações confirmados com API simulada.");
 }

  assert.equal((await call(foreign,"/pending-tasks","GET",null,200,b)).total,0);
 // Diário: ano inicial, confirmação de aula, isolamento, autoria e histórico.
 await call(teacher,"/class-diary","GET",null,400,a,{year:"2026"});
 await call(printer,"/class-diary","GET",null,403,a,{year:"2027"});
 const newAssignment=randomUUID(),diaryEntry=randomUUID();
 await q("INSERT INTO agenda_teaching_assignments(id,institution_id,teacher_user_id,academic_year,grade,classroom,subject) VALUES($1,$2,$3,2027,'5º','A','Ciências')",newAssignment,a,teacher);
 await q("INSERT INTO agenda_daily_entries(id,assignment_id,author_id,agenda_date,content) VALUES($1,$2,$3,'2027-01-15',$4::jsonb)",diaryEntry,newAssignment,teacher,JSON.stringify(text));
 const params={year:"2027",assignment_id:newAssignment};
 const tasksFor=(actor,managerRole,teacherRole,printerRole=false)=>agendaPendingTasks(adapter(),a,actor,managerRole,teacherRole,printerRole,{limit:200,offset:0,paged:false},"2027-12-31");
 const tBefore=await tasksFor(teacher,false,true);assert.ok(tBefore.tasks.some(t=>t.kind==="diary"&&t.category==="diary_confirm"&&t.target.entry_id===diaryEntry));
 assert.ok(!(await tasksFor(other,false,true)).tasks.some(t=>t.kind==="diary"&&t.id===diaryEntry));
 assert.ok(!(await tasksFor(printer,false,false,true)).tasks.some(t=>t.kind.startsWith("diary")));
 const before=await call(teacher,"/class-diary","GET",null,200,a,params);
 assert.equal(before.entries.length,1);assert.equal(before.entries[0].lesson_count,null);
 await call(other,"/class-diary","GET",null,403,a,params);
 await call(foreign,"/class-diary","GET",null,403,a,params);
 const confirmation={entry_id:diaryEntry,lesson_count:2,taught_content:"Experimento efetivamente realizado",confirmed:true};
 await call(teacher,"/class-diary","PATCH",{...confirmation,entry_id:daily},403);
 await call(manager,"/class-diary","PATCH",confirmation,403);
 await call(other,"/class-diary","PATCH",confirmation,403);
 const runDiary=async(actor,role,method,body,expected,clock)=>{
  const u=new URL("https://worker.invalid/v1/agenda/study-guides/class-diary?year=2027&assignment_id="+newAssignment);
  const response=await handleClassDiary(new Request(u,{method,headers:{"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})}),u,adapter(),{institution:a,user:actor,manager:role==="manager",teacher:role==="teacher",name:"Escola fictícia A"},{},clock);
  const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));return result;
 };
 await runDiary(teacher,"teacher","PATCH",confirmation,403,()=>new Date("2027-01-14T15:00:00Z"));
 const fixed=()=>new Date("2027-01-15T15:00:00Z");
 await runDiary(teacher,"teacher","PATCH",confirmation,200,fixed);
 await runDiary(teacher,"teacher","PATCH",{...confirmation,lesson_count:3},200,fixed);
 const after=await call(teacher,"/class-diary","GET",null,200,a,params);assert.equal(after.entries[0].lesson_count,3);
 const management=await call(manager,"/class-diary","GET",null,200,a,params);
 const compactDiary=await call(manager,"/class-diary","GET",null,200,a,{...params,compact:"1"});assert.equal(compactDiary.compact,true);assert.deepEqual(compactDiary.entries,management.entries);assert.equal(compactDiary.assignments.length,1);assert.equal(management.entries[0].taught_content,confirmation.taught_content);assert.equal(management.entries[0].source_content,null);
 assert.equal(Number((await q("SELECT count(*) AS n FROM agenda_class_diary_history WHERE entry_id=$1",diaryEntry)).rows[0].n),2);
 await q("UPDATE agenda_daily_entries SET updated_at=now()+interval '1 second' WHERE id=$1",diaryEntry);
 assert.equal((await call(teacher,"/class-diary","GET",null,200,a,params)).entries[0].source_changed,true);
 assert.ok((await tasksFor(teacher,false,true)).tasks.some(t=>t.category==="diary_changed"&&t.id===diaryEntry));
 const importPayload={assignment_id:newAssignment,year:"2027",source:"csv",confirmed:true,rows:[{date:"2027-01-13",lesson_count:2,taught_content:"Registro importado"},{date:"2027-01-15",lesson_count:1,taught_content:"Não sobrescrever"}]};
 await runDiary(other,"teacher","POST",importPayload,403,fixed);
 await runDiary(teacher,"teacher","POST",{...importPayload,confirmed:false},400,fixed);
 await runDiary(teacher,"teacher","POST",{...importPayload,rows:[{date:"2027-01-16",lesson_count:1,taught_content:"Futura"}]},400,fixed);
 await runDiary(teacher,"teacher","POST",{...importPayload,rows:[{date:"2027-02-30",lesson_count:1,taught_content:"Inválida"}]},400,()=>new Date("2027-03-01T15:00:00Z"));
 await runDiary(teacher,"teacher","POST",{...importPayload,rows:[importPayload.rows[0],importPayload.rows[0]]},400,fixed);
 const imported=await runDiary(teacher,"teacher","POST",importPayload,200,fixed);
 assert.equal(imported.imported,1);assert.deepEqual(imported.skipped,["2027-01-15"]);
 const again=await runDiary(teacher,"teacher","POST",importPayload,200,fixed);assert.equal(again.imported,0);
 const manual=await runDiary(teacher,"teacher","POST",{...importPayload,source:"manual",rows:[{date:"2027-01-12",lesson_count:1,taught_content:"Registro manual"}]},200,fixed);assert.equal(manual.imported,1);
 const records=await call(teacher,"/class-diary","GET",null,200,a,params);
 assert.equal(records.entries.length,3);assert.equal(records.entries.find(x=>x.entry_id===diaryEntry).lesson_count,3);
 assert.equal(records.entries.find(x=>x.agenda_date==="2027-01-13").editorial_status,"draft");
 assert.equal(Number((await q("SELECT count(*) AS n FROM agenda_class_diary_history WHERE snapshot->>'origin' IN ('csv','manual')")).rows[0].n),2);
 const calendarConfig={start:"2027-01-11",end:"2027-01-16",exceptions:[{date:"2027-01-14",kind:"closed",reason:"Recesso fictício"},{date:"2027-01-16",kind:"replacement",weekday:1,reason:"Reposição fictícia"}]};
 const scheduleConfig={weekly:[1,2,3,4,5].map(weekday=>({weekday,slots:[{start:"07:00",end:"07:50"},{start:"07:50",end:"08:40"}]})),exceptions:[{date:"2027-01-13",reason:"Horário especial",slots:[{start:"07:00",end:"07:50"}]}]};
 await call(teacher,"/class-diary/calendar","PUT",{kind:"calendar",config:calendarConfig},403,a,{year:"2027"});
 await call(printer,"/class-diary/calendar","GET",null,403,a,{year:"2027"});
 await call(manager,"/class-diary/calendar","GET",null,400,a,{year:"2026"});
 await call(manager,"/class-diary/calendar","PUT",{kind:"calendar",config:calendarConfig},200,a,{year:"2027"});
 await call(manager,"/class-diary/calendar","PUT",{kind:"schedule",config:scheduleConfig},200,a,params);
 await call(other,"/class-diary/calendar","GET",null,403,a,params);
 await call(foreign,"/class-diary/calendar","GET",null,403,a,params);
 const scheduledMissing=await call(manager,"/daily-entries/compile","GET",null,200,a,{day:"2027-01-11",grade:"5º",classroom:"A"});
 assert.deepEqual(scheduledMissing.scheduled_missing_subjects,["Ciências"]);
 const holidayMissing=await call(manager,"/daily-entries/compile","GET",null,200,a,{day:"2027-01-14",grade:"5º",classroom:"A"});
 assert.deepEqual(holidayMissing.scheduled_missing_subjects,[]);
 const calendarRead=await call(teacher,"/class-diary/calendar","GET",null,200,a,params);
 assert.equal(calendarRead.plan.configured,true);assert.equal(calendarRead.plan.totals.expected_lessons,9);assert.equal(calendarRead.plan.totals.expected_minutes,450);
 assert.equal(calendarRead.plan.rows.find(x=>x.date==="2027-01-14").planned,0);
 assert.equal(calendarRead.plan.rows.find(x=>x.date==="2027-01-16").planned,2);
 const summary=await call(teacher,"/class-diary/calendar","GET",null,200,a,{...params,summary:"1"});
 assert.equal(summary.plan.configured,true);assert.equal(summary.plan.totals.expected_lessons,9);assert.equal(summary.plan.rows,undefined);assert.equal(summary.assignments,undefined);
 await call(other,"/class-diary/calendar","GET",null,403,a,{...params,summary:"1"});
 assert.equal((await call(foreign,"/class-diary/calendar","GET",null,200,b,{year:"2027"})).calendar,null);
 assert.equal(Number((await q("SELECT count(*) AS n FROM agenda_calendar_history WHERE institution_id=$1",a)).rows[0].n),2);
 const targetA=randomUUID(),targetB=randomUUID(),wrongSubject=randomUUID(),otherAssignment=randomUUID(),foreignAssignment=randomUUID();
 for(const [id,inst,owner,subject,room] of [[targetA,a,teacher,"Ciências","B"],[targetB,a,teacher,"ciências","C"],[wrongSubject,a,teacher,"Matemática","B"],[otherAssignment,a,other,"Ciências","D"],[foreignAssignment,b,foreign,"Ciências","B"]])await q("INSERT INTO agenda_teaching_assignments(id,institution_id,teacher_user_id,academic_year,grade,classroom,subject) VALUES($1,$2,$3,2027,'5º',$4,$5)",id,inst,owner,room,subject);
 const replicate=async(actor,method,body,expected,inst=a)=>{
  const u=new URL("https://worker.invalid/v1/agenda/study-guides/class-diary/replicate?year=2027&source_entry_id="+diaryEntry);
  const response=await handleDiaryReplication(new Request(u,{method,headers:{"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})}),u,adapter(),{institution:inst,user:actor,manager:actor===manager,teacher:actor===teacher||actor===other},{},fixed);
  const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));return result;
 };
 const eligible=await replicate(teacher,"GET",null,200);assert.deepEqual(eligible.targets.map(x=>x.id).sort(),[targetA,targetB].sort());
 await replicate(other,"GET",null,403);await replicate(manager,"GET",null,403);await replicate(teacher,"GET",null,403,b);
 const first={assignment_id:targetA,date:"2027-01-14",lesson_count:2,taught_content:"Conteúdo adaptado B",confirmed:true},second={assignment_id:targetB,date:"2027-01-15",lesson_count:1,taught_content:"Conteúdo adaptado C",confirmed:true};
 const replication={source_entry_id:diaryEntry,confirmed:true,targets:[first,second]};
 await replicate(teacher,"POST",{...replication,targets:[first,{...second,assignment_id:otherAssignment}]},403);
 assert.equal(Number((await q("SELECT count(*) AS n FROM agenda_daily_entries WHERE assignment_id=$1",targetA)).rows[0].n),0);
 await replicate(teacher,"POST",{...replication,targets:[{...first,assignment_id:wrongSubject}]},403);
 await replicate(teacher,"POST",{...replication,targets:[{...first,assignment_id:foreignAssignment}]},403);
 await replicate(teacher,"POST",{...replication,targets:[{...first,assignment_id:newAssignment}]},403);
 await replicate(teacher,"POST",{...replication,targets:[{...first,date:"2027-01-16"}]},400);
 await replicate(teacher,"POST",{...replication,targets:[first,first]},400);
 await replicate(teacher,"POST",{...replication,targets:[{...first,confirmed:false}]},400);
 const replicated=await replicate(teacher,"POST",replication,200);assert.equal(replicated.created,2);assert.deepEqual(replicated.skipped,[]);
 const repeat=await replicate(teacher,"POST",{...replication,targets:[{...first,taught_content:"Não substituir"},second]},200);assert.equal(repeat.created,0);assert.equal(repeat.skipped.length,2);
 const targetRead=await call(teacher,"/class-diary","GET",null,200,a,{year:"2027",assignment_id:targetA});assert.equal(targetRead.entries[0].taught_content,first.taught_content);assert.equal(targetRead.entries[0].editorial_status,"draft");
 assert.equal(Number((await q("SELECT count(*) AS n FROM agenda_class_diary_history WHERE snapshot->>'origin'='replication' AND snapshot->>'source_entry_id'=$1",diaryEntry)).rows[0].n),2);
 assert.equal((await call(teacher,"/class-diary","GET",null,200,a,params)).entries.find(x=>x.entry_id===diaryEntry).lesson_count,3);
 await call(printer,"/class-diary/replicate","GET",null,403,a,{year:"2027",source_entry_id:diaryEntry});
 await call(foreign,"/class-diary/replicate","GET",null,403,a,{year:"2027",source_entry_id:diaryEntry});
 // P5: fechamento sem lacunas, snapshot imutável, reabertura e bloqueios no banco.
 const closeAssignment=randomUUID();
 await q("INSERT INTO agenda_teaching_assignments(id,institution_id,teacher_user_id,academic_year,grade,classroom,subject) VALUES($1,$2,$3,2027,'7º','A','História')",closeAssignment,a,teacher);
 const cp={year:"2027",assignment_id:closeAssignment,mode:"monthly",index:"1"};
 const closure=async(actor,method,body,expected,mode="monthly",index=1,inst=a)=>{
  const u=new URL("https://worker.invalid/v1/agenda/study-guides/class-diary/closure?year=2027&assignment_id="+closeAssignment+"&mode="+mode+"&index="+index);
  const response=await handleDiaryClosure(new Request(u,{method,headers:{"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})}),u,adapter(),{institution:inst,user:actor,manager:actor===manager,teacher:actor===teacher||actor===other},{},()=>new Date("2027-12-31T15:00:00Z"));
  const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));return result;
 };
 const simpleSchedule={weekly:[],exceptions:[{date:"2027-01-12",reason:"Aula",slots:[{start:"07:00",end:"07:50"}]}]};
 await call(manager,"/class-diary/calendar","PUT",{kind:"schedule",config:simpleSchedule},200,a,{year:"2027",assignment_id:closeAssignment});
 assert.equal((await closure(teacher,"GET",null,200)).preview.ready,false);
 await closure(teacher,"POST",{action:"submit",confirmed:true},409);
 await closure(other,"GET",null,403);await closure(teacher,"GET",null,403,"monthly",1,b);
 const ci={assignment_id:closeAssignment,year:"2027",source:"manual",confirmed:true,rows:[{date:"2027-01-12",lesson_count:1,taught_content:"Aula confirmada"}]};
 await runDiary(teacher,"teacher","POST",ci,200,fixed);
 const ready=await closure(teacher,"GET",null,200);assert.equal(ready.preview.ready,true);assert.equal(ready.preview.totals.confirmed_lessons,1);assert.equal(ready.preview.totals.expected_minutes,50);
 await closure(manager,"POST",{action:"submit",confirmed:true},403);
 const curriculumParams={year:"2027",assignment_id:closeAssignment};
 const curriculum=async(actor,body,expected,as=closeAssignment)=>{
  if(body?.action!=="link")return call(actor,"/class-diary/curriculum",body?"POST":"GET",body,expected,a,{year:"2027",assignment_id:as});
  const u=new URL("https://worker.invalid/v1/agenda/study-guides/class-diary/curriculum?year=2027&assignment_id="+as);
  try{const response=await handleDiaryCurriculum(new Request(u,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}),u,adapter(),{institution:a,user:actor,manager:actor===manager,teacher:actor===teacher||actor===other},{},fixed);const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));return result}
  catch(e){if(expected===409&&["P7501","P7502"].includes(e.code))return;throw e}
 };
 const planBody={action:"plan",period_start:"2027-01-12",period_end:"2027-01-12",object:"Objeto fictício",competence:"Competência",strategy:"Atividade",expected_lessons:1,skills:[{framework:"local",code:"TESTE01",description:"Habilidade fictícia"}]};
 await curriculum(other,null,403);
 const planItem=await curriculum(teacher,planBody,200);
 const lessonForCurriculum=(await call(teacher,"/class-diary","GET",null,200,a,curriculumParams)).entries[0];
 const linkBody={action:"link",entry_id:lessonForCurriculum.entry_id,item_ids:[planItem.id],confirmed:true};
 await curriculum(manager,linkBody,403);
 await curriculum(teacher,{...linkBody,item_ids:[randomUUID()]},409);
 await curriculum(teacher,linkBody,200);
 const cv=await curriculum(teacher,null,200);assert.equal(cv.coverage.worked_items,1);assert.equal(cv.coverage.worked_skills,1);
 await curriculum(teacher,{...planBody,id:planItem.id,object:"Não alterar vinculado"},409);
 const previousYearAssignment=randomUUID();
 await q("INSERT INTO agenda_teaching_assignments(id,institution_id,teacher_user_id,academic_year,grade,classroom,subject) VALUES($1,$2,$3,2028,'7º','A','História')",previousYearAssignment,a,teacher);
 const next=await call(teacher,"/class-diary/curriculum","GET",null,200,a,{year:"2028",assignment_id:previousYearAssignment});assert.equal(next.prior[0].id,planItem.id);
 const submitted=await closure(teacher,"POST",{action:"submit",confirmed:true},200);
 assert.ok((await tasksFor(manager,true,false)).tasks.some(t=>t.kind==="diary_closure"&&t.target.assignment_id===closeAssignment));
 assert.equal(submitted.closure.snapshot.entries[0].curriculum_items[0].id,planItem.id);
 assert.equal(submitted.closure.snapshot.curriculum_plan.length,1);
 await curriculum(teacher,{...linkBody,item_ids:[]},409);
 await curriculum(teacher,{...planBody,object:"Bloqueado"},409);assert.equal(submitted.closure.status,"submitted");
 const entry=(await call(teacher,"/class-diary","GET",null,200,a,{year:"2027",assignment_id:closeAssignment})).entries[0];assert.equal(entry.locked,true);assert.equal(entry.can_confirm,false);
 await assert.rejects(()=>runDiary(teacher,"teacher","PATCH",{entry_id:entry.entry_id,lesson_count:1,taught_content:"Alteração",confirmed:true},200,fixed),e=>e.code==="P7501");
 await assert.rejects(()=>q("UPDATE agenda_daily_entries SET status='submitted' WHERE id=$1",entry.entry_id),e=>e.code==="P7501");
 await assert.rejects(()=>runDiary(teacher,"teacher","POST",{...ci,rows:[{date:"2027-01-13",lesson_count:1,taught_content:"Bloqueada"}]},200,fixed),e=>e.code==="P7501");
 await call(manager,"/class-diary/calendar","PUT",{kind:"schedule",config:{weekly:[],exceptions:[]}},409,a,{year:"2027",assignment_id:closeAssignment});
 await call(manager,"/class-diary/calendar","PUT",{kind:"schedule",config:{...simpleSchedule,exceptions:[...simpleSchedule.exceptions,{date:"2027-02-01",reason:"Futura",slots:[]}]}},200,a,{year:"2027",assignment_id:closeAssignment});
 await closure(teacher,"POST",{action:"close",confirmed:true},403);
 await closure(manager,"POST",{action:"return",confirmed:true},400);
 await closure(manager,"POST",{action:"return",confirmed:true,note:"Revisar conteúdo"},200);
 assert.ok((await tasksFor(teacher,false,true)).tasks.some(t=>t.kind==="diary_closure"&&t.target.assignment_id===closeAssignment));
 assert.ok(!(await tasksFor(manager,true,false)).tasks.some(t=>t.kind==="diary_closure"&&t.target.assignment_id===closeAssignment));
 await runDiary(teacher,"teacher","PATCH",{entry_id:entry.entry_id,lesson_count:1,taught_content:"Conteúdo corrigido",confirmed:true},200,fixed);
 const secondSubmit=await closure(teacher,"POST",{action:"submit",confirmed:true},200);assert.equal(secondSubmit.closure.revision,2);
 const approved=await closure(manager,"POST",{action:"close",confirmed:true},200);assert.equal(approved.closure.snapshot.entries[0].content,"Conteúdo corrigido");
 const history=await closure(teacher,"GET",null,200);assert.equal(history.history.length,4);assert.equal(history.closure.status,"closed");
 const exportConfig={name:"Modelo fictício",destination:"Sistema fictício",format:"csv",delimiter:";",date_format:"br",bom:true,columns:[{field:"date",header:"DATA"},{field:"lessons",header:"AULAS"},{field:"content",header:"CONTEUDO"},{field:"class_code",header:"TURMA"},{field:"skills",header:"HABILIDADES"}]};
 const ep={year:"2027",assignment_id:closeAssignment};
 const interop=(actor,body,expected,inst=a,scope=ep)=>call(actor,"/class-diary/interoperability",body?"POST":"GET",body,expected,inst,scope);
 await interop(teacher,null,403);await interop(printer,null,403);await interop(foreign,null,403,b);
 await interop(manager,{action:"template",config:exportConfig,confirmed:false},400);
 const template=await interop(manager,{action:"template",config:exportConfig,confirmed:true},200);
 const exportBody={action:"export",template_id:template.id,closure_id:approved.closure.id,revision:2,confirmed:true,codes:{class_code:"7A"}};
 await interop(manager,{...exportBody,revision:1},409);
 await interop(manager,{...exportBody,codes:{}},400);
 await interop(teacher,exportBody,403);
 const issued=await interop(manager,exportBody,200);assert.equal(issued.row_count,1);assert.ok(issued.file.includes("Conteúdo corrigido"));assert.ok(issued.file.includes("TESTE01"));assert.ok(issued.file.includes("7A"));assert.equal(issued.sha256,Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(issued.file))),v=>v.toString(16).padStart(2,"0")).join(""));
 const listing=await interop(manager,null,200);assert.equal(listing.events[0].id,issued.id);assert.equal(listing.closures[0].revision,2);
 await interop(manager,{action:"declare",export_id:issued.id,protocol:"PROTOCOLO-TESTE",confirmed:true},200);
 await interop(manager,{action:"declare",export_id:issued.id,protocol:"DUPLICADO",confirmed:true},409);
 assert.equal((await interop(manager,null,200)).events[0].protocol,"PROTOCOLO-TESTE");
 await interop(manager,{action:"disable",template_id:template.id,confirmed:true},200);
 await interop(manager,exportBody,409);
 const template2=await interop(manager,{action:"template",config:{...exportConfig,format:"json"},confirmed:true},200);
 const jsonExport=await interop(manager,{...exportBody,template_id:template2.id},200);assert.equal(JSON.parse(jsonExport.file).records[0].CONTEUDO,"Conteúdo corrigido");
 await closure(teacher,"POST",{action:"submit",confirmed:true},200,"annual",1);
 await closure(manager,"POST",{action:"close",confirmed:true},200,"annual",1);
 await closure(manager,"POST",{action:"reopen",confirmed:true,note:"Corrigir"},409);
 await closure(manager,"POST",{action:"reopen",confirmed:true,note:"Corrigir anual"},200,"annual",1);
 await closure(manager,"POST",{action:"reopen",confirmed:true,note:"Corrigir janeiro"},200);
 const oldVersion=(await q("SELECT version FROM agenda_diary_closure_history WHERE closure_id=$1 AND action='close'",approved.closure.id)).rows[0].version;
 await runDiary(teacher,"teacher","PATCH",{entry_id:entry.entry_id,lesson_count:1,taught_content:"Nova correção",confirmed:true},200,fixed);
 assert.equal(oldVersion.snapshot.entries[0].content,"Conteúdo corrigido");
 await call(printer,"/class-diary/closure","GET",null,403,a,cp);
 await curriculum(teacher,{...linkBody,item_ids:[]},200);
 await curriculum(teacher,{...planBody,id:planItem.id,object:"Atualizado após reabertura"},200);
 assert.equal(oldVersion.snapshot.entries[0].curriculum_items[0].content.object,"Objeto fictício");
 await call(printer,"/class-diary/curriculum","GET",null,403,a,curriculumParams);
 await interop(manager,{...exportBody,template_id:template2.id},409);
 assert.equal((await interop(manager,null,200)).events.length,2);
 // Annual recovery archive: direct role, whole scope, source data unchanged, cross-year print.
 const archiveGuide=randomUUID(),archiveJob=randomUUID();
 await q("INSERT INTO agenda_study_guides(id,institution_id,grade,classroom,title,academic_year,created_by) VALUES($1,$2,'5º','A','Roteiro anual fictício',2027,$3)",archiveGuide,a,manager);
 await q("INSERT INTO agenda_print_jobs(id,institution_id,approved_by,grade,classroom,agenda_date,snapshot,copies) VALUES($1,$2,$3,'5º','A','2028-01-03',$4::jsonb,1)",archiveJob,a,manager,JSON.stringify({kind:"study_guide",guide_id:archiveGuide,academic_year:2027,title:"Arquivo fictício"}));
 const archivedBefore=(await q("SELECT count(*)::int n FROM agenda_daily_entries")).rows[0].n;
 const archiveParams={year:"2027"},archiveA=await call(adminA,"/archive-year","GET",null,200,a,archiveParams);
 assert.equal(archiveA.records[0].row.export_version,2);assert.equal(archiveA.records[0].row.deletion_authorized,false);
 assert.equal(archiveA.records.length,archiveA.count);
 assert.ok(archiveA.records.some(x=>x.table==="agenda_print_jobs"&&x.row.id===archiveJob));
 assert.ok(archiveA.records.some(x=>x.table==="agenda_assignment_import_batches"));
 assert.ok(archiveA.records.every(x=>!x.row.institution_id||x.row.institution_id===a));
 assert.ok(!archiveA.records.some(x=>x.row.id===foreignAssignment));
 await call(manager,"/archive-year","GET",null,403,a,archiveParams);
 await call(teacher,"/archive-year","GET",null,403,a,archiveParams);
 await call(printer,"/archive-year","GET",null,403,a,archiveParams);
 await call(adminA,"/archive-year","GET",null,403,b,archiveParams);
 await call(adminA,"/archive-year","GET",null,400,a,{year:"2026"});
 await call(adminA,"/archive-year","POST",{},405,a,archiveParams);
 assert.equal((await q("SELECT count(*)::int n FROM agenda_daily_entries")).rows[0].n,archivedBefore);
 // A civil annual closure covers a narrower institutional calendar. No deletion permission.
 const closedInst=randomUUID(),closedAssign=randomUUID();
 await q("INSERT INTO institutions(id,name,slug) VALUES($1,'Arquivo fechamento','archive-closure')",closedInst);
 await q("INSERT INTO memberships(institution_id,user_id,role) VALUES($1,$2,'teacher')",closedInst,teacher);
 await q("INSERT INTO agenda_teaching_assignments(id,institution_id,teacher_user_id,academic_year,grade,classroom,subject) VALUES($1,$2,$3,2027,'5º','A','Artes')",closedAssign,closedInst,teacher);
 await q("INSERT INTO agenda_school_calendars(institution_id,academic_year,config,updated_by) VALUES($1,2027,$2::jsonb,$3)",closedInst,JSON.stringify({start:"2027-02-01",end:"2027-12-01",exceptions:[]}),masterUser);
 await q("INSERT INTO agenda_diary_closures(assignment_id,period_start,period_end,status,snapshot,submitted_by,updated_by) VALUES($1,'2027-01-01','2027-12-31','closed','{}'::jsonb,$2,$3)",closedAssign,teacher,masterUser);
 const closedArchive=await call(masterUser,"/archive-year","GET",null,200,closedInst,archiveParams);assert.equal(closedArchive.records[0].row.all_assignments_closed,true);assert.equal(closedArchive.records[0].row.deletion_authorized,false);
 // The snapshot query itself must deny a revoked/unauthorized actor even if called directly.
 assert.equal((await agendaArchiveYear(adapter(),a,2027,manager)).status,403);

 await q("UPDATE user_module_permissions SET enabled=false WHERE user_id=$1",teacher);
 await call(teacher,"/pending-tasks","GET",null,403);
});

 test("Diário: validação de ano, confirmação e horário local",()=>{assert.equal(validDiaryYear("2026"),false);assert.equal(validDiaryYear("2027"),true);assert.equal(validDiaryYear("2101"),false);const b={entry_id:randomUUID(),confirmed:true,lesson_count:2,taught_content:"Aula"};assert.equal(validDiaryConfirmation(b),true);assert.equal(validDiaryConfirmation({...b,confirmed:false}),false);assert.equal(validDiaryConfirmation({...b,lesson_count:0}),false);assert.equal(validDiaryConfirmation({...b,taught_content:" "}),false);assert.equal(diaryToday(()=>new Date("2027-01-01T02:59:59Z")),"2026-12-31");});

 test("Calendário: cálculo de reposição, feriado, lacunas e divergências",()=>{const year=2027,c=validateCalendar({start:"2027-01-11",end:"2027-01-17",exceptions:[{date:"2027-01-14",kind:"closed",reason:"Feriado"},{date:"2027-01-16",kind:"replacement",weekday:1,reason:"Reposição"}]},year),schedule=validateSchedule({weekly:[1,2,3,4,5].map(weekday=>({weekday,slots:[{start:"07:00",end:"07:50"},{start:"07:50",end:"08:40"}]})),exceptions:[{date:"2027-01-13",reason:"Especial",slots:[{start:"07:00",end:"07:50"}]}]},year);assert.ok(c&&schedule);const p=calculateDiaryPlan(c,schedule,[{agenda_date:"2027-01-12",lesson_count:1,confirmed_at:"yes"},{agenda_date:"2027-01-13",lesson_count:2,confirmed_at:"yes"},{agenda_date:"2027-01-15",lesson_count:null,confirmed_at:null}],"2027-01-15");assert.equal(p.totals.expected_lessons,9);assert.equal(p.totals.elapsed_lessons,7);assert.equal(p.totals.confirmed_lessons,3);assert.equal(p.totals.missing_dates,1);assert.equal(p.totals.partial_dates,1);assert.equal(p.totals.extra_dates,1);assert.equal(p.totals.unconfirmed_dates,1);assert.equal(p.rows.find(x=>x.date==="2027-01-16").status,"future");assert.equal(calculateDiaryPlan(null,schedule,[],"2027-01-15").configured,false);assert.equal(validateCalendar({...c,start:"2027-02-30"},year),null);assert.equal(validateSchedule({weekly:[{weekday:1,slots:[{start:"07:00",end:"08:00"},{start:"07:30",end:"08:30"}]}],exceptions:[]},year),null);});

 test("Replicação: confirmação, limites e datas válidas",()=>{const id=randomUUID(),x={assignment_id:id,date:"2027-02-28",lesson_count:1,taught_content:"Aula",confirmed:true},b={source_entry_id:randomUUID(),confirmed:true,targets:[x]};assert.ok(validateReplication(b,2027,"2027-03-01"));assert.equal(validateReplication({...b,confirmed:false},2027,"2027-03-01"),null);assert.equal(validateReplication({...b,targets:[{...x,date:"2027-02-30"}]},2027,"2027-03-01"),null);assert.equal(validateReplication({...b,targets:[{...x,date:"2026-02-28"}]},2027,"2027-03-01"),null);assert.equal(validateReplication({...b,targets:[x,x]},2027,"2027-03-01"),null);});

 test("Fechamento: limites civis de período",()=>{assert.deepEqual(closureBounds("2028","monthly",2),{lo:"2028-02-01",hi:"2028-02-29"});assert.equal(closureBounds("2026","annual",1),null);assert.equal(closureBounds("2027","bimonthly",7),null);});

 test("Currículo: validação e cobertura sem contagem duplicada de habilidades",()=>{const b={period_start:"2027-01-01",period_end:"2027-02-28",object:"Objeto",expected_lessons:2,skills:[{framework:"bncc",code:"EFXX",description:"Exemplo fictício"}]};const c=validateCurriculumItem(b,2027);assert.ok(c);assert.equal(validateCurriculumItem({...b,period_end:"2027-02-30"},2027),null);assert.equal(validateCurriculumItem({...b,skills:[...b.skills,...b.skills]},2027),null);const p={id:"p",content:c},q={id:"q",content:c};const r=curriculumCoverage([p,q],[{confirmed_at:"yes",lesson_count:2,items:[p,q]}]);assert.equal(r.worked_skills,1);assert.equal(r.worked_items,2);assert.equal(r.linked_dates,1);});

 test("Interoperabilidade: campos, cabeçalhos, CSV seguro e JSON fiel",()=>{const b={name:"Teste",destination:"Sistema",format:"csv",delimiter:";",date_format:"iso",bom:true,columns:[{field:"date",header:"Data"},{field:"lessons",header:"Aulas"},{field:"content",header:"Texto"}]};const t=validateExportTemplate(b);assert.ok(t);assert.equal(validateExportTemplate({...b,columns:[...b.columns,{field:"teacher",header:"=X"}]}),null);assert.equal(validateExportTemplate({...b,columns:[...b.columns,{field:"teacher",header:"texto"}]}),null);assert.equal(validateCodes({},t).constructor,Object);const v={id:"v",status:"closed",revision:1,snapshot:{metadata:{start:"2027-01-01",end:"2027-01-31"},entries:[{date:"2027-01-02",lessons:2,content:'=1+1; "teste"'}]}};assert.ok(createExport(v,t,{}).file.includes("'=1+1"));assert.equal(JSON.parse(createExport(v,{...t,format:"json"},{}).file).records[0].Texto,v.snapshot.entries[0].content);assert.throws(()=>createExport({...v,status:"reopened"},t,{}));});

test("Normalização de profissionais não aceita elevação de perfil ou e-mails repetidos",()=>{const r={name:"Nome Teste",email:"  TESTE@example.invalid ",role:"manager"};assert.equal(normalizeIntake([r])[0].email,"teste@example.invalid");assert.equal(normalizeIntake([r,{...r,email:"teste@example.invalid"}]),null);assert.equal(normalizeIntake([{...r,role:"institution_admin"}]),null);assert.equal(normalizeIntake([{...r,department:"a".repeat(121)}]),null);assert.equal(normalizeIntake(Array(501).fill(r)),null)});

test("Convite usa segredo aleatório de 256 bits e hash",async()=>{const a=newInviteToken(),b=newInviteToken();assert.match(a,/^[a-f0-9]{64}$/);assert.notEqual(a,b);assert.notEqual(await inviteHash(a),a);assert.equal(await inviteHash(a),await inviteHash(a))});

test("Calendário sinaliza origem alterada e lançamento sem previsão",()=>{const cal={start:"2027-01-11",end:"2027-01-16",exceptions:[]},schedule={weekly:[{weekday:1,slots:[{start:"07:00",end:"07:50"}]}],exceptions:[]};const p=calculateDiaryPlan(cal,schedule,[{agenda_date:"2027-01-11",lesson_count:1,confirmed_at:"yes",source_changed:true},{agenda_date:"2027-01-13",confirmed_at:null}], "2027-01-16");assert.equal(p.totals.changed_dates,1);assert.equal(p.totals.unplanned_dates,1);assert.equal(p.rows.find(r=>r.date==="2027-01-11").status,"changed");assert.equal(p.rows.find(r=>r.date==="2027-01-13").status,"unplanned")});

test("Arquivo anual não entrega pacote parcial acima do limite",async()=>{const r=await agendaArchiveYear(async()=>[{records:null,count:20001,bytes:999}],randomUUID(),2027);assert.equal(r.status,413);assert.equal(r.records,undefined)});
