import test from "node:test";
import assert from "node:assert/strict";
import {handleAgendaOperations,operationStatus} from "../src/agenda-operations.js";
const env={AGENDA_AI_ENABLED:"true",AGENDA_AI_PROVIDER:"groq",AGENDA_AI_API_KEY:"fake-key",AGENDA_AI_MODEL:"fixture",AGENDA_NOTIFICATION_EMAIL_ENABLED:"true",RESEND_API_KEY:"fake-email-key",RESEND_FROM_EMAIL:"test@example.invalid"};
const who={institution:"fixture",user:"00000000-0000-4000-8000-000000000001",master:true};
const request=(method,body)=>new Request("https://example.invalid/operations",{method,...(body?{body:JSON.stringify(body),headers:{"Content-Type":"application/json"}}:{})});
const sql=async parts=>parts.join("").includes("platform_admins")?[{ok:true}]:[{email:"master@example.invalid"}];
test("status somente leitura sem segredos e sem acesso de revisor",async()=>{
 assert.equal(operationStatus(env).ai.configured,true);const status=await handleAgendaOperations(request("GET"),sql,{...who,master:false,admin:true},{},env),body=await status.json();assert.equal(body.can_test,false);assert.ok(!JSON.stringify(body).includes("fake-key"));
 assert.equal((await handleAgendaOperations(request("GET"),sql,{...who,master:false},{},env)).status,403);
 assert.equal((await handleAgendaOperations(request("POST",{action:"resend-test",confirm:true}),sql,{...who,master:false,admin:true},{},env)).status,403);
});
test("teste externo explícito, sintético e somente para o próprio Master",async()=>{
 const f=globalThis.fetch,arr=[];globalThis.fetch=async(u,o)=>{assert.equal(o.redirect,"manual");arr.push([u,JSON.parse(o.body),o.headers]);return {ok:true,json:async()=>String(u).includes("resend")?{id:"fixture-accepted"}:{choices:[{message:{content:JSON.stringify({texto:"Os alunos realizam a atividade da página 12."})}}]}}};
 try{
 assert.equal((await handleAgendaOperations(request("POST",{action:"resend-test",confirm:true,to:"other@example.invalid"}),sql,who,{},env)).status,400);
 assert.equal((await handleAgendaOperations(request("POST",{action:"ai-test",confirm:true}),sql,who,{},{})).status,503);
 assert.equal(arr.length,0);const ai=await handleAgendaOperations(request("POST",{action:"ai-test",confirm:true}),sql,who,{},env);assert.equal(ai.status,200);assert.equal((await ai.json()).synthetic,true);
 const mail=await handleAgendaOperations(request("POST",{action:"resend-test",confirm:true}),sql,who,{},{...env,AGENDA_NOTIFICATION_EMAIL_ENABLED:"false",AGENDA_DISTRIBUTION_ENABLED:"false"});assert.equal(mail.status,200);const result=await mail.json();assert.equal(result.accepted,true);assert.equal(result.delivery_confirmed,false);assert.deepEqual(arr[1][1].to,["master@example.invalid"]);assert.match(arr[1][2]["Idempotency-Key"],/^agenda-diagnostic-/);
 }finally{globalThis.fetch=f}
});
test("redirecionamento upstream não é seguido nem tratado como aceite",async()=>{
 const f=globalThis.fetch;let n=0;globalThis.fetch=async(u,o)=>{n++;assert.equal(o.redirect,"manual");return {ok:false,status:302}};
 try{const r=await handleAgendaOperations(request("POST",{action:"resend-test",confirm:true}),sql,who,{},env);assert.equal(r.status,502);assert.equal((await r.json()).provider_status,302);assert.equal(n,1)}finally{globalThis.fetch=f}
});

test("diagnóstico sanitizado: credencial inválida não dispara e erros não expõem segredos",async()=>{
 const f=globalThis.fetch;let n=0;
 try{
  globalThis.fetch=async()=>{n++;throw new TypeError("fake-email-key secret internal detail")};
  let r=await handleAgendaOperations(request("POST",{action:"resend-test",confirm:true}),sql,who,{},{...env,RESEND_API_KEY:"bad key"});
  assert.equal(r.status,503);assert.equal((await r.json()).diagnostic_code,"invalid_config");assert.equal(n,0);
  r=await handleAgendaOperations(request("POST",{action:"resend-test",confirm:true}),sql,who,{},env);
  assert.equal(r.status,502);let body=await r.json();assert.equal(body.diagnostic_code,"network_error");assert.ok(!JSON.stringify(body).includes("fake-email-key"));
  globalThis.fetch=async()=>({ok:true,json:async()=>{throw Error("private details")}});
  r=await handleAgendaOperations(request("POST",{action:"resend-test",confirm:true}),sql,who,{},env);
  assert.equal((await r.json()).diagnostic_code,"invalid_response");
  globalThis.fetch=async()=>({ok:false,status:401});
  r=await handleAgendaOperations(request("POST",{action:"resend-test",confirm:true}),sql,who,{},env);
  body=await r.json();assert.equal(body.provider_status,401);assert.match(body.error,/HTTP 401/);
 }finally{globalThis.fetch=f}
});

test("piloto Master de IA pode validar credencial com revisão real desativada",async()=>{
 const disabled={...env,AGENDA_AI_ENABLED:"false"};assert.equal(operationStatus(disabled).ai.configured,true);assert.equal(operationStatus(disabled).ai.enabled,false);
 const f=globalThis.fetch;let calls=0;
 globalThis.fetch=async(u,o)=>{calls++;const body=JSON.parse(o.body);assert.deepEqual(JSON.parse(body.messages[1].content),{texto:"Os aluno realizam a atividade da página 12."});return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({texto:"Os alunos realizam a atividade da página 12."})}}]})}};
 try{
  assert.equal((await handleAgendaOperations(request("POST",{action:"ai-test",confirm:true}),sql,{...who,master:false,admin:true},{},disabled)).status,403);
  const r=await handleAgendaOperations(request("POST",{action:"ai-test",confirm:true}),sql,who,{},disabled);
  assert.equal(r.status,200);assert.equal((await r.json()).requires_human_review,true);assert.equal(calls,1);
  assert.equal(operationStatus(disabled).ai.enabled,false);
 }finally{globalThis.fetch=f}
});

test("remetente Agenda independente do Portal e protocolo de teste por versão",async()=>{
 const f=globalThis.fetch, senderEnv={...env,RESEND_FROM_EMAIL:"convites@example.invalid",AGENDA_RESEND_FROM_EMAIL:"agenda@example.invalid"};let count=0;
 globalThis.fetch=async(u,o)=>{count++;assert.equal(JSON.parse(o.body).from,"AnnA Agenda <agenda@example.invalid>");assert.match(o.headers["Idempotency-Key"],/^agenda-diagnostic-sender-v2-/);return {ok:true,json:async()=>({id:"test-accepted"})}};
 try{
  const r=await handleAgendaOperations(request("POST",{action:"resend-test",confirm:true}),sql,who,{},senderEnv);assert.equal(r.status,200);assert.equal(count,1);assert.equal(senderEnv.RESEND_FROM_EMAIL,"convites@example.invalid");
  assert.equal(operationStatus({...senderEnv,AGENDA_RESEND_FROM_EMAIL:"invalid"}).email.configured,false);
  const no=await handleAgendaOperations(request("POST",{action:"resend-test",confirm:true}),sql,who,{},{...senderEnv,AGENDA_RESEND_FROM_EMAIL:"invalid"});assert.equal(no.status,503);assert.equal(count,1);
 }finally{globalThis.fetch=f}
});
