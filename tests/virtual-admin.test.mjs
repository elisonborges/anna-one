import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createPolicyClient,updatePayload,tokenSubject,POLICY,FLAGS,USAGE,USAGE_NAMES,usagePayload} from '../app/virtual-admin.mjs';
const flags=Object.fromEntries(Object.keys(FLAGS).map(k=>[k,true]));
const token=(sub='master',exp=Date.now()/1000+600)=>'h.'+Buffer.from(JSON.stringify({sub,exp})).toString('base64url')+'.s';
const session=(id,jwt=token(id))=>({data:{user:{id},session:{access_token:jwt}}});
const state={format:'anna-virtual-policy-v1',revision:0,flags,history:[]};
test('Portal identity and Bearer tied to current account; GET and PUT use one trusted origin',async()=>{
 let calls=[];const client=createPolicyClient({auth:{getSession:async()=>session('master')},fetcher:async(url,o)=>{calls.push([url,o]);assert.equal(url,POLICY);assert.equal(tokenSubject(o.headers.Authorization.slice(7)),'master');return Response.json(state)}});
 assert.equal((await client.request()).revision,0);const delta=updatePayload(state,{...flags,vision:false},'Manutenção temporária',true);await client.request('PUT',delta);
 assert.equal(calls[1][1].method,'PUT');assert.deepEqual(JSON.parse(calls[1][1].body),delta);assert.equal(calls.length,2);
});
test('expired, mismatched and switched accounts block credentials; central denial surfaces',async()=>{
 assert.equal(tokenSubject(token('master',1)),null);
 let calls=0;const bad=createPolicyClient({auth:{getSession:async()=>session('other',token('master'))},fetcher:async()=>{calls++;return Response.json({token:token('master')})}});
 await assert.rejects(bad.request(),/Sessão do Portal/);assert.equal(calls,1);
 let id='master';const client=createPolicyClient({auth:{getSession:async()=>session(id)},fetcher:async()=>Response.json(state)});await client.request();id='other';await assert.rejects(client.request(),/Conta alterada/);
 const denied=createPolicyClient({auth:{getSession:async()=>session('teacher')},fetcher:async()=>Response.json({error:'Acesso Master necessário.'},{status:403})});await assert.rejects(denied.request(),/Master necessário/);
});
test('policy confirmation requires actual flags changed and finite revision, no incidental writes',()=>{
 for(const [f,reason,confirmed] of [[flags,'motivo',true],[{...flags,chat:false},'',true],[{...flags,chat:false},'motivo',false],[{...flags,unknown:true},'motivo',true]])assert.throws(()=>updatePayload(state,f,reason,confirmed));
});
test('static Portal link and approved login return are present; no local password check',async()=>{
 const master=await readFile(new URL('../app/admin-master-preview.html',import.meta.url),'utf8'),login=await readFile(new URL('../app/login-neon.html',import.meta.url),'utf8'),page=await readFile(new URL('../app/virtual-admin.html',import.meta.url),'utf8');
 assert(master.includes('href="./virtual-admin.html"'));assert(login.includes("params.get('next')==='virtual-admin'?'./virtual-admin.html'"));assert(page.includes('login-neon.html?next=virtual-admin'));assert(!page.includes('ANNA_ADMIN_TOKEN'));
});

test('usage client validates server counts and limits; sends explicit zero and null only after confirmation',async()=>{
 const keys=Object.keys(USAGE_NAMES),limits=Object.fromEntries(keys.map(k=>[k,null])),features=Object.fromEntries(keys.slice(1).map(k=>[k,{attempts:1,ok:1,quota:0,failed:0,blocked:0}]));
 const data={format:'anna-virtual-usage-v1',day:'2026-12-26',revision:0,limits,history:[],days:Array.from({length:7},(_,i)=>({date:'2026-12-'+(26-i),features}))};
 let calls=0;const client=createPolicyClient({auth:{getSession:async()=>session('master')},fetcher:async(url,opt)=>{calls++;assert.equal(url,USAGE);if(opt.method==='PUT'){const body=JSON.parse(opt.body);assert.equal(body.limits.chat,0);assert.equal(body.limits.stop,null)}return Response.json(data)}});
 const received=await client.usage();assert.equal(received.days.length,7);
 assert.throws(()=>usagePayload(received,{...limits,chat:0},'teste',false));
 assert.throws(()=>usagePayload(received,{...limits,chat:1.5},'teste',true));
 await client.usage('PUT',usagePayload(received,{...limits,chat:0},'Teste controle',true));assert.equal(calls,2);
 const invalid=createPolicyClient({auth:{getSession:async()=>session('master')},fetcher:async()=>Response.json({...data,days:[]})});await assert.rejects(invalid.usage(),/Resposta de consumo inválida/);
});
