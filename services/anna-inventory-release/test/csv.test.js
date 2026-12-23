import test from 'node:test';import assert from 'node:assert/strict';
import {parseCSV,exportCSV} from '../public/csv.js';
import {validateAsset} from '../src/assets.js';
test('quoted CSV',()=>assert.equal(parseCSV('name,category\r\n"PC,01",IT')[0].name,'PC,01'));
test('reject malformed CSV',()=>assert.throws(()=>parseCSV('name,category\n"PC,IT')));
test('escape formula export',()=>assert.match(exportCSV([{name:'=1+1'}]),/'=1\+1/));
test('validate revision',()=>assert.equal(validateAsset({name:'PC',category:'IT',revision:-1}),null));
