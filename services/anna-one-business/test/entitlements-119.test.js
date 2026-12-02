import test from 'node:test';import assert from 'node:assert/strict';import {entitlementState,entitlementRoute} from '../src/commercial-entitlements.js';
const row={commercial_state:'eligible',institution_id:'i',module_id:'m',module_code:'anna-display'},master={institution:{id:'i',status:'active'},modules:[{id:'m',code:'anna-display',status:'available',enabled:true,parent_allowed:true}]};
test('direito comercial não substitui Master',()=>{assert.equal(entitlementState(row,master),'institution_enabled');assert.equal(entitlementState(row,null),'master_unverified');assert.equal(entitlementState({...row,commercial_state:'payment_pending'},master),'payment_pending');assert.equal(entitlementState(row,{...master,modules:[{...master.modules[0],parent_allowed:false}]}),'master_blocked');assert.equal(entitlementState(row,{...master,institution:{id:'other',status:'active'}}),'master_unverified');});

test('consulta Master usa rota canônica e não escreve permissões',async()=>{
 const institution='11111111-1111-4111-8111-111111111111';
 const candidate={...row,institution_id:institution};
 let requests=0,queries=0;
 const response=await entitlementRoute({
 request:new Request('https://business.example/v1/commercial-entitlements',{headers:{Authorization:'Bearer test'}}),
 env:{MASTER_AUTH:{fetch:async req=>{requests++;assert.equal(new URL(req.url).pathname,'/v1/admin/institutions/'+institution+'/modules');assert.equal(req.method,'GET');assert.equal(req.headers.get('Authorization'),'Bearer test');return Response.json({...master,institution:{id:institution,status:'active'}});}}},
 sql:null,tenant:'t',user:'u',
 execute:async(_sql,_tenant,_user,statement,params)=>{queries++;assert.match(statement,/^(SELECT 1|WITH clock)/);if(queries===1)return {role:'owner',rows:[]};assert.deepEqual(params,['t',[institution]]);return {role:'owner',rows:[candidate,candidate]};},
 masterInstitutions:async()=>new Set([institution]),fail:(status,message)=>{throw Error(status+': '+message);},send:(data,status=200)=>Response.json(data,{status})
 });
 assert.equal(requests,1);assert.equal(queries,2);const data=await response.json();assert.equal(data.writes_permissions,false);assert.deepEqual(data.items.map(x=>x.state),['institution_enabled','institution_enabled']);
});
test('falha Master não concede acesso',async()=>{
 const response=await entitlementRoute({request:new Request('https://business.example/v1/commercial-entitlements'),env:{MASTER_AUTH:{fetch:async()=>{throw Error('offline');}}},sql:null,tenant:'t',user:'u',execute:async(_s,_t,_u,q)=>({role:'owner',rows:q==='SELECT 1'?[]:[row]}),masterInstitutions:async()=>new Set(['i']),fail:()=>{throw Error('unexpected');},send:data=>Response.json(data)});
 assert.equal((await response.json()).items[0].state,'master_unverified');
});
test('consulta bloqueia não proprietário antes de chamar Master',async()=>{
 await assert.rejects(entitlementRoute({request:new Request('https://business.example/v1/commercial-entitlements'),execute:async()=>({role:'registry_editor'}),masterInstitutions:async()=>{throw Error('Master não deveria ser chamado');},fail:(status)=>{throw Error(String(status));}}),/403/);
});

test('registro institucional exige confirmação e chama função atômica sem alterar Master',async()=>{
 const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const b={confirmed:true,contract_id:id(1),line_id:id(2),institution_id:id(3),module_id:id(4),quantity:1,request_id:id(5)};
 let calls=0;
 const response=await entitlementRoute({request:new Request('https://business.example/v1/commercial-entitlements',{method:'POST'}),env:{},sql:null,tenant:'t',user:'u',
 execute:async(_s,_t,_u,q,params,serializable)=>{calls++;if(q==='SELECT 1')return {role:'owner',rows:[]};assert.match(q,/register_commercial_institution_right/);assert.equal(serializable,true);assert.deepEqual(params,[b.contract_id,b.line_id,b.institution_id,1,b.module_id,'anna-display',[b.institution_id],b.request_id]);return {role:'owner',rows:[{right_id:id(6),allocation_id:id(7),reused:true}]};},
 masterInstitutions:async()=>new Set([b.institution_id]),masterLicenseModules:async()=>[{id:b.module_id,code:'anna-display'}],body:async()=>b,
 fail:(status,message)=>{throw Error(status+': '+message);},send:(data,status=200)=>Response.json(data,{status})
 });
 assert.equal(calls,2);assert.equal(response.status,200);assert.equal((await response.json()).writes_permissions,false);
});
test('registro não aceita instituição fora do escopo',async()=>{
 const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const b={confirmed:true,contract_id:id(1),line_id:id(2),institution_id:id(3),module_id:id(4),quantity:1,request_id:id(5)};
 await assert.rejects(entitlementRoute({request:new Request('https://business.example/v1/commercial-entitlements',{method:'POST'}),execute:async()=>({role:'owner',rows:[]}),masterInstitutions:async()=>new Set([id(9)]),body:async()=>b,fail:s=>{throw Error(String(s));}}),/403/);
});
