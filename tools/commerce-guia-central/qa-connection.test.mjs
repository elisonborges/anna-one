import test from 'node:test';
import assert from 'node:assert/strict';
import {validateQaUrl, verifiedQuery} from './qa-connection.mjs';
const host='ep-synthetic-qa.c-2.sa-east-1.aws.neon.tech',database='commerce',role='anna_guia_qa_master_login',marker='40000000-0000-4000-8000-000000000001';
const url='postgresql://'+role+':fixture@'+host+'/'+database+'?sslmode=require';
const valid={url,host,database,role,marker};
test('isolated host database and role must all match',()=>{
 assert.equal(validateQaUrl(valid),url);
 for(const change of [{host:'ep-production.c-2.sa-east-1.aws.neon.tech'},{role:'commerce_owner'},{database:'neondb'},{marker:''},{url:url.replace('postgresql:','https:')},{url:url.replace(':fixture','')},{url:url.replace(host,host+'.evil.example')}])assert.throws(()=>validateQaUrl({...valid,...change}));
});
test('missing or wrong database marker fails before commands',async()=>{
 for(const rows of [[],[{confirmed:false}],[{confirmed:'true'}]]){let queries=0;
 await assert.rejects(verifiedQuery({...valid,schema:'anna_commerce_guia_link',connect:()=>({query:async()=>{queries++;return rows}})}));
 assert.equal(queries,1);
 }
});
test('wrong host or role never creates connector',async()=>{
 let opened=false;
 await assert.rejects(verifiedQuery({...valid,role:'commerce_owner',schema:'anna_commerce_guia_link',connect:()=>{opened=true}}));
 assert.equal(opened,false);
});
test('attestation precedes command and only requested schema is allowed',async()=>{
 const calls=[];const q=await verifiedQuery({...valid,schema:'anna_commerce_guia_link',connect:()=>({query:async(sql,args)=>{calls.push([sql,args]);return [{confirmed:true}]}})});
 await q('SELECT command()',[]);
 assert.deepEqual(calls,[['SELECT anna_commerce_guia_link.qa_verify($1::uuid) AS confirmed',[marker]],['SELECT command()',[]]]);
 await assert.rejects(verifiedQuery({...valid,schema:'public;--',connect:()=>{throw Error('unexpected')}}));
});
