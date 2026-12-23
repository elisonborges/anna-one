import test from 'node:test';import assert from 'node:assert/strict';import {reconcile,previewImport} from '../src/identity.js';import {validateAsset} from '../src/assets.js';
test('never auto merges',()=>assert.equal(reconcile({serial:'abc'},[{id:'1',serial:' ABC '}]).decision,'review'));
test('duplicate import reviewed',()=>assert.deepEqual(previewImport([{name:'PC',category:'IT',patrimony:'a'},{name:'PC2',category:'IT',patrimony:' A '}]).map(x=>x.status),['ready','review']));
test('asset validation',()=>{assert.equal(validateAsset({name:'',category:'IT'}),null);assert.deepEqual(validateAsset({name:' PC ',category:'IT'}),{name:'PC',category:'IT',status:'available'});});
