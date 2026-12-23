'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');const {reportFilters,validSettings}=require('./reports.cjs');
test('report date, filter, pagination and bounded export validation',()=>{
 assert.deepEqual(reportFilters('/api/v1/reports?from=2027-01-01&to=2027-01-31&priority=high&page=2'),['2027-01-01','2027-01-31','all','all','high',2,50,null,'real']);
 assert.equal(reportFilters('/?export=1')[6],1000);assert.equal(reportFilters('/?protocol=ao-26-000001')[7],'AO-26-000001');
 for(const q of ['from=2027-02-30','from=2027-02-01&to=2027-01-01','page=0','page=1000001','page=2&export=1','status=bad','focus=bad','priority=bad'])assert.throws(()=>reportFilters('/?'+q));
});
test('SLA alerts require explicit boolean and bounded integer lead time',()=>{assert.equal(validSettings({enabled:true,warning_minutes:30}),true);for(const b of [{enabled:'true',warning_minutes:30},{enabled:true,warning_minutes:0},{enabled:true,warning_minutes:1441},{enabled:true,warning_minutes:1.5},null])assert.equal(validSettings(b),false);});
