import test from 'node:test';import assert from 'node:assert/strict';
import {authorizeDirectory,directoryInput,nexusDirectory,handleNexusDirectory} from '../src/nexus-directory.js';
const institution='00000000-0000-4000-8000-000000000001',subject='00000000-0000-4000-8000-000000000002',key='ns_'+'a'.repeat(64);
const req=(body={},auth='NexusService '+key,origin)=>new Request('https://worker.example/v1/nexus/directory',{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});
test('credential checked as SHA-256, never raw',async()=>{
 let param;await authorizeDirectory(req(),async(q,v)=>{param=v;return [{allowed:true}]});assert.match(param,/^[a-f0-9]{64}$/);assert.notEqual(param,key);
 await assert.rejects(authorizeDirectory(req(),async()=>[{allowed:false}]),{status:401});
 await assert.rejects(authorizeDirectory(req({},'Bearer '+key),async()=>{throw Error('must not query')}),{status:401});
 await assert.rejects(authorizeDirectory(req({},'NexusService '+key,'https://annaone.com.br'),async()=>{throw Error('must not query')}),{status:403});
});
test('input is institution-scoped and bounded; no arbitrary SQL or identifiers',()=>{
 assert.deepEqual(directoryInput({institutionId:institution,mode:'check',subjects:[subject,subject]}).subjects,[subject]);
 for(const b of [{institutionId:'x',mode:'roster'},{institutionId:institution,mode:'check',subjects:['bad']},{institutionId:institution,mode:'lookup',email:'bad'},{institutionId:institution,mode:'roster',after:'bad'}])assert.throws(()=>directoryInput(b),{status:400});
});
test('check and lookup expose only scoped identity, role and normalized email hash',async()=>{
 let query;const sql=async(parts)=>{query=parts.join('?');return [{user_id:subject,role:'manager',email:'staff@example.test',display_name:'Synthetic'}]};
 const result=await nexusDirectory(sql,directoryInput({institutionId:institution,mode:'check',subjects:[subject]}));
 assert.equal(result.institution_id,institution);assert.equal(result.members[0].role,'manager');assert.match(result.members[0].email_hash,/^[a-f0-9]{64}$/);
 assert.equal(result.members[0].email,undefined);assert.equal(result.members[0].display_name,undefined);
 for(const required of [/mo.code='nexus'/,/up.enabled=true/,/parent.status='active'/,/u."emailVerified"=true/,/NOT COALESCE\(u.banned,false\)/])assert.match(query,required);
});
test('roster mode supports bounded pagination, including only verified records from query',async()=>{
 const rows=Array.from({length:201},(_,i)=>({user_id:String(i),role:'teacher',email:'test@example.test',display_name:'Synthetic'}));
 const x=await nexusDirectory(async()=>rows,directoryInput({institutionId:institution,mode:'roster'}));
 assert.equal(x.members.length,200);assert.equal(x.hasMore,true);assert.equal(x.nextCursor,'199');assert.equal(x.members[0].email,'test@example.test')
});
test('service outage fails closed; no raw token or provider error',async()=>{
 const r=await handleNexusDirectory(req({institutionId:institution,mode:'check',subjects:[subject]}),{},async()=>{throw Error('private')},(d,s)=>({d,s}));
 assert.equal(r.s,503);assert.equal(r.d.error,'Diretório central indisponível.');
});
