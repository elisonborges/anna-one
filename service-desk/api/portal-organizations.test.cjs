'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {createOrganizationHandler,accessProbe}=require('./portal-organizations.cjs');
const master='11111111-1111-4111-8111-111111111111',local='22222222-2222-4222-8222-222222222222',org='33333333-3333-4333-8333-333333333333',parent='44444444-4444-4444-8444-444444444444',foreign='55555555-5555-4555-8555-555555555555';
function fakePool(){const calls=[];return{calls,factory:()=>({connect:async()=>({query:async(sql,args)=>{calls.push([sql,args]);if(sql.includes('pg_roles'))return {rows:[{rolname:'anna_sd_app_login'}]};if(sql.includes('portal_org_links'))return {rows:[{links:[]}]};if(sql.includes('portal_manage_org'))return {rows:[{result:{id:org,active:true}}]};if(sql.includes('portal_access_probe'))return {rows:[{allowed:true}]};return {rows:[]}},release(){}})})}}
const principal={status:200,master:true,centralId:master,localId:local};
test('Only Master links canonical institutions, with explicit confirmation and no arbitrary names',async()=>{
 const pool=fakePool(),handler=createOrganizationHandler(pool.factory,{catalog:async id=>{assert.equal(id,master);return [{id:org,name:'Unidade validada',parent_id:parent,effective:false}]}});
 async function call(method,body,who=principal){let status,data;const req={method,async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify(body||{}))}};await handler(req,{writeHead:s=>status=s,end:x=>data=JSON.parse(x)},who);return{status,data}}
 assert.equal((await call('GET',null,{...principal,master:false})).status,403);
 const get=await call('GET');assert.equal(get.status,200);assert.equal(get.data.organizations[0].link,null);
 assert.equal((await call('POST',{id:org,action:'link',confirm:false})).status,400);
 assert.equal((await call('POST',{id:foreign,action:'link',confirm:true})).status,404);
 assert.equal((await call('POST',{id:org,action:'link',confirm:true,name:'Nome não confiável',parent_id:foreign})).status,200);
 const args=pool.calls.find(c=>c[0].includes('portal_manage_org_v2'))[1];assert.deepEqual(args,[local,org,parent,'Unidade validada','link',true]);
});
test('Hub probe neither creates identities nor grants scope',async()=>{
 const pool=fakePool();assert.equal(await accessProbe(pool.factory,{status:403}),false);
 assert.equal(await accessProbe(pool.factory,{status:200,master:false,centralId:master,scopes:[{id:org,role:'technician'}]}),true);
 assert.ok(pool.calls.some(c=>c[0]==='BEGIN READ ONLY'));assert.ok(!pool.calls.some(c=>c[0].includes('portal_sync')));
});
