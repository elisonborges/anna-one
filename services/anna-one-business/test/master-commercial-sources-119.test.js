import test from 'node:test';
import assert from 'node:assert/strict';
import {commercialSourceRoute} from '../../../worker-auditoria/src/commercial-sources.js';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const path='https://master.example/v1/admin/institutions/'+uuid(1)+'/commercial-sources';
const actor={isMaster:true,userId:uuid(2)};
const payload={allocation_id:uuid(3),request_id:uuid(4),action:'revoke',reason:'Término da licença',confirmed:true};
const post=(data=payload)=>new Request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
test('Master denies non-admin without calling DB',async()=>{
 const r=await commercialSourceRoute(post(),{actor:{...actor,isMaster:false},sql:()=>{throw Error('unexpected DB');}});
 assert.equal(r.status,403);
});
test('selective revocation uses exact source and actor; no manual writes',async()=>{
 const r=await commercialSourceRoute(post(),{actor,sql:async(strings,...params)=>{
 assert.match(strings.join('?'),/master_decide_commercial/);
 assert.deepEqual(params,[actor.userId,payload.allocation_id,uuid(1),'revoke',payload.reason,payload.request_id]);
 return [{decision_id:uuid(5),reused:false}];
 }});
 assert.equal(r.status,201);const d=await r.json();assert.equal(d.manual_permissions_changed,false);assert.equal(d.individual_access,false);
});
test('retry returns existing decision without new operation',async()=>{
 const r=await commercialSourceRoute(post(),{actor,sql:async()=>[{decision_id:uuid(5),reused:true}]});
 assert.equal(r.status,200);
});
test('unconfirmed, invalid and out-of-scope requests fail closed',async()=>{
 assert.equal((await commercialSourceRoute(post({...payload,confirmed:false}),{actor,sql:()=>{throw Error('unexpected');}})).status,400);
 assert.equal((await commercialSourceRoute(post(),{actor,sql:async()=>[]})).status,409);
});
test('GET returns source list with no implied individual permission',async()=>{
 const r=await commercialSourceRoute(new Request(path),{actor,sql:async(strings,...params)=>{assert.match(strings.join('?'),/master_commercial_candidates/);assert.deepEqual(params,[uuid(1),uuid(1)]);return [];}});
 assert.equal(r.status,200);assert.equal((await r.json()).individual_access,false);
});
