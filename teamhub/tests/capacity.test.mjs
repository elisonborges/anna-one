import test from 'node:test';import assert from 'node:assert/strict';
import {weekRange,validateMinutes,distributeCapacity} from '../capacity.mjs';
const range=weekRange('2027-01-06');
const members=[{auth_subject:'a',display_name:'A',weekly_minutes:600},{auth_subject:'b',display_name:'B',weekly_minutes:240},{auth_subject:'c',display_name:'C',weekly_minutes:null}];
const item=(id,fields)=>({id,kind:'task',estimated_minutes:600,due_date:'2027-01-06',assignees:['a'],...fields});
test('week is Monday–Sunday, validates requested dates',()=>{assert.deepEqual(range,{start:'2027-01-04',end:'2027-01-10'});assert.throws(()=>weekRange('2027-01-06','2027-01-05'));assert.throws(()=>weekRange('2027-01-06','2027-02-29'))});
test('shared assignment deduplicates and divides effort without double counting',()=>{
 const r=distributeCapacity([item('1',{assignees:['a','a','b']})],members,range);
 assert.equal(r.members.find(x=>x.auth_subject==='a').load_minutes,300);const b=r.members.find(x=>x.auth_subject==='b');assert.equal(b.load_minutes,300);assert.equal(b.status,'overloaded');assert.equal(r.summary.overloaded,1);
});
test('Gantt spreads across calendar days; subtask own effort and due fallback',()=>{
 const r=distributeCapacity([item('1',{planned_start:'2027-01-01',planned_end:'2027-01-10',estimated_minutes:1000}),item('2',{kind:'subtask',estimated_minutes:120})],members,range);
 assert.equal(r.members.find(x=>x.auth_subject==='a').load_minutes,820);
});
test('unknown estimates, undated, paused and prior week backlog excluded from planned load but signaled',()=>{
 const items=[item('1',{estimated_minutes:null}),item('2',{due_date:null}),item('3',{paused:true}),item('4',{due_date:'2027-01-01'}),item('5',{assignees:[]})];
 const r=distributeCapacity(items,members,range);assert.equal(r.members.find(x=>x.auth_subject==='a').load_minutes,0);
 assert.deepEqual([r.summary.unknown_effort,r.summary.undated,r.summary.paused,r.summary.backlog,r.summary.unassigned],[1,1,1,1,1]);
});
test('revoked or inactive assignment is not reallocated; unknown capacity remains unknown',()=>{
 const r=distributeCapacity([item('1',{assignees:['a','revoked']}),item('2',{assignees:['c']})],members,range);
 assert.equal(r.members.find(x=>x.auth_subject==='a').load_minutes,300);assert.equal(r.summary.unavailable_assignments,1);
 const c=r.members.find(x=>x.auth_subject==='c');assert.equal(c.status,'unconfigured');assert.equal(c.remaining_minutes,null);
});
test('zero capacity distinct from unknown, invalid estimates rejected',()=>{
 assert.equal(distributeCapacity([item('1',{})],[{...members[0],weekly_minutes:0}],range).members[0].status,'overloaded');
 assert.equal(distributeCapacity([],[{...members[0],weekly_minutes:0}],range).members[0].status,'unavailable');
 assert.equal(validateMinutes(null,10080,true),null);assert.equal(validateMinutes(0,10080),0);
 for(const value of [-1,1.5,60001,0])assert.throws(()=>validateMinutes(value,60000));
});
