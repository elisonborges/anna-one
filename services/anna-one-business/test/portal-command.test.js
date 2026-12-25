import test from 'node:test';import assert from 'node:assert/strict';
import {portalCommand} from '../src/commercial-command.js';
import {createCommercialRetry} from '../../../app/business/commercial-retry.js';
import {portalScopeLabel,portalDate,portalMonth} from '../../../app/business/portal-display.js';
const id='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
test('Comandos internos do portal usam recibos persistentes, escopo e retentativa',async()=>{
 const c=createCommercialRetry();for(const path of ['portal-grants','portal-grants/'+id+'/revoke','portal-publications','portal-publications/'+id+'/revoke','accounting-pendencies','accounting-pendencies/'+id+'/close','service-portal','service-portal/'+id+'/updates']){const p='/v1/'+path;assert.equal((await c.prepare(p,'POST',{request_id:id,test:path})).id,id);assert.equal((await c.prepare(p,'POST',{request_id:other,test:path})).id,id);}
 const ctx={execute:async(_s,_t,_u,sql,args,serial)=>{assert.match(sql,/run_portal_command/);assert.equal(serial,true);assert.equal(args[0],'grant_create');return {rows:[{item:{grant_id:id},reused:true}]};},send:(v,status)=>({v,status}),fail:()=>{throw Error('unexpected')}};
 assert.deepEqual(await portalCommand(ctx,'grant_create',id,{},true),{v:{item:{grant_id:id},reused:true},status:200});
});
test('Rótulos mínimos e datas brasileiras sem alteração de identificadores',()=>{assert.equal(portalScopeLabel({id,company_id:other},1),'Concessão 2');assert.equal(portalScopeLabel({company_name:'Empresa',party_name:'Cliente'}),'Empresa / Cliente');assert.equal(portalDate('2026-12-01'),'01/12/2026');assert.equal(portalMonth('2026-12-01'),'12/2026');});
