import test from 'node:test';
import assert from 'node:assert/strict';
import {personnelCommand} from '../src/commercial-command.js';
import {createCommercialRetry} from '../../../app/business/commercial-retry.js';
import {parsePayrollFile} from '../../../app/business/payroll.js';
const id='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
test('17 personnel commands preserve pending operation IDs',async()=>{
 const cache=createCommercialRetry();
 const paths=['hr/grants','hr/grants/'+id+'/revoke','hr/positions','hr/relationships','hr/relationships/'+id+'/movements','dp/profiles','dp/assignments','dp/assignments/'+id+'/close','dp/absences','dp/absences/'+id+'/resolve','payroll/grants','payroll/grants/'+id+'/revoke','payroll/periods','payroll/batches',...['decision','integrate','handoff'].map(x=>'payroll/batches/'+id+'/'+x)];
 for(const p of paths){const a=await cache.prepare('/v1/'+p,'POST',{request_id:id,fixture:'test'});assert.equal(a.id,id);assert.equal((await cache.prepare('/v1/'+p,'POST',{request_id:other,fixture:'test'})).id,id);}
});
test('dispatcher requires a confirmed serializable receipt and returns replay metadata only',async()=>{
 const r=await personnelCommand({execute:async(_s,_t,_u,sql,params,serial)=>{assert.match(sql,/run_personnel_command/);assert.equal(serial,true);assert.equal(params[0],'payroll_integrate');return {rows:[{item:{batch_id:other},reused:true}]};},send:(value,status)=>({value,status}),fail:()=>{throw Error('unexpected');}},'payroll_integrate',id,{id:other},false);
 assert.equal(r.status,200);assert.equal(r.value.item.batch_id,other);
});
test('payroll JSON rejects personal extra fields and only accepts aggregate record shape',()=>{
 const line={kind:'tax',payee_id:id,amount:'12.34',issued_on:'2026-12-01',due_on:'2026-12-15'};
 assert.deepEqual(parsePayrollFile(JSON.stringify([line])),[line]);assert.throws(()=>parsePayrollFile(JSON.stringify([{...line,cpf:'private'}])));assert.throws(()=>parsePayrollFile('[]'));
});
