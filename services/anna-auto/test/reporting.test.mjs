import {test} from 'node:test';import assert from 'node:assert/strict';import {report,reportCsv} from '../../../app/auto/reporting.mjs';
test('relatório consolida só a última revisão, data de entrega e valores aprovados sem caixa',()=>{
 const state={intakes:[{id:'a',code:'AU-A',vehicleId:'v',category:'preventive',createdAt:'2027-01-01T02:00:00Z'},{id:'b',code:'AU-B',vehicleId:'v',category:'evaluation',createdAt:'2027-01-01T15:00:00Z'}],vehicles:[{id:'v',plate:'TESTE-0001'}],appointments:[]};
 const work=[{intakeId:'a',revision:2,createdAt:'2027-01-01T15:00:00Z',snapshot:{order:{code:'OS-A',status:'delivered'},quote:{status:'approved',totalCents:5000}}},{intakeId:'a',revision:1,createdAt:'2026-12-31T15:00:00Z',snapshot:{order:{code:'OS-A',status:'working'},quote:{status:'approved',totalCents:5000}}},{intakeId:'b',revision:1,createdAt:'2027-01-01T15:00:00Z',snapshot:{quote:{status:'awaiting',totalCents:4000}}}];
 const out=report(state,work,{labor:[]},[],{contracts:[]},{cases:[],billing:[]},'2027-01-01','2027-01-31');
 assert.equal(out.metrics.received,1);assert.equal(out.metrics.delivered,1);assert.equal(out.metrics.deliveredCents,5000);assert.equal(out.metrics.quotePending,1);assert.equal(out.rows[0].approvedCents,0);assert.match(reportCsv(out),/Valor aprovado estimado/);assert.equal(report(state,null,{labor:[]},[],{contracts:[]},{cases:[],billing:[]},'2027-01-01','2027-01-31'),null)
});

test('adicionais aprovados aparecem separados e somam uma única vez',()=>{
 const s={intakes:[{id:'x',code:'AU-X',vehicleId:'v',category:'evaluation',createdAt:'2027-01-01T15:00:00Z'}],vehicles:[{id:'v',plate:'TESTE-0001'}],appointments:[]},e={intakeId:'x',revision:1,createdAt:'2027-01-01T15:00:00Z',snapshot:{order:{status:'working'},quote:{status:'approved',totalCents:1000}}},g={intakeId:'x',status:'approve',qty:2,unitCents:500};
 const run=(w)=>report(s,[w],{labor:[]},[],{contracts:[]},{cases:[],billing:[]},'2027-01-01','2027-01-31',[g]);
 assert.equal(run(e).rows[0].approvedCents,2000);const delivered={...e,snapshot:{...e.snapshot,order:{status:'delivered',code:'OS-X'},supplements:[{qty:2,unitCents:500}]}};assert.equal(run(delivered).rows[0].approvedCents,2000);assert.equal(run(delivered).metrics.deliveredCents,2000);
});

test('OS cancelada não entra nas abertas, entregas ou no valor previsto',()=>{const state={intakes:[{id:'x',code:'AU-X',vehicleId:'v',category:'evaluation',createdAt:'2027-01-01T15:00:00Z'}],vehicles:[{id:'v',plate:'TESTE-0001'}],appointments:[]},work=[{intakeId:'x',revision:2,createdAt:'2027-01-01T16:00:00Z',snapshot:{order:{code:'OS-X',status:'canceled'},quote:{status:'approved',totalCents:5000}}}];const r=report(state,work,{labor:[]},[],{contracts:[]},{cases:[],billing:[]},'2027-01-01','2027-01-31');assert.equal(r.metrics.open,0);assert.equal(r.metrics.canceled,1);assert.equal(r.metrics.deliveredCents,0);assert.equal(r.rows[0].approvedCents,0);assert.match(reportCsv(r),/Cancelada/);});
