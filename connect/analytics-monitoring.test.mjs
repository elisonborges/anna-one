import {readFile} from 'node:fs/promises';import assert from 'node:assert/strict';import test from 'node:test';
const read=p=>readFile(new URL(p,import.meta.url),'utf8');
test('Analytics technical links are metadata only, previous links intact',async()=>{
 const r=JSON.parse(await read('./registry.json'));assert.equal(r.connections.length,30);assert.equal(r.connections.filter(x=>x.id==='c29'||x.id==='c30').length,2);assert.ok(r.connections.filter(x=>x.id==='c29'||x.id==='c30').every(x=>x.verified_operation===false&&x.to==='analytics'));
 assert.equal(r.connections.find(x=>x.id==='c22').state,'planned');
});
test('Connect and both Health Monitor views identify Analytics samples, no direct Analytics private request',async()=>{
 const connect=await read('./admin.html'),hm=await read('../app/health-monitor/v5.3-preview.html'),tv=await read('../app/health-monitor/gestao-a-vista.html');
 for(const s of [connect,hm,tv]){assert.match(s,/analytics_portal:'AnnA Analytics \(portal\)'/);assert.match(s,/analytics_api_health:'AnnA Analytics \(API saúde\)'/)}
 assert.ok(connect.includes('mode=health'));assert.ok(!connect.includes('anna-analytics.elisonborg.workers.dev'));assert.ok(!connect.includes('/v1/events'));
 const presentation=await read('../app/health-monitor-apresentacao.html');assert.match(presentation,/30 sondagens/);
});
