import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {fiscalPreparationCommand} from '../src/commercial-command.js';
test('Operações fiscais recuperam recibos sem afirmar emissão ou cálculo oficial',async()=>{
 const p={id:'fixture',revision:2},arg={execute:async(s,t,u,q,params,serial)=>{assert.match(q,/run_tax_preparation_command/);assert.equal(serial,true);assert.deepEqual(params,['preparation_review','req',JSON.stringify(p)]);return {rows:[{item:{id:'r'},reused:true}]};},send:(body,status)=>({body,status}),fail:(s,m)=>{throw Error(m);}};
 assert.deepEqual(await fiscalPreparationCommand(arg,'preparation_review','req',p,true),{body:{item:{id:'r'},reused:true,official_calculation:false,official_issuance:false},status:200});
 const src=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');for(const key of ['rule_create','rule_review','tax_simulate','preparation_create','preparation_review','preparation_withdraw'])assert.ok(src.includes("'"+key+"'"));
 const retry=readFileSync(new URL('../../../app/business/commercial-retry.js',import.meta.url),'utf8');assert.match(retry,/fiscal-preparations/);assert.match(retry,/tax\/simulations/);
});
