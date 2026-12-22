import test from 'node:test';import assert from 'node:assert/strict';
import {nextOccurrence,validRecurrenceDate,recurrenceAuthority,templateSpecs} from '../recurrence.mjs';
test('daily and weekly advance after today, consolidating missed occurrences',()=>{
 assert.equal(nextOccurrence('daily','2027-01-01','2027-01-01','2027-01-10'),'2027-01-11');
 assert.equal(nextOccurrence('weekly','2027-01-01','2027-01-01','2027-01-10'),'2027-01-15');
 assert.equal(nextOccurrence('weekly','2027-01-01','2027-01-01','2027-01-08'),'2027-01-15');
});
test('monthly recurrence preserves anchor and clamps shorter months and leap years',()=>{
 assert.equal(nextOccurrence('monthly','2027-01-31','2027-01-31','2027-01-31'),'2027-02-28');
 assert.equal(nextOccurrence('monthly','2027-01-31','2027-02-28','2027-02-28'),'2027-03-31');
 assert.equal(nextOccurrence('monthly','2028-01-31','2028-01-31','2028-01-31'),'2028-02-29');
 assert.equal(nextOccurrence('monthly','2027-01-15','2027-02-15','2027-05-01'),'2027-05-15');
});
test('strict date validation and reject future execution',()=>{
 assert.equal(validRecurrenceDate('2027-02-29'),false);assert.equal(validRecurrenceDate('2028-02-29'),true);
 assert.throws(()=>nextOccurrence('weekly','2027-01-01','2027-01-08','2027-01-01'));
});
test('background authorization requires current central scope and operational management',()=>{
 const r={local_active:true,local_role:'manager',authorized_by_subject:'manager',manager_subject:'manager'};
 assert.equal(recurrenceAuthority(r,{role:'manager'}),true);
 assert.equal(recurrenceAuthority({...r,manager_subject:'other'},{role:'manager'}),false);
 assert.equal(recurrenceAuthority(r,{role:'teacher'}),false);
 assert.equal(recurrenceAuthority(r,undefined),false);
 assert.equal(recurrenceAuthority({...r,local_active:false},{role:'institution_admin'}),false);
 assert.equal(recurrenceAuthority({...r,local_role:null,local_active:null},{role:'master'}),true);
});
test('templates intentionally exclude identities, due dates, descriptions and execution history',()=>{
 const s=templateSpecs([{title:'Task',priority:'high',labels:['Urgente'],description:'Private',assignee_subject:'member',due_at:'2027-01-01',status:'done'}]);
 assert.deepEqual(s,[{title:'Task',priority:'high',labels:['Urgente']}]);
 assert.throws(()=>templateSpecs([]));assert.throws(()=>templateSpecs(Array(201).fill({title:'task'})));
});
