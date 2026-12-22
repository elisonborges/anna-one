import test from 'node:test';import assert from 'node:assert/strict';import {qualityMetrics,qualityRange,validateQualityPolicy} from '../production-quality.mjs';
const row={quality_enabled:true,gross:180,classified:100,first_approved:70,first_rejected:10,rework_requested:20,rework_recovered:5,rework_rejected:2,rework_open:13,awaiting_qty:40,pending_qty:30,rejected_entries_qty:10,enabled:true,max_reject_pct:10,max_rework_pct:15,max_pending_days:2,old_inspection:1,old_approval:0,old_rework:1};
test('quality metrics separate approved first pass, recovered, rejected, outstanding and pending',()=>{
 const {metrics:m,alerts}=qualityMetrics(row);
 assert.equal(m.first_pass_pct,70);assert.equal(m.final_yield_pct,75);assert.equal(m.reject_pct,12);assert.equal(m.rework_pct,20);
 assert.equal(m.final_approved,75);assert.equal(m.final_rejected,12);assert.equal(m.rework_open,13);
 assert.deepEqual(alerts.map(x=>x.code),['reject','rework','inspection','rework_age']);
});
test('no classified base is unknown, not perfect quality or zero defect',()=>{
 const m=qualityMetrics({quality_enabled:true,classified:0,enabled:true,max_reject_pct:0,max_rework_pct:0});
 assert.equal(m.metrics.first_pass_pct,null);assert.equal(m.metrics.final_yield_pct,null);assert.equal(m.alerts.length,0);
});
test('disabled policy suppresses threshold alert, not integrity warning',()=>{
 const r=qualityMetrics({...row,enabled:false,integrity_issues:1});assert.deepEqual(r.alerts.map(x=>x.code),['integrity']);
});
test('quality disabled cannot trigger rejection/rework thresholds',()=>{
 assert.deepEqual(qualityMetrics({...row,quality_enabled:false}).alerts.map(x=>x.code),['inspection','rework_age']);
});
test('threshold values validated and equality not an exceedance',()=>{
 assert.deepEqual(validateQualityPolicy({enabled:true,max_reject_pct:0,max_rework_pct:12.5,max_pending_days:2}),{enabled:true,max_reject_pct:0,max_rework_pct:12.5,max_pending_days:2});
 for(const b of [{enabled:true,max_reject_pct:null,max_rework_pct:null,max_pending_days:null},{enabled:true,max_reject_pct:101,max_rework_pct:5,max_pending_days:2},{enabled:true,max_reject_pct:1.234,max_rework_pct:5,max_pending_days:2},{enabled:true,max_reject_pct:10,max_rework_pct:5,max_pending_days:0}])assert.throws(()=>validateQualityPolicy(b));
 assert.ok(!qualityMetrics({...row,max_reject_pct:12,max_rework_pct:20}).alerts.some(a=>a.code==='reject'||a.code==='rework'));
});
test('quality date range includes current local day',()=>{assert.deepEqual(qualityRange('2027-01-10',7),{start:'2027-01-04',end:'2027-01-10',days:7});assert.throws(()=>qualityRange('2027-01-10',14))});
