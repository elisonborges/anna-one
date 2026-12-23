'use strict';const {test}=require('node:test');const assert=require('node:assert/strict');
test('each HTTP request owns and closes its database pool',async()=>{
 const pg=require('pg'),Original=pg.Pool,instances=[];
 process.env.DATABASE_URL='postgresql://test.invalid/db';
 pg.Pool=class{constructor(opts){this.opts=opts;this.uses=0;this.closed=false;instances.push(this)}on(){}async query(){assert.equal(this.closed,false);this.uses++;return {rows:[{ok:1,inventory_ok:true}]}}async end(){this.closed=true}};
 const {server}=require('./server.cjs');
 try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
  const results=await Promise.all(Array.from({length:8},()=>fetch(base+'/health').then(r=>r.json())));
  assert.ok(results.every(r=>r.database==='reachable'&&r.inventory_history==='reachable'));assert.equal(instances.length,8);
  assert.ok(instances.every(p=>p.uses===1&&p.closed&&p.opts.max===1));
 }finally{pg.Pool=Original;delete process.env.DATABASE_URL;await new Promise(r=>server.close(r))}
});
