import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {entitlementRoute,COMMERCIAL_PILOT} from '../src/commercial-entitlements.js';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),allocation=uid(1),other=uid(2),requestId=uid(3);
const payload={allocation_id:allocation,request_id:requestId,action:'approve',reason:'Teste',confirmed:true};
const call=({institution=COMMERCIAL_PILOT,b=payload,response,execute})=>entitlementRoute({
 request:new Request('https://business.example/v1/commercial-entitlements?master_institution='+institution,{method:'POST',headers:{Authorization:'Bearer mock'}}),
 env:{MASTER_AUTH:{fetch:async()=>Response.json(response,{status:201})}},sql:null,tenant:'t',user:'u',execute:execute??(async(s,t,u,q)=>({role:'owner',rows:q==='SELECT 1'?[]:[{id:allocation}]})),masterInstitutions:async()=>new Set([COMMERCIAL_PILOT,other]),body:async()=>b,fail:(status,message)=>{throw Object.assign(Error(message),{status});},send:(data,status=200)=>({data,status})});
test('Approval denied outside pilot even when Master has general scope',async()=>{
 await assert.rejects(call({institution:other,execute:async(s,t,u,q)=>{assert.equal(q,'SELECT 1');return {role:'owner',rows:[]};}}),e=>e.status===403);
});
test('Master decision response must prove exact decision and no manual or individual grant',async()=>{
 const proper={item:{decision_id:uid(4),reused:false},manual_permissions_changed:false,individual_access:false};
 assert.equal((await call({response:proper})).status,201);
 await assert.rejects(call({response:{...proper,individual_access:true}}),e=>e.status===503);
 await assert.rejects(call({response:{item:{},individual_access:false,manual_permissions_changed:false}}),e=>e.status===503);
 // Revocation of historical origin outside pilot remains permitted.
 assert.equal((await call({institution:other,b:{...payload,action:'revoke'},response:proper})).status,201);
});
test('Connect manual API reserves commercial types and native receipts, with compact manual controls',()=>{
 const api=readFileSync(new URL('../src/index.js',import.meta.url),'utf8'),ui=readFileSync(new URL('../../../app/business/business.js',import.meta.url),'utf8'),html=readFileSync(new URL('../../../app/business/index.html',import.meta.url),'utf8');
 assert.match(api,/type\.startsWith\('commercial-entitlement\.'\)/);assert.match(api,/manual_connect_enqueue/);assert.match(api,/manual_connect_transition/);assert.match(ui,/if\(e.managed_source\)/);assert.match(ui,/Decisão Master registrada/);
 assert.match(html,/id="connect-confirm"/);assert.match(html,/Registrar evento manual de integração/);
});
