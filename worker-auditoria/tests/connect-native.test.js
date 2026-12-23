import test from 'node:test';
import assert from 'node:assert/strict';
import {handleConnectNative} from '../src/connect-native.js';
const actor='11111111-1111-4111-8111-111111111111',org='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',contract='reception-flow';
const env={DATABASE_URL:'test-only',APP_ORIGIN:'https://annaone.com.br'};
let calls=[],authorized=true,dbResult={contract_code:contract,state:'observed',enabled:false,available:false,revision:'0',can_change:true,can_enable:true};
const deps={verify:async()=>{if(!authorized)throw Error('invalid');return {userId:actor}},neon:()=>async(parts,...args)=>{calls.push(args);return [{result:dbResult}]}};
function invoke({method='GET',body,query='?institution_id='+org+'&contract='+contract,origin='https://annaone.com.br',contentType='application/json'}={}){const url=new URL('https://worker.invalid/v1/connect/native-policy'+query);return handleConnectNative(new Request(url,{method,headers:{Origin:origin,...(body?{'Content-Type':contentType}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,{},url,deps)}
test('valid status projection is scoped and read only',async()=>{calls=[];const r=await invoke();assert.equal(r.status,200);assert.deepEqual(calls[0],[actor,org,contract,null,null,null]);assert.equal((await r.json()).enabled,false)});
test('unverified token or unapproved origin cannot reach database',async()=>{calls=[];authorized=false;assert.equal((await invoke()).status,401);authorized=true;assert.equal((await invoke({origin:'https://attacker.invalid'})).status,403);assert.equal(calls.length,0)});
test('explicit mutation only uses verified actor and revision',async()=>{const body={institution_id:org,contract,enabled:true,expected_enabled:false,expected_revision:'0'};calls=[];assert.equal((await invoke({method:'POST',body:{...body,actor_id:org}})).status,400);assert.equal(calls.length,0);dbResult={...dbResult,enabled:true,revision:'1'};assert.equal((await invoke({method:'POST',body})).status,200);assert.deepEqual(calls.at(-1),[actor,org,contract,true,false,'0'])});
test('native denial and conflict fail closed',async()=>{dbResult=null;assert.equal((await invoke()).status,403);dbResult={error:'state_conflict'};assert.equal((await invoke()).status,409)});
