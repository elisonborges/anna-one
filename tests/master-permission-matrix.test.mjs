import test from 'node:test';
import assert from 'node:assert/strict';
import {institutionDecision,individualDecision,validateInstitutionPayload,validateIndividualPayload} from '../app/master-permission-matrix.mjs';
const org={id:'a',name:'Organização fictícia',status:'active'},base={id:'m',code:'labpc',name:'LabPC',status:'available',enabled:true,commercial_enabled:false,effective_enabled:true,parent_allowed:true},person={id:'p',email:'p@example.invalid',active:true,role:'teacher'},ind={id:'m',code:'labpc',user_enabled:true,effective:true,institution_enabled:true};
test('Origem manual e comercial não são a mesma concessão',()=>{
 const d=institutionDecision(org,base);assert.equal(d.state,'eligible');assert.equal(d.canRevoke,true);assert.equal(d.canGrant,false);
 const both={...base,commercial_enabled:true};const after={...both,enabled:false};
 assert.equal(institutionDecision(org,both).manual,true);assert.equal(institutionDecision(org,after).manual,false);assert.equal(institutionDecision(org,after).commercial,true);assert.equal(institutionDecision(org,after).state,'eligible');assert.equal(institutionDecision(org,after).canRevoke,false);
});
test('Concessão, suspensão, matriz, catálogo e revogação são distintas',()=>{
 assert.equal(institutionDecision(org,{...base,enabled:false,effective_enabled:false}).state,'ungranted');
 assert.equal(institutionDecision(org,{...base,enabled:false,effective_enabled:false}).canGrant,true);
 assert.equal(institutionDecision({...org,status:'suspended'},base).state,'suspended');assert.equal(institutionDecision({...org,status:'suspended'},base).canRevoke,false);
 assert.equal(institutionDecision(org,{...base,parent_allowed:false}).state,'parent');
 assert.equal(institutionDecision(org,{...base,enabled:false,effective_enabled:false,parent_allowed:false}).canGrant,false);
 assert.equal(institutionDecision(org,{...base,status:'planned'}).state,'catalog');
 assert.equal(institutionDecision(org,{...base,status:'planned'}).canGrant,false);
 assert.equal(institutionDecision(org,{...base,code:'service-desk',enabled:false,effective_enabled:false}).canGrant,false);
});
test('Dados incompletos e contraditórios não são prova de acesso',()=>{
 for(const m of [{...base,parent_allowed:undefined},{...base,commercial_enabled:undefined},{...base,effective_enabled:false},{...base,enabled:'true'}])assert.equal(institutionDecision(org,m).state,'review');
 assert.throws(()=>validateInstitutionPayload({institution:org,modules:[base,base]},'a'),/duplicado/);assert.throws(()=>validateInstitutionPayload({institution:org,modules:[base]},'b'),/outra/);
 assert.equal(validateInstitutionPayload({institution:org,modules:[base]},'a').institution.id,'a');
});
test('A concessão individual isolada não supera bloqueio institucional',()=>{
 assert.equal(individualDecision(org,base,ind,person).state,'central');
 for(const m of [{...base,parent_allowed:false},{...base,status:'planned'},{...base,enabled:false,effective_enabled:false}])assert.equal(individualDecision(org,m,ind,person).state,'blocked');
 assert.equal(individualDecision({...org,status:'suspended'},base,ind,person).state,'blocked');
 assert.equal(individualDecision(org,base,ind,{...person,active:false}).state,'blocked');
 assert.equal(individualDecision(org,base,{...ind,user_enabled:false,effective:false},person).state,'blocked');
 assert.equal(individualDecision(org,base,{...ind,user_enabled:false,effective:false},{...person,role:'institution_admin'}).state,'review');
 assert.equal(individualDecision(org,{...base,code:'anna-display'},{...ind,code:'anna-display'},person).state,'review');
 assert.equal(individualDecision(org,base,{...ind,id:'other'},person).state,'review');
});
test('Consulta individual vinculada à instituição e login, sem dedução de identidade Master',()=>{
 const d={institution_id:'a',institution_status:'active',user:person,modules:[ind]};assert.equal(validateIndividualPayload(d,'a','p@example.invalid'),d);
 for(const x of [{...d,institution_id:'b'},{...d,user:{...person,email:'other@example.invalid'}},{...d,modules:[{...ind,effective:'true'}]},{...d,modules:[ind,ind]}])assert.throws(()=>validateIndividualPayload(x,'a','p@example.invalid'));
});
