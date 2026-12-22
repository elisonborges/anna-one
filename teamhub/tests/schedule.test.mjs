import test from 'node:test';
import assert from 'node:assert/strict';
import {activePlan,validatePlan,analyzePlan,handleSchedule} from '../schedule.mjs';
const ids=['a','b','c','d','e'];
const tasks=ids.map(id=>({id,title:id,status:id==='a'?'done':'todo'}));
const entry=(task_id,start,end,predecessors=[],milestone=false)=>({task_id,start,end,milestone,predecessors});
const plan=[entry('a','2027-01-01','2027-01-03'),entry('b','2027-01-04','2027-01-07',['a']),entry('c','2027-01-04','2027-01-05',['a']),entry('d','2027-01-08','2027-01-08',['b','c'],true)];
test('CPM computes longest chain, zero-day milestones, slack and unfinished predecessors',()=>{
 const result=analyzePlan(plan,tasks);assert.equal(result.duration_days,7);
 const items=Object.fromEntries(result.items.map(x=>[x.task_id,x]));
 assert.deepEqual(result.items.filter(x=>x.critical).map(x=>x.task_id),['a','b','d']);assert.equal(items.c.slack_days,2);
 assert.equal(items.d.duration_days,0);assert.equal(items.d.waiting,true);assert.equal(items.b.waiting,false);assert.equal(items.d.date_conflict,false);
});
test('date overlap is visible and does not change existing deadline or task status',()=>{
 const p=structuredClone(plan);p[1].start='2027-01-03';
 assert.equal(analyzePlan(p,tasks).items.find(x=>x.task_id==='b').date_conflict,true);assert.equal(tasks[1].status,'todo');
});
test('reject circular links, self dependency, cross-project IDs, duplicate rows and missing predecessors',()=>{
 for(const p of [
  [entry('a','2027-01-01','2027-01-01',['a'])],
  [entry('a','2027-01-01','2027-01-01',['b']),entry('b','2027-01-02','2027-01-02',['a'])],
  [entry('foreign','2027-01-01','2027-01-01')],
  [plan[0],plan[0]],
  [entry('a','2027-01-01','2027-01-01',['e'])],
  [entry('a','2027-01-01','2027-01-01',['b','b']),plan[1]]
 ])assert.throws(()=>validatePlan(p,tasks),e=>e.status===400);
});
test('reject invalid calendar days, inverted dates and multi-day milestones',()=>{
 for(const p of [entry('a','2027-02-29','2027-03-01'),entry('a','2027-01-05','2027-01-04'),entry('a','2027-01-01','2027-01-02',[],true)])
  assert.throws(()=>validatePlan([p],tasks),e=>e.status===400);
});
test('archived tasks and dangling links omitted without modifying snapshot',()=>{
 const active=activePlan(plan,tasks.filter(t=>t.id!=='a'));
 assert.equal(active.length,3);assert.deepEqual(active[0].predecessors,[]);assert.deepEqual(plan[1].predecessors,['a']);
 assert.doesNotThrow(()=>analyzePlan(active,tasks.filter(t=>t.id!=='a')));
});
test('empty schedule and parallel tasks are valid',()=>{
 assert.deepEqual(analyzePlan([],tasks),{duration_days:0,items:[]});
 assert.equal(analyzePlan([plan[0],entry('e','2027-01-01','2027-01-04')],tasks).duration_days,4);
});
