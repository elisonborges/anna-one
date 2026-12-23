'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');const {queueFilters}=require('./queue.cjs');
test('queue filters use complete selected scope and bounded pages',()=>{assert.equal(queueFilters('/api/v1/tickets',false),null);assert.deepEqual(queueFilters('/?page=2&assignment=mine&status=open&priority=high&sla=overdue',true),[2,'mine','open','high','overdue',null,'all']);assert.deepEqual(queueFilters('/?page=1&protocol=%20ao-26-000001%20',false),[1,'all','all','all','all','AO-26-000001','all']);for(const x of ['page=1&protocol=%25','page=0','page=NaN','page=1000001','page=2&priority=x','page=2&assignment=mine'])assert.throws(()=>queueFilters('/?'+x,false));});
test('ticket replay does not run routing, coverage or confirmation a second time',async()=>{
 const crypto=require('node:crypto'),{createTicketWriter}=require('./ticket-create.cjs');
 const uid='d32fa7d5-e68c-45db-8a12-95a838be0234',cfg={SD_JWT_SECRET:'only-test-secret-123456789012345678901234',SD_JWT_ISSUER:'test',SD_JWT_AUDIENCE:'sd',RESEND_API_KEY:'never-use-test'};
 const h=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),p=Buffer.from(JSON.stringify({sub:uid,iss:'test',aud:'sd',exp:Math.floor(Date.now()/1000)+100,iat:Math.floor(Date.now()/1000)})).toString('base64url'),token=h+'.'+p+'.'+crypto.createHmac('sha256',cfg.SD_JWT_SECRET).update(h+'.'+p).digest('base64url');
 const statements=[],row={id:uid,public_protocol:'TEST-REPLAY',client_protocol:'AO-26-000001',replayed:true};
 const pool={connect:async()=>({query:async(sql)=>{statements.push(sql);if(sql.startsWith('SELECT rolname'))return {rows:[{rolname:'anna_sd_app_login'}]};if(sql.includes('scoped_create_ticket_v15'))return {rows:[row]};return {rows:[]};},release(){}})};
 const body={unit_id:uid,category_code:'OUTROS',title:'Teste de reenvio',description:'Sintético',priority:'normal',request_key:uid};
 const req={headers:{authorization:'Bearer '+token,'x-unit-id':uid},async *[Symbol.asyncIterator](){yield JSON.stringify(body);}};
 const res={writeHead(s){this.status=s;},end(raw){this.data=JSON.parse(raw);}};
 await createTicketWriter(()=>pool,cfg)(req,res,{status:200,localId:uid});
 assert.equal(res.status,200);assert.equal(res.data.replayed,true);assert.equal(res.data.ticket.public_protocol,'TEST-REPLAY');assert.equal(res.data.ticket.client_protocol,'AO-26-000001');assert.deepEqual(statements.slice(-2),['SELECT * FROM anna_sd.scoped_create_ticket_v15($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)','COMMIT']);assert.equal(statements.some(s=>/SAVEPOINT|ticket_recipient_email/.test(s)),false);
});
