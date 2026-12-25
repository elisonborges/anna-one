import test from 'node:test';import assert from 'node:assert/strict';import {entitlementState,entitlementRoute,COMMERCIAL_PILOT} from '../src/commercial-entitlements.js';
const row={commercial_state:'eligible',allocation_id:'a',institution_id:'i',module_id:'m',module_code:'anna-display',scope_kind:'institution'};
const source={allocation_id:'a',institution_id:'i',module_id:'m',module_code:'anna-display',scope_kind:'institution',eligible:true,active:true,last_action:'approve',manual_enabled:false};
const master={items:[source]};
test('Origem exata exige decisão Master própria, não permissão manual agregada',()=>{
 assert.equal(entitlementState(row,master),'source_active');
 assert.equal(entitlementState(row,null),'master_unverified');
 assert.equal(entitlementState({...row,commercial_state:'payment_pending'},master),'payment_pending');
 assert.equal(entitlementState(row,{items:[{...source,active:false,last_action:null,manual_enabled:true}]}),'master_pending');
 assert.equal(entitlementState(row,{items:[{...source,active:false,last_action:'revoke',manual_enabled:true}]}),'master_revoked');
 assert.equal(entitlementState(row,{items:[{...source,active:false,last_action:'approve',eligible:false}]}),'master_blocked');
 assert.equal(entitlementState(row,{items:[{...source,allocation_id:'other',manual_enabled:true}]}),'master_unverified');
 assert.equal(entitlementState(row,{items:[source,source]}),'master_unverified');
 const screen={...row,scope_kind:'screen',channel_id:'ch',screen_id:'screen'};
 assert.equal(entitlementState(screen,{items:[{...source,scope_kind:'screen',channel_id:'ch',screen_id:'other'}]}),'master_unverified');
 assert.equal(entitlementState(screen,{items:[{...source,scope_kind:'screen',channel_id:'ch',screen_id:'screen'}]}),'source_active');
});
test('consulta Master usa rota canônica e não escreve permissões',async()=>{
 const institution='11111111-1111-4111-8111-111111111111';
 const candidate={...row,institution_id:institution};
 let requests=0,queries=0;
 const response=await entitlementRoute({
 request:new Request('https://business.example/v1/commercial-entitlements',{headers:{Authorization:'Bearer test'}}),
 env:{MASTER_AUTH:{fetch:async req=>{requests++;assert.equal(new URL(req.url).pathname,'/v1/admin/institutions/'+institution+'/commercial-sources');assert.equal(req.method,'GET');assert.equal(req.headers.get('Authorization'),'Bearer test');return Response.json({items:[{...source,institution_id:institution}]});}}},
 sql:null,tenant:'t',user:'u',
 execute:async(_sql,_tenant,_user,statement,params)=>{queries++;assert.match(statement,/^(SELECT 1|WITH clock)/);if(queries===1)return {role:'owner',rows:[]};assert.deepEqual(params,['t',[institution]]);return {role:'owner',rows:[candidate,candidate]};},
 masterInstitutions:async()=>new Set([institution]),fail:(status,message)=>{throw Error(status+': '+message);},send:(data,status=200)=>Response.json(data,{status})
 });
 assert.equal(requests,1);assert.equal(queries,2);const data=await response.json();assert.equal(data.writes_permissions,false);assert.deepEqual(data.items.map(x=>x.state),['source_active','source_active']);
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
 const b={confirmed:true,contract_id:id(1),line_id:id(2),institution_id:COMMERCIAL_PILOT,module_id:id(4),quantity:1,request_id:id(5)};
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
 const b={confirmed:true,contract_id:id(1),line_id:id(2),institution_id:COMMERCIAL_PILOT,module_id:id(4),quantity:1,request_id:id(5)};
 await assert.rejects(entitlementRoute({request:new Request('https://business.example/v1/commercial-entitlements',{method:'POST'}),execute:async()=>({role:'owner',rows:[]}),masterInstitutions:async()=>new Set([id(9)]),body:async()=>b,fail:s=>{throw Error(String(s));}}),/403/);
});
