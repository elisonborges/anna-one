import test from 'node:test';
import assert from 'node:assert/strict';
import {GUIDE_SQL,implementationGuideRoute} from '../src/implementation-guide.js';
import {validateGuide,guideSteps} from '../../../app/business/implementation-guide.js';
const id='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const base={schema_version:1,read_only:true,automatic_actions:false,authorized_scope:true,scope_valid:true,as_of:'2026-12-26',companies:[],selected_id:null,evidence:null,shared:{catalog_items:0,customers:0}};
const evidence=Object.fromEntries(['establishments','matrices','institutional_links','price_lists','priced_items','proposals','orders','current_contracts','contract_receivables','current_rights','reconciliations','fiscal_profiles','accounting_grants'].map(k=>[k,0]));
const make=(companies=[{id,name:'Empresa fictícia'}],selected_id=id)=>({...base,companies,selected_id,evidence:selected_id?{...evidence}:null});
test('guide requires real selection and separates records from approvals',()=>{
 const empty=validateGuide(base);assert.equal(guideSteps(empty)[0].status,'missing');assert.equal(guideSteps(empty)[4].status,'select');
 const one=validateGuide(make());assert.equal(guideSteps(one)[0].status,'recorded');assert.equal(guideSteps(one)[1].status,'missing');assert.equal(guideSteps(one)[8].status,'review');
 const two=validateGuide(make([{id,name:'A'},{id:other,name:'B'}],null));assert.equal(guideSteps(two)[0].status,'select');
 const progress={...one,evidence:{...evidence,proposals:1}};assert.equal(guideSteps(validateGuide(progress))[5].status,'progress');
 assert.throws(()=>validateGuide(one,other));assert.throws(()=>validateGuide({...one,evidence:{...evidence,orders:-1}}));assert.throws(()=>validateGuide({...one,automatic_actions:true}));assert.throws(()=>validateGuide({...one,as_of:'2026-02-31'}));
});
test('guide route blocks writes, invalid and foreign companies and non-owners; parameterized read-only SQL',async()=>{
 const fail=(status,message)=>{throw Object.assign(Error(message),{status})};let calls=0;
 const run=(suffix='',method='GET',role='owner',data=make())=>implementationGuideRoute({request:new Request('https://a.example/v1/implementation-guide'+suffix,{method}),sql:null,tenant:id,user:id,execute:async(_s,_t,_u,statement,params)=>{calls++;assert.equal(statement,GUIDE_SQL);assert.deepEqual(params,[id,new URL('https://a.example/'+suffix).searchParams.get('company')]);return {role,rows:[{data}]};},fail,send:(data,status=200)=>({data,status})});
 assert.equal((await run('','POST')).status,405);assert.equal(calls,0);await assert.rejects(run('?company=invalid'),e=>e.status===400);await assert.rejects(run('?company='+id+'&company='+other),e=>e.status===400);assert.equal(calls,0);
 await assert.rejects(run('','GET','registry_editor'),e=>e.status===403);await assert.rejects(run('?company='+other,'GET','owner',{...base,scope_valid:false}),e=>e.status===404);
 await assert.rejects(run('','GET','owner',{...base,authorized_scope:false}),e=>e.status===503);assert.equal((await run('?company='+id)).data.selected_id,id);
 assert.doesNotMatch(GUIDE_SQL,/\b(?:INSERT INTO|UPDATE business|DELETE FROM|TRUNCATE)\b/i);
});
