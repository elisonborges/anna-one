import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveNexusContext} from '../src/nexus-context.js';
const id='00000000-0000-4000-8000-000000000001';
const base={id,email:'user@example.test',name:'Synthetic',verified:true,banned:false};
function mock(outputs){const queries=[];const sql=async(parts,...args)=>{queries.push({sql:parts.join('?'),args});return outputs.shift()};return {sql,queries}}
test('verified manager gets exactly the institution-specific authorized scopes',async()=>{
 const {sql,queries}=mock([[base],[{ok:false}],[{institution_id:'one',name:'One',role:'manager'},{institution_id:'two',name:'Two',role:'teacher'}]]);
 const r=await resolveNexusContext(sql,id);
 assert.equal(r.scope,'nexus-context-v1');assert.equal(r.master,false);assert.deepEqual(r.institutions.map(x=>x.institution_id),['one','two']);
 assert.match(queries[2].sql,/mo.code='nexus'/);assert.match(queries[2].sql,/up.enabled=true/);assert.match(queries[2].sql,/parent.status='active'/);assert.match(queries[2].sql,/mb.active=true/);
});
test('Master scopes active institutions without memberships',async()=>{
 const {sql,queries}=mock([[base],[{ok:true}],[{institution_id:'one',name:'One',role:'master'}]]);
 const r=await resolveNexusContext(sql,id);assert.equal(r.master,true);assert.equal(r.institutions[0].role,'master');assert.match(queries[2].sql,/status='active'/);
});
test('absent, unverified and banned identities denied before scope lookup',async()=>{
 for(const rows of [[],[{...base,verified:false}],[{...base,banned:true}]]){const {sql,queries}=mock([rows]);assert.equal(await resolveNexusContext(sql,id),null);assert.equal(queries.length,1)}
});
test('no central module permission produces empty scopes',async()=>{const {sql}=mock([[base],[{ok:false}],[]]);assert.deepEqual((await resolveNexusContext(sql,id)).institutions,[])});
