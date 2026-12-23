'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
test('Connect adapter sends only minimal fixed endpoint envelope and never sends disabled route',async()=>{
 const {forwardServiceDeskIncident}=await import('../../connect/backend/service-desk-incidents.mjs');
 const id='11111111-1111-4111-8111-111111111111',dev='22222222-2222-4222-8222-222222222222',config={enabled:true,institution_id:id,source:'display',credential:'sd_evt_'+'A'.repeat(43)};
 let calls=0;const event={event_id:id,device_id:dev,kind:'offline',occurred_at:new Date().toISOString(),diagnostic:'SECRET',password:'SECRET'};
 const fetcher=async(url,opt)=>{calls++;assert.equal(url,'https://anna-service-desk-api.elisonborg.workers.dev/api/v1/connect/incidents');assert.equal(opt.redirect,'error');assert.equal(opt.headers.Authorization,'Bearer '+config.credential);const b=JSON.parse(opt.body);assert.equal(b.diagnostic,undefined);assert.equal(b.password,undefined);return Response.json({ticket_id:id,result:'correlated'});};
 assert.deepEqual(await forwardServiceDeskIncident({...config,enabled:false},event,fetcher),{result:'disabled'});assert.equal(calls,0);assert.deepEqual(await forwardServiceDeskIncident(config,event,fetcher),{result:'correlated',ticket_id:id});assert.equal(calls,1);
});
