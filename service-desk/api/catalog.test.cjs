'use strict';
const assert=require('node:assert/strict');const {test}=require('node:test');const {canManage,validCatalog}=require('./catalog.cjs');
const root='11111111-1111-4111-8111-111111111111',branch='22222222-2222-4222-8222-222222222222';
test('catalog management follows exact central administrator, not operational supervisor or other scope',()=>{
 const central={master:false,scopes:[{id:root,role:'institution_admin'},{id:branch,role:'manager'}]};assert.equal(canManage(central,{central_id:root,role:'manager'}),true);assert.equal(canManage(central,{central_id:branch,role:'supervisor'}),false);assert.equal(canManage({master:false,scopes:[{id:branch,role:'institution_admin'}]},{central_id:branch,role:'supervisor'}),true);assert.equal(canManage({master:true},{central_id:branch,role:'master'}),true);assert.equal(canManage(central,null),false);
});
test('catalog rules permit optional SLA, reject invalid ranges and ordering',()=>{
 const base={code:'REDE',label:'Rede e internet',active:true,rules:{low:{response:null,resolution:null},normal:{response:30,resolution:120},high:{response:5,resolution:20}}};assert.equal(validCatalog(base),true);for(const high of [{response:-1,resolution:20},{response:30,resolution:5},{response:1.1,resolution:20},{response:5,resolution:999999},{response:5},{response:5,resolution:20,extra:1}])assert.equal(validCatalog({...base,rules:{...base.rules,high}}),false);assert.equal(validCatalog({...base,code:'invalid; DROP'}),false);
});
