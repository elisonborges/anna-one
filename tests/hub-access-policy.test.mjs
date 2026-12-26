import test from 'node:test';
import assert from 'node:assert/strict';
import {masterConfirmed,institutionContext,withDedicatedModule,analyticsConfirmed} from '../app/hub-access-policy.mjs';
const a={id:'a',name:'AnnA One fictícia',role:'teacher'},b={id:'b',name:'Organização fictícia',role:'institution_admin'};
const ordinary={code:'agenda',name:'Agenda'};
const reserved=[{code:'service-desk',name:'Service Desk'},{name:'Service Desk'},'AnnA Service Desk',{code:'anna-analytics',name:'AnnA Analytics'},'AnnA Analytics',{name:'  anna analytics  '}];
const response=(extra={})=>({authorized:true,institutions:[a,b],modules:[ordinary,...reserved],...extra});
test('Master requer identidade e autorização explícitas',()=>{
 for(const v of [null,{}, {authenticated:false,admin_authorized:true},{authenticated:true,admin_authorized:'true'}])assert.equal(masterConfirmed(v),false);
 assert.equal(masterConfirmed({authenticated:true,admin_authorized:true}),true);
});
test('Lista institucional não libera módulos de consulta dedicada',()=>{
 const c=institutionContext(response());
 assert.deepEqual(c.modules,[ordinary]);
 assert.deepEqual(c.adminIds,['b']);assert.equal(c.institutions.length,2);
 assert.match(c.label,/2 instituições vinculadas/);assert.match(c.label,/Administração em 1/);
 assert.equal(institutionContext(response({institutions:[a]})).label,'Professor · AnnA One fictícia');
});
test('Contexto ausente, incompleto, duplicado ou contraditório falha fechado',()=>{
 for(const v of [null,{},response({institutions:[]}),response({institutions:[a,a]}),response({institutions:[{...a,id:''}]}),response({modules:null}),response({authorized:'true'})])assert.equal(institutionContext(v),null);
 const denied=institutionContext(response({authorized:false}));assert.deepEqual(denied.modules,[]);assert.deepEqual(denied.adminIds,[]);assert.deepEqual(denied.institutions,[]);
});
test('Confirmação dedicada concede apenas o card correspondente; revogação remove',()=>{
 let list=[ordinary];
 list=withDedicatedModule(list,'service-desk',true);assert.deepEqual(list.map(x=>x.code),['agenda','service-desk']);
 list=withDedicatedModule(list,'anna-analytics',true);assert.deepEqual(list.map(x=>x.code),['agenda','service-desk','anna-analytics']);
 list=withDedicatedModule(list,'service-desk',false);assert.deepEqual(list.map(x=>x.code),['agenda','anna-analytics']);
 list=withDedicatedModule(list,'anna-analytics','true');assert.deepEqual(list,[ordinary]);
 assert.deepEqual(withDedicatedModule(list,'unknown',true),[ordinary]);
});
test('Analytics exige relatório permitido e escopo institucional efetivo',()=>{
 const valid={authenticated:true,master:false,institutions:[{id:'a',role:'consultation',permissions:{report:true}}]};
 assert.equal(analyticsConfirmed(valid),true);
 for(const v of [null,{...valid,master:true},{...valid,authenticated:false},{...valid,institutions:[]},{...valid,institutions:[{id:'a',role:'teacher',permissions:{report:true}}]},{...valid,institutions:[{id:'a',role:'consultation',permissions:{report:'true'}}]}])assert.equal(analyticsConfirmed(v),false);
});
