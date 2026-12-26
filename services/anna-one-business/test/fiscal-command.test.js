import test from 'node:test';
import assert from 'node:assert/strict';
import {fiscalCommand} from '../src/commercial-command.js';
import {createCommercialRetry} from '../../../app/business/commercial-retry.js';
import {readFileSync} from 'node:fs';
const id='00000000-0000-4000-8000-000000000001',id2='00000000-0000-4000-8000-000000000002';
const paths=['documents','documents/'+id+'/versions','fiscal-profiles','fiscal-obligations','fiscal-obligations/'+id+'/close','fiscal-documents','fiscal-documents/'+id+'/cancel-record'];
test('seven GED/fiscal commands reuse pending ID, excluding checkout and external issuance',async()=>{
 const cache=createCommercialRetry();for(const path of paths){const a=await cache.prepare('/v1/'+path,'POST',{request_id:id,fixture:'test'});assert.equal(a.id,id);assert.equal((await cache.prepare('/v1/'+path,'POST',{request_id:id2,fixture:'test'})).id,id);}
 assert.equal(await cache.prepare('/v1/infinitepay-checkouts','POST',{request_id:id}),null);
});
test('document dispatcher returns only response receipt metadata, serializable and replay',async()=>{
 const r=await fiscalCommand({execute:async(_sql,_tenant,_user,query,params,serial)=>{assert.match(query,/run_fiscal_command/);assert.equal(serial,true);assert.deepEqual(params,['ged_upload',id,JSON.stringify({id:id2,content:'JVBERi0xLjQ='})]);return {rows:[{item:{version_id:id2,version_no:2,sha256_hex:'f'.repeat(64)},reused:true}]};},send:(value,status)=>({value,status}),fail:()=>{throw Error('unexpected');}},'ged_upload',id,{id:id2,content:'JVBERi0xLjQ='},true);
 assert.equal(r.status,200);assert.ok(!JSON.stringify(r).includes('JVBER'));
});
test('all 70 workspace views are retained in 13 navigable groups; versioned CSS and compact fiscal fields',()=>{
 const html=readFileSync(new URL('../../../app/business/index.html',import.meta.url),'utf8'),js=readFileSync(new URL('../../../app/business/business.js',import.meta.url),'utf8'),css=readFileSync(new URL('../../../app/business/business.css',import.meta.url),'utf8');
 const nav=html.split('id="business-nav"')[1].split('</nav>')[0];
 const views=[...nav.matchAll(/data-view="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(views.length,70);assert.equal(new Set(views).size,70);assert.ok(views.includes("pending-center")&&views.includes("implementation-guide"));
 assert.equal((nav.match(/name="business-areas"/g)||[]).length,13);
 for(const view of views)assert.ok(html.includes('id="view-'+view+'"'),view);
 assert.match(html,/business\.css\?v=119-r20/);
 assert.match(js,/syncBusinessNavigation\(view\)/);assert.match(js,/window\.scrollTo\(0,0\)/);
 assert.match(css,/max-height:calc\(100dvh - 94px\)/);assert.match(css,/ab-field-narrow\{grid-column:span 1/);
 assert.match(css,/business-sidebar\[data-open=false\] #business-nav\{display:none\}/);
});
