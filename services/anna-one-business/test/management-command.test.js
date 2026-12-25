import test from 'node:test';
import assert from 'node:assert/strict';
import {managementCommand} from '../src/commercial-command.js';
import {createCommercialRetry} from '../../../app/business/commercial-retry.js';
import {readFileSync} from 'node:fs';
const id='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
test('eight management operations use a stable retry ID',async()=>{
 const cache=createCommercialRetry();
 for(const path of ['management-dimensions','management-dimensions/'+id+'/deactivate','management-allocations/'+id,'management-budgets','management-periods','ledger/accounts','ledger/entries','ledger/entries/'+id+'/reverse']){
  const a=await cache.prepare('/v1/'+path,'POST',{request_id:id,fixture:'test'});
  assert.equal(a.id,id);assert.equal((await cache.prepare('/v1/'+path,'POST',{request_id:other,fixture:'test'})).id,id);
 }
});
test('management receipt is returned only from serializable transaction and replay returns HTTP 200',async()=>{
 const r=await managementCommand({execute:async(_sql,_tenant,_user,query,params,serial)=>{
  assert.match(query,/run_management_command/);assert.equal(serial,true);
  assert.deepEqual(params,['period_change',id,JSON.stringify({company_id:other})]);
  return {rows:[{item:{event_id:other,revision:1},reused:true}]};},send:(value,status)=>({value,status}),fail:()=>{throw Error('unexpected');}},'period_change',id,{company_id:other},true);
 assert.equal(r.status,200);assert.equal(r.value.item.event_id,other);
});
test('ledger and management portal keep historical snapshots, Brazilian dates and responsive grouping',()=>{
 const h=readFileSync(new URL('../../../app/business/index.html',import.meta.url),'utf8'),j=readFileSync(new URL('../../../app/business/business.js',import.meta.url),'utf8'),c=readFileSync(new URL('../../../app/business/business.css',import.meta.url),'utf8');
 assert.match(h,/business\.css\?v=119-r14/);assert.match(j,/commercialDateBr\(e.posted_on\)/);assert.match(j,/s\.ledger\.entry_count/);
 assert.match(j,/ledger-form/);assert.match(c,/\.ledger-line\{display:grid/);
});
