import test from 'node:test';
import assert from 'node:assert/strict';
import {workopsCommand} from '../src/commercial-command.js';
import {createCommercialRetry} from '../../../app/business/commercial-retry.js';
const id='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
test('27 work and operations commands preserve IDs for safe retry',async()=>{
 const cache=createCommercialRetry();
 const paths=['timeclock/grants','timeclock/grants/'+id+'/revoke','timeclock/records','timeclock/records/'+id+'/void','access/zones','access/authorizations','access/authorizations/'+id+'/revoke','access/checks','operations/grants','operations/grants/'+id+'/revoke','operations/catalog','operations/catalog/'+id+'/retire','operations/orders','operations/orders/'+id+'/tasks','operations/orders/'+id+'/events','operations/tasks/'+id+'/events','operations/resources','operations/allocations','operations/costs','operations/effort',...['allocations','costs','effort'].map(k=>'operations/'+k+'/'+id+'/void'),...['contract-link','finance-link'].map(k=>'operations/orders/'+id+'/'+k),...['contract-links','finance-links'].map(k=>'operations/'+k+'/'+id+'/revoke')];
 assert.equal(paths.length,27);for(const p of paths){const a=await cache.prepare('/v1/'+p,'POST',{request_id:id,fixture:'test'});assert.equal(a.id,id);assert.equal((await cache.prepare('/v1/'+p,'POST',{request_id:other,fixture:'test'})).id,id);}
});
test('Access replay returns prior timestamped administrative result, not a new decision',async()=>{
 const prior={check_id:other,decision:'authorized',checked_at:'2026-12-01T10:00:00-03:00',administrative_only:true};
 const r=await workopsCommand({execute:async(_s,_t,_u,sql,params,serial)=>{assert.match(sql,/run_workops_command/);assert.equal(serial,true);assert.equal(params[0],'access_check');return {rows:[{item:prior,reused:true}]};},send:(value,status)=>({value,status}),fail:()=>{throw Error('unexpected');}},'access_check',id,{company_id:other},true);
 assert.deepEqual(r,{value:{item:prior,reused:true},status:200});
});
