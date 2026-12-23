'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {createInventoryHistory}=require('./inventory-history.cjs');
const org='11111111-1111-4111-8111-111111111111',asset='22222222-2222-4222-8222-222222222222',localId='33333333-3333-4333-8333-333333333333',other='44444444-4444-4444-8444-444444444444';
const path='/v1/inventory/assets/'+asset+'/history';
function fixture({principal={status:200,localId,master:false,scopes:[{id:org,role:'technician'}]},inventoryError=0,data={enabled:true,items:[],has_more:false}}={}){
 const calls=[];const handler=createInventoryHistory(()=>{}, {}, {
  authorizePortal:async(_,token)=>{calls.push(['portal',token]);return principal;},
  inventoryRead:async(value)=>{calls.push(['inventory',value]);if(inventoryError)throw Object.assign(Error('denied'),{status:inventoryError,code:'inventory_access_required'});return {id:asset};},
  withRole:async(_,role,write,fn)=>{calls.push(['tx',role,write]);return fn({query:async(sql,args)=>{calls.push([sql,args]);return {rows:[{data}]};}});}
 });
 return {calls,run:async({method='GET',institution=org,url=path}={})=>{const output={};await handler({method,headers:{authorization:'Bearer test.token.sig','x-institution-id':institution},url},{writeHead:(status,headers)=>Object.assign(output,{status,headers}),end:b=>output.data=JSON.parse(b)},path);return output;}};
}
test('history requires fresh central authorization and a distinct Inventory asset verification',async()=>{
 const f=fixture();const result=await f.run({url:path+'?offset=20'});assert.equal(result.status,200);assert.equal(result.headers['Cache-Control'],'no-store');
 assert.deepEqual(f.calls[1],['inventory',{org,assetId:asset,authorization:'Bearer test.token.sig'}]);assert.deepEqual(f.calls[2],['tx','api',false]);assert.deepEqual(f.calls.at(-1)[1],[org,asset,20]);
});
test('history denies unauthenticated, revoked, foreign organization and no Inventory permission before SQL',async()=>{
 for(const status of [401,403,503]){const f=fixture({principal:{status}});assert.equal((await f.run()).status,status);assert.equal(f.calls.length,1);}
 const foreign=fixture();assert.equal((await foreign.run({institution:other})).status,403);assert.equal(foreign.calls.length,1);
 for(const status of [403,404,503]){const f=fixture({inventoryError:status});assert.equal((await f.run()).status,status);assert.equal(f.calls.length,2);}
});
test('history accepts master and preserves disabled status; refuses writes and malformed parameters',async()=>{
 const f=fixture({principal:{status:200,localId,master:true,scopes:[]},data:{enabled:false,items:[],has_more:false}});
 assert.equal((await f.run()).data.enabled,false);const before=f.calls.length;
 for(const url of [path+'?offset=-1',path+'?offset=100001',path+'?offset=abc'])assert.equal((await f.run({url})).status,400);
 assert.equal((await f.run({method:'POST'})).status,405);assert.equal(f.calls.length,before);
});
