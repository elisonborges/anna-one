import test from 'node:test';
import assert from 'node:assert/strict';
import {advancedCommand} from '../src/commercial-command.js';
import {createCommercialRetry} from '../../../app/business/commercial-retry.js';
const id='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
test('23 advanced operational commands use stable retry IDs',async()=>{
 const cache=createCommercialRetry();
 const paths=['operations/asset-links','operations/asset-links/'+id+'/revoke','projects/'+id+'/finance','projects/finance-links/'+id+'/revoke','projects/allocations','projects/costs','rentals','rentals/'+id+'/billing','rentals/billing-links/'+id+'/revoke','rentals/'+id+'/events','field-operations/vehicles','field-operations/sites','field-operations/jobs/'+id+'/events','projects','projects/'+id+'/items','projects/'+id+'/dependencies','operations/external-links/'+id+'/revoke','projects/allocations/'+id+'/void','projects/costs/'+id+'/void','projects/'+id+'/events','project-items/'+id+'/events','field-operations/jobs','operations/external-links'];
 assert.equal(paths.length,23);
 for(const p of paths){const a=await cache.prepare('/v1/'+p,'POST',{request_id:id,fixture:p});assert.equal(a.id,id);assert.equal((await cache.prepare('/v1/'+p,'POST',{request_id:other,fixture:p})).id,id);}
});
test('Advanced command confirms serializable result and replay',async()=>{
 const ctx={execute:async(_s,_t,_u,sql,args,serial)=>{assert.match(sql,/run_advanced_command/);assert.equal(serial,true);assert.equal(args[0],'project_create');return {rows:[{item:{id},reused:true}]};},send:(value,status)=>({value,status}),fail:()=>{throw Error('unexpected')}};
 assert.deepEqual(await advancedCommand(ctx,'project_create',id,{company_id:other},true),{value:{item:{id},reused:true},status:200});
});
