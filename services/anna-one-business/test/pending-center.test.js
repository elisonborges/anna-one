import test from 'node:test';import assert from 'node:assert/strict';
import {pendingFilters,pendingCenterRoute,PENDING_SQL} from '../src/pending-center.js';
import {validatePendingResponse} from '../../../app/business/pending-center.js';
import worker from '../src/index.js';
const id='10000000-0000-4000-8000-000000000001',env={DATABASE_URL:'postgresql://fixture:fixture@example.invalid/fixture',INTERNAL_TENANT_ID:id};
const empty={schema_version:1,as_of:'2026-12-25',horizon_days:30,limit:50,total:0,filtered_total:0,counts:{overdue:0,today:0,upcoming:0,review:0},category_counts:{},items:[],read_only:true,automatic_actions:false};
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const req=(path='',method='GET')=>new Request('https://business.example/v1/pending-center'+path,{method});
test('Central de pendências: filters bounded and literal; query parameters never interpolated',async()=>{
 for(const bad of ['?category=outside','?priority=unknown','?page=0','?page=10001','?page=1.2','?q='+encodeURIComponent('x'.repeat(101))])assert.equal(pendingFilters(new URL(req(bad).url)),null);
 const search="x' OR 1=1 --";
 let calls=0;const r=await pendingCenterRoute({request:req('?category=finance&priority=today&page=2&q='+encodeURIComponent(search)),sql:null,tenant:id,user:id,execute:async(_s,_t,_u,sql,params)=>{calls++;assert.equal(sql,PENDING_SQL);assert.deepEqual(params,[id,'finance','today',search,50]);assert.ok(!sql.includes(search));return {role:'owner',rows:[{data:empty}]};},fail,send:(data,status=200)=>({data,status})});
 assert.equal(calls,1);assert.equal(r.data.page,2);
});
test('Only owner may consult, no mutation route exposed',async()=>{
 const x={request:req(),sql:null,tenant:id,user:id,execute:async()=>({role:'registry_editor',rows:[{data:empty}]}),fail,send:(data,status=200)=>({data,status})};
 await assert.rejects(pendingCenterRoute(x),{status:403});
 assert.equal((await pendingCenterRoute({...x,request:req('','POST'),execute:()=>{throw Error('unexpected');}})).status,405);
 assert.equal((await worker.fetch(req(),env)).status,401);
 await assert.rejects(pendingCenterRoute({...x,request:req('?page=abc'),execute:()=>{throw Error('unexpected');}}),{status:400});
});
test('Panel rejects arbitrary destinations, duplicate rows and unreliable counts',()=>{
 const r={category:'finance',kind:'installment',entry_id:id,target_id:id,company_id:null,reference:'FIN-00000001 · parcela 1',title:'Fictício',reason:'Recebível em aberto',due_on:'2026-12-25',amount:'1.00',priority:'today'};
 const good={...empty,page:1,total:1,filtered_total:1,counts:{...empty.counts,today:1},category_counts:{finance:1},items:[r]};
 assert.equal(validatePendingResponse(good,1),good);
 for(const bad of [{...good,items:[{...r,kind:'https://outside.test'}]},{...good,items:[{...r,target_id:'https://outside.test'}]},{...good,items:[{...r,category:'portal'}]},{...good,items:[{...r,amount:'NaN'}]},{...good,items:[{...r,due_on:'2026-02-30'}]},{...good,automatic_actions:true},{...good,total:2},{...good,filtered_total:2,total:2,counts:{...empty.counts,today:2},category_counts:{finance:2},items:[r,r]}])assert.throws(()=>validatePendingResponse(bad,1));
});
