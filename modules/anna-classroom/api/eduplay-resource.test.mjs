import test from 'node:test';import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {parseEduplayResource,inspectEduplayResource,linkEduplayResource} from './eduplay-resource.mjs';
const token='b'.repeat(64),link='https://eduplay.annaone.com.br/study-lab/#p='+token,digest=createHash('sha256').update(token).digest('hex'),now=1000;
const options={authorization:'Bearer fixture',institutionId:'annA',now};
const response={kind:'studies',id:digest,title:'Estudo QA',version:1,expiresAt:now+10000};
test('Classroom accepts exact EduPlay paths and revocable fragment, never portable or arbitrary URLs',()=>{
 for(const path of ['interactive-games','mission-lab','interactive-lessons','study-lab'])assert.equal(parseEduplayResource('https://eduplay.annaone.com.br/'+path+'/#p='+token).token,token);
 for(const value of [link.replace('https:','http:'),link.replace('#p=','#j='),link.replace('/#','/?x=1#'),link.replace('eduplay.','evil.'),link.replace('study-lab','other'),link.replace('https://','https://user@')])assert.throws(()=>parseEduplayResource(value),e=>e.status===400);
});
test('verification forwards only Portal bearer and institution to fixed service, does not forward learner data',async()=>{
 const r=await inspectEduplayResource(link,{...options,fetcher:async(url,o)=>{assert.equal(url,'https://anna-eduplay-live.elisonborg.workers.dev/studies/inspect');assert.equal(o.redirect,'error');assert.equal(o.headers.Authorization,'Bearer fixture');assert.deepEqual(JSON.parse(o.body),{organizationId:'annA',token});return Response.json({...response,private:'hidden',questions:[1]})}});
 assert.deepEqual(r,{url:link,kind:'studies',title:'Estudo QA',version:1,expiresAt:11000});assert.equal(r.questions,undefined);
});
test('fails closed for revoked foreign missing malformed responses and network',async()=>{
 for(const status of [401,403,404])await assert.rejects(inspectEduplayResource(link,{...options,fetcher:async()=>Response.json({}, {status})}),e=>e.status===403);
 for(const value of [{...response,id:'invalid'},{...response,kind:'games'},{...response,expiresAt:1000}])await assert.rejects(inspectEduplayResource(link,{...options,fetcher:async()=>Response.json(value)}),e=>e.status===403);
 await assert.rejects(inspectEduplayResource(link,{...options,fetcher:async()=>{throw Error('network')}}),e=>e.status===503);
});
test('link transaction blocks due date beyond validity and scoped duplicate changes',async()=>{
 const route={institutionId:'anna',userId:'actor',lessonId:'lesson',resource:{url:link,title:'QA',expiresAt:Date.parse('2027-01-01T00:00:00Z')},instructions:'Revisar',dueAt:null};
 let calls=[];const client={query:async(sql,args)=>{calls.push(sql);if(sql.includes('AS allowed'))return {rows:[{allowed:true}]};if(sql.startsWith('SELECT id,title'))return {rowCount:1,rows:[{id:'existing',title:'QA',lesson_id:'lesson',created_at:'now',instructions:'Revisar',due_at:null,student_visible:false}]};return {rows:[],rowCount:0}}};
 await assert.rejects(linkEduplayResource(client,{...route,dueAt:'2027-02-01T00:00:00.000Z'}),e=>e.status===400);assert.equal(calls.length,0);
 const r=await linkEduplayResource(client,route);assert.equal(r.reused,true);assert.equal(r.item.id,'existing');assert.ok(calls.some(s=>s.includes('pg_advisory_xact_lock')));assert.equal(calls.at(-1),'COMMIT');
 await assert.rejects(linkEduplayResource(client,{...route,instructions:'Mudou'}),e=>e.status===409);assert.equal(calls.at(-1),'ROLLBACK');
});
