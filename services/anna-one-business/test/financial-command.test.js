import test from 'node:test';
import assert from 'node:assert/strict';
import {financialCommand} from '../src/commercial-command.js';
import {createCommercialRetry} from '../../../app/business/commercial-retry.js';
import {readFileSync} from 'node:fs';
const id='00000000-0000-4000-8000-000000000001',id2='00000000-0000-4000-8000-000000000002';
const send=(value,status=200)=>({value,status}),fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
test('financial dispatcher recovers original receipt, maintains decimal text and SERIALIZABLE',async()=>{
 const payload={amount:'100.01',company_id:id2};
 for(const reused of [false,true]){
  const r=await financialCommand({execute:async(sql,tenant,user,query,params,serial)=>{assert.match(query,/run_financial_command/);assert.deepEqual(params,['obligation_create',id,JSON.stringify(payload)]);assert.equal(serial,true);return {rows:[{item:{obligation_id:id2},reused}]};},send,fail},'obligation_create',id,payload,true);
  assert.equal(r.status,reused?200:201);assert.equal(r.value.reused,reused);
 }
 await assert.rejects(financialCommand({execute:async()=>({rows:[]}),send,fail},'obligation_create',id,payload,true),e=>e.status===503);
});
test('12 financial form routes reuse pending identifier, excluding checkout and provider payments',async()=>{
 const paths=['financial-obligations','financial-installments/'+id+'/settlements','financial-settlements/'+id+'/reverse','treasury/accounts','treasury/transfers','treasury/links','finance-recurring/renegotiate','finance-recurring/rules','finance-recurring/generate','finance-recurring/close','cashflow/reconcile','cashflow/void'];const cache=createCommercialRetry();
 for(const p of paths){const r=await cache.prepare('/v1/'+p,'POST',{request_id:id,amount:'10.01'});assert.equal(r.id,id);assert.equal((await cache.prepare('/v1/'+p,'POST',{request_id:id2,amount:'10.01'})).id,id);}
 assert.equal(await cache.prepare('/v1/infinitepay-checkouts','POST',{request_id:id}),null);
});
test('financial browser uses Brazilian presentation dates but input min/max stay ISO',()=>{
 const s=readFileSync(new URL('../../../app/business/business.js',import.meta.url),'utf8');
 for(const code of ['commercialDateBr(i.due_on)','commercialDateBr(s.settled_on)','commercialDateBr(a.opening_on)','commercialDateBr(r.next_due)','commercialDateBr(r.statement_date)','date.min=s.settled_on'])assert.ok(s.includes(code),code);
});
