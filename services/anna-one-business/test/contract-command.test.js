import test from 'node:test';
import assert from 'node:assert/strict';
import {contractCommand} from '../src/commercial-command.js';
import {offerRoute} from '../src/offers.js';
import {createCommercialRetry} from '../../../app/business/commercial-retry.js';
const id='00000000-0000-4000-8000-000000000001', id2='00000000-0000-4000-8000-000000000002';
const send=(value,status=200)=>({value,status}),fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
test('contract dispatcher sends typed SQL and recovers original receipt',async()=>{
 for(const reused of [false,true]){
  const r=await contractCommand({execute:async(sql,tenant,user,query,params,serial)=>{
   assert.match(query,/run_contract_command/);assert.equal(serial,true);assert.deepEqual(params,['contract_create',id,'{"order_id":"'+id2+'"}']);return {rows:[{item:{contract_id:id2},reused}]};
  },fail,send},'contract_create',id,{order_id:id2},true);
  assert.equal(r.status,reused?200:201);assert.equal(r.value.reused,reused);
 }
});
test('offer route normalizes module from Master before receipt; only owner can proceed',async()=>{
 const body={confirmed:true,request_id:id,seller_id:id,list_id:id,code:'FICTICIO',name:'Teste',kind:'plan',scope_unit:'institution',min_quantity:1,max_quantity:2,valid_from:'2026-12-24',valid_until:'2026-12-25',discount_bp:1000,items:[{item_id:id2,price_from:'2026-12-24',quantity:1,module_id:id2,module_code:'client-forged'}]};
 const request=new Request('https://fixture.invalid/v1/commercial-offers',{method:'POST'});
 let called=0;
 const context={path:'/v1/commercial-offers',request,execute:async(_sql,_tenant,_user,query,params,serial)=>{
  called++;if(called===1)return {role:'owner'};assert.match(query,/run_contract_command/);assert.equal(serial,true);const data=JSON.parse(params[2]);assert.equal(data.items[0].module_code,'anna-display');return {rows:[{item:{offer_id:id2},reused:false}]};
 },body:async()=>body,fail,send,masterLicenseModules:async()=>[{id:id2,code:'anna-display'}]};
 assert.equal((await offerRoute(context)).status,201);
 await assert.rejects(offerRoute({...context,execute:async()=>({role:'registry_editor'})}),e=>e.status===403);
});
test('contract and offer forms share retry guard; payment is not included',async()=>{
 const paths=['contracts','contracts/'+id+'/advance','contracts/'+id+'/amendments','contract-amendments/'+id+'/decide','license-rights','license-rights/'+id+'/revoke','license-allocations','license-allocations/'+id+'/release','commercial-offers','commercial-offers/'+id+'/contract','commercial-offers/'+id+'/promotions','commercial-offers/'+id+'/revoke'];
 const cache=createCommercialRetry();
 for(const route of paths){const x=await cache.prepare('/v1/'+route,'POST',{request_id:id,title:'Fictício'});assert.equal(x.id,id);assert.equal((await cache.prepare('/v1/'+route,'POST',{request_id:id2,title:'Fictício'})).id,id);}
 assert.equal(await cache.prepare('/v1/infinitepay-checkouts','POST',{request_id:id}),null);
});
