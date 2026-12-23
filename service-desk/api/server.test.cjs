'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const {server} = require('./server.cjs');

test('health endpoint exposes no real-service claim', async () => {
 await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
 try {
  const port=server.address().port;
  const res=await fetch('http://127.0.0.1:'+port+'/health');
  assert.equal(res.status,200);
  const data=await res.json();
  assert.equal(data.database,'not-configured');
  assert.equal(data.auth,'not-configured');
  assert.equal(data.version,'0.26.1');assert.equal(data.inventory_history,'not-configured');
  const history='/v1/inventory/assets/22222222-2222-4222-8222-222222222222/history';const oh={'X-Institution-Id':'11111111-1111-4111-8111-111111111111'};assert.equal((await fetch('http://127.0.0.1:'+port+history,{headers:oh})).status,401);
  const preflight=await fetch('http://127.0.0.1:'+port+history,{method:'OPTIONS',headers:{Origin:'https://annaone.com.br','Access-Control-Request-Headers':'authorization,x-institution-id'}});assert.equal(preflight.status,204);assert.match(preflight.headers.get('access-control-allow-headers'),/X-Institution-Id/);
  for(const path of ['/api/v1/auth/login','/api/v1/auth/accept-invitation','/api/v1/master/invitations']) {
    const denied=await fetch('http://127.0.0.1:'+port+path,{method:'POST',body:'{}'}); assert.equal(denied.status,410);
  }
  const deniedMail=await fetch('http://127.0.0.1:'+port+'/api/v1/email/test',{method:'POST'});assert.equal(deniedMail.status,401);
  const noHook=await fetch('http://127.0.0.1:'+port+'/webhooks/resend',{method:'POST',body:'{}'});assert.equal(noHook.status,503);
  const missing=await fetch('http://127.0.0.1:'+port+'/api/v1/tickets');
  assert.equal(missing.status,401);
  for(const path of ['/api/v1/ticket-view?protocol=AO-26-000002','/api/v1/reports','/api/v1/sla-alerts','/api/v1/email/settings','/api/v1/tickets/11111111-1111-4111-8111-111111111111/lifecycle'])assert.equal((await fetch('http://127.0.0.1:'+port+path)).status,401);
  const cors=await fetch('http://127.0.0.1:'+port+'/api/v1/tickets',{method:'OPTIONS',headers:{Origin:'https://annaone.com.br','Access-Control-Request-Headers':'X-Unit-Id'}});assert.equal(cors.status,204);assert.match(cors.headers.get('access-control-allow-headers'),/X-Unit-Id/);
 } finally {
  await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));
 }
});

