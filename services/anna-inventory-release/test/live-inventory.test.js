import test from 'node:test';import assert from 'node:assert/strict';import {inventoryScore,classifyFreshness,smartGroups} from '../src/live-inventory.js';
test('unknown is not confirmed',()=>assert.equal(inventoryScore({identity:true}).score,30));
test('not applicable excluded',()=>assert.equal(inventoryScore({identity:true,location:'not_applicable',physical:'not_applicable',technical:'not_applicable',responsible:'not_applicable'}).score,100));
test('future timestamp unknown',()=>assert.equal(classifyFreshness('2030-01-01',Date.parse('2026-12-08')),'unknown'));
test('missing RAM not flagged',()=>assert.deepEqual(smartGroups({}),[]));
test('known low RAM',()=>assert.deepEqual(smartGroups({ramGiB:4}),['low_ram']));
