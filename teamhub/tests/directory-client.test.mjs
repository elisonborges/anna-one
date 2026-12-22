import test from 'node:test';import assert from 'node:assert/strict';import {createDirectoryClient,hashEmail,withinCentralRole,cappedDirectoryRole} from '../directory-client.mjs';
const inst='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002',person='00000000-0000-4000-8000-000000000003';
const email='staff@example.test',fakeKey='ns_'+'a'.repeat(64);
const row={user_id:person,role:'manager',email_hash:hashEmail(email)};
const response=(members,extra={})=>Response.json({scope:'nexus-directory-v1',institution_id:inst,members,hasMore:false,nextCursor:null,...extra});
test('fresh per-institution checks observe revocation and never use a cached allow',async()=>{
 let enabled=true;const c=createDirectoryClient({key:()=>fakeKey,fetcher:async(url,opts)=>{assert.match(url,/\/v1\/nexus\/directory$/);assert.equal(opts.headers.Authorization,'NexusService '+fakeKey);const b=JSON.parse(opts.body);assert.equal(b.institutionId,inst);assert.deepEqual(b.subjects,[person]);return response(enabled?[row]:[])}});
 assert.equal((await c.check(inst,[person])).get(person).role,'manager');enabled=false;assert.equal((await c.check(inst,[person])).size,0)
});
test('bad service response, foreign institution or recipient rejected',async()=>{
 const invalid=[response([row],{institution_id:other}),response([{...row,user_id:other}]),response([row],{hasMore:true})];
 for(const reply of invalid){const c=createDirectoryClient({key:()=>fakeKey,fetcher:async()=>reply});await assert.rejects(c.check(inst,[person]),{status:503})}
});
test('no secret or provider outage fails closed',async()=>{
 const missing=createDirectoryClient({key:()=>'',fetcher:()=>{throw Error('must not call')}});
 await assert.rejects(missing.check(inst,[person]),{status:503});
 const unavailable=createDirectoryClient({key:()=>fakeKey,fetcher:async()=>{throw Error('network')}});
 await assert.rejects(unavailable.lookup(inst,email),{status:503});
});
test('verified email lookup checks exact normalized hash and role does not elevate',async()=>{
 const c=createDirectoryClient({key:()=>fakeKey,fetcher:async()=>response([row])});
 assert.equal((await c.lookup(inst,' STAFF@example.test ')).user_id,person);
 await assert.rejects(c.lookup(inst,'other@example.test'),{status:503});
 assert.equal(withinCentralRole('admin','manager'),false);assert.equal(withinCentralRole('member','manager'),true);
 assert.equal(cappedDirectoryRole('admin','teacher'),'member');assert.equal(cappedDirectoryRole('guest','manager'),'guest');
});
test('roster pages are complete or rejected before synchronization',async()=>{
 let i=0;const c=createDirectoryClient({key:()=>fakeKey,fetcher:async()=>{i++;return i===1?response([{...row,email,display_name:'A'}],{hasMore:true,nextCursor:person}):response([{...row,user_id:other,email,display_name:'B'}])}});
 assert.equal((await c.roster(inst)).length,2);
 const bad=createDirectoryClient({key:()=>fakeKey,fetcher:async()=>response([{...row,email:'changed@example.test',display_name:'A'}])});
 await assert.rejects(bad.roster(inst),{status:503});
});
