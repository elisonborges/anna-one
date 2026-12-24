import test from 'node:test';
import assert from 'node:assert/strict';
import {commercialCommand} from '../src/commercial-command.js';
const id='00000000-0000-4000-8000-000000000001',payload={title:'Proposta fictícia'};
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const send=(data,status)=>Response.json(data,{status});
test('comando parametrizado em transação serializável, retorno original e reenvio',async()=>{
 for(const reused of [false,true]){
  const result=await commercialCommand({execute:async(_sql,t,u,stmt,params,serializable)=>{
    assert.equal(t,'tenant');assert.equal(u,'actor');assert.equal(stmt,'SELECT item,reused FROM business.run_commercial_command($1,$2::uuid,$3::jsonb)');
    assert.deepEqual(params,['proposal_create',id,JSON.stringify(payload)]);assert.equal(serializable,true);
    return {role:'owner',rows:[{item:{proposal_id:id,proposal_code:'1'},reused}]};
  },sql:null,tenant:'tenant',user:'actor',fail,send},'proposal_create',id,payload,true);
  assert.equal(result.status,reused?200:201);assert.equal((await result.json()).reused,reused);
 }
});
test('resposta sem recibo nunca confirma operação',async()=>{
 await assert.rejects(commercialCommand({execute:async()=>({rows:[]}),sql:null,tenant:'t',user:'u',fail,send},'proposal_create',id,payload,true),{status:503});
});
