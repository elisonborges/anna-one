import test from 'node:test';
import assert from 'node:assert/strict';
import {supplyCommand} from '../src/commercial-command.js';
import {createCommercialRetry} from '../../../app/business/commercial-retry.js';
import {readFileSync} from 'node:fs';
const id='00000000-0000-4000-8000-000000000001',id2='00000000-0000-4000-8000-000000000002';
test('15 supply commands retain pending identifiers without including provider payments',async()=>{
 const paths=['purchase-requests','purchase-requests/'+id+'/advance','purchase-requests/'+id+'/quotes','purchase-requests/'+id+'/orders','purchase-orders/'+id+'/decide','purchase-orders/'+id+'/receipts','purchase-receipts/'+id+'/payable','purchase-receipts/'+id+'/review','stock-products','warehouses','stock-movements/'+id,'stock-controls','assets','assets/'+id+'/movements','asset-lifecycle/'+id];
 const cache=createCommercialRetry();for(const path of paths){const a=await cache.prepare('/v1/'+path,'POST',{request_id:id,test:'fixture'});assert.equal(a.id,id);assert.equal((await cache.prepare('/v1/'+path,'POST',{request_id:id2,test:'fixture'})).id,id);}
 assert.equal(await cache.prepare('/v1/infinitepay-checkouts','POST',{request_id:id}),null);
});
test('dispatcher uses serializable transaction with exact receipt and replay',async()=>{
 const response=(value,status)=>({value,status});
 const r=await supplyCommand({execute:async(_sql,_tenant,_user,query,params,serial)=>{assert.match(query,/run_supply_command/);assert.equal(serial,true);assert.deepEqual(params,['receipt_review',id,'{"id":"'+id2+'","corrected_total":"99.99"}']);return {rows:[{item:{review_id:id2},reused:true}]};},send:response,fail:()=>{throw Error('unexpected');}},'receipt_review',id,{id:id2,corrected_total:'99.99'},true);
 assert.equal(r.status,200);assert.equal(r.value.item.review_id,id2);
});
test('Inventory reference accepts only documented canonical label and protected portal path, never arbitrary destination',()=>{
 const js=readFileSync(new URL('../../../app/business/business.js',import.meta.url),'utf8');
 const src=js.split('function inventoryReferenceControl(value)')[1].split('async function showAsset')[0];
 const fn=new Function('node','value','return (function(value)'+src+')(value)');
 const node=(tag,text)=>({tag,text,children:[],append(...x){this.children.push(...x);}});
 assert.equal(fn(node,'INV-ABCD-1234-5678').children[0].href,'https://annaone.com.br/inventory/?asset=INV-ABCD-1234-5678');
 for(const v of ['https://example.invalid/','INV-ABCD-1234-5678?x=1','NF 12345',null])assert.equal(fn(node,v).children.length,0);
});
