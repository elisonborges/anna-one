import test from 'node:test';import assert from 'node:assert/strict';import worker from '../src/worker.js';
test('import without authentication is denied',async()=>assert.equal((await worker.fetch(new Request('https://example.test/api/v1/import',{method:'POST'}),{})).status,401));
test('import GET rejected',async()=>assert.equal((await worker.fetch(new Request('https://example.test/api/v1/import'),{})).status,405));
