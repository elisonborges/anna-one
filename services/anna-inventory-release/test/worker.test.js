import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
const request=(path,method='GET')=>worker.fetch(new Request('https://inventory.example'+path,{method}));
test('health reports unconfigured dependencies',async()=>{const r=await request('/api/v1/health');assert.equal(r.status,200);assert.equal((await r.json()).database,'not_configured');});
test('unconfigured API fails closed',async()=>assert.equal((await request('/api/v1/assets')).status,401));
test('health rejects POST',async()=>assert.equal((await request('/api/v1/health','POST')).status,405));
test('unknown route returns 404',async()=>assert.equal((await request('/missing')).status,404));
test('context requires portal auth',async()=>assert.equal((await request('/api/v1/context')).status,401));
test('only canonical Portal origin may access API',async()=>{
 const r=await worker.fetch(new Request('https://inventory.example/api/v1/context',{headers:{Origin:'https://evil.example'}}));
 assert.equal(r.status,403);assert.equal(r.headers.get('Access-Control-Allow-Origin'),null);
});
test('Portal preflight supports tenant header',async()=>{
 const r=await worker.fetch(new Request('https://inventory.example/api/v1/assets',{method:'OPTIONS',headers:{Origin:'https://annaone.com.br','Access-Control-Request-Headers':'authorization,x-organization-id'}}));
 assert.equal(r.status,204);assert.match(r.headers.get('Access-Control-Allow-Headers'),/x-organization-id/);
});
