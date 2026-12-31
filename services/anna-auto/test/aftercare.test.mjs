import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aftercareTransition,validateAftercare} from '../src/aftercare.mjs';
test('prazo encerrado não bloqueia retorno e registro inicial permanece intacto',()=>{
 const source={orderCode:'OS-AABBCCDD',deliveryDay:'2026-01-01',minOdometer:2000},id=crypto.randomUUID(),clock=()=>new Date('2027-01-05T15:00:00Z');
 const term=aftercareTransition(null,{action:'term',days:30,scope:'both',reason:'initial'},source,'2026-01-01');assert.equal(term.term.endsOn,'2026-01-31');
 const ret=aftercareTransition(term,{action:'return_open',id,reason:'same_symptom',odometer:2001},source,'2027-01-05');assert.equal(ret.returns[0].termAtOpening,'outside');assert.equal(ret.returns[0].status,'received');assert.equal(term.returns.length,0);
 const analysis=aftercareTransition(ret,{action:'assessment',caseId:id,finding:'same_issue',decision:'manual_review'},source,'2027-01-05');const done=aftercareTransition(analysis,{action:'return_close',caseId:id,resolution:'repaired'},source,'2027-01-05');assert.equal(done.returns[0].status,'closed');assert.equal(ret.returns[0].status,'received');
 const p={action:'followup',id:crypto.randomUUID(),unitId:crypto.randomUUID(),intakeId:crypto.randomUUID(),revision:0,result:'pending',dueDay:'2027-01-05'};assert.deepEqual(validateAftercare(p,clock),p);assert.throws(()=>validateAftercare({...p,dueDay:'2027-04-06'},clock));assert.throws(()=>validateAftercare({...p,result:'satisfied'},clock));
});
