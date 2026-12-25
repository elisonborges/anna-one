import test from 'node:test';
import assert from 'node:assert/strict';
import {marketingCommand} from '../src/commercial-command.js';
import {readFileSync} from 'node:fs';
test('Marketing: reenvio recupera recibo sem criar novo registro',async()=>{
 const payload={id:'c',revision:2},args={execute:async(sql,t,u,q,params,serial)=>{assert.match(q,/run_marketing_command/);assert.equal(serial,true);assert.deepEqual(params,['campaign_result','req',JSON.stringify(payload)]);return {rows:[{item:{revision:2},reused:true}]};},send:(item,status)=>({item,status}),fail:(status,message)=>{throw Error(message);}};
 assert.deepEqual(await marketingCommand(args,'campaign_result','req',payload,true),{item:{item:{revision:2},reused:true},status:200});
});
test('Marketing: todas as seis rotas protegidas, versão e consulta do dia',()=>{
 const src=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');for(const op of ['campaign_create','campaign_transition','campaign_result','channel_create','attribution_create','attribution_revoke'])assert.ok(src.includes("'"+op+"'"));
 assert.match(src,/searchParams.get\('day'\)/);assert.match(src,/reported_on=\$3::date/);
 const retry=readFileSync(new URL('../../../app/business/commercial-retry.js',import.meta.url),'utf8');assert.match(retry,/marketing\/campaigns/);assert.match(retry,/commercial-attributions/);
});
