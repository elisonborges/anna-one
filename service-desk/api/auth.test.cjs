'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {verifyToken} = require('./auth.cjs');
const {createTicketReader} = require('./tickets.cjs');
const cfg={SD_JWT_SECRET:'test-only-secret-not-for-production-123456789',SD_JWT_ISSUER:'test-issuer',SD_JWT_AUDIENCE:'service-desk'};
const user='d32fa7d5-e68c-45db-8a12-95a838be0234';
function token(claims={}) {
 const now=Math.floor(Date.now()/1000);
 const h=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url');
 const p=Buffer.from(JSON.stringify({sub:user,iss:cfg.SD_JWT_ISSUER,aud:cfg.SD_JWT_AUDIENCE,iat:now,exp:now+300,...claims})).toString('base64url');
 const s=crypto.createHmac('sha256',cfg.SD_JWT_SECRET).update(h+'.'+p).digest('base64url');
 return 'Bearer '+h+'.'+p+'.'+s;
}
test('rejects unsigned, expired, wrong audience and forged identity',()=>{
 assert.equal(verifyToken(null,cfg),null);
 assert.equal(verifyToken(token({exp:1}),cfg),null);
 assert.equal(verifyToken(token({aud:'another'}),cfg),null);
 assert.equal(verifyToken(token({sub:'admin'}),cfg),null);
 assert.equal(verifyToken(token({nbf:Math.floor(Date.now()/1000)+3600}),cfg),null);
 assert.deepEqual(verifyToken(token(),cfg),{id:user});
});
test('handler uses verified identity and transaction-local restricted role',async()=>{
 const statements=[];
 const db={connect:async()=>({query:async(sql,args)=>{statements.push([sql,args]);if(sql.startsWith('SELECT rolname'))return {rows:[{rolname:'sd_api_login',rolsuper:false,rolbypassrls:false,rolcreaterole:false}]};return {rows:[]};},release(){}})};
 let response;
 const res={writeHead(status){this.status=status;},end(data){response=JSON.parse(data);}};
 await createTicketReader(()=>db,cfg)({headers:{authorization:token(),'x-unit-id':user}},res);
 assert.equal(res.status,200);
 assert.deepEqual(response,{tickets:[]});
 assert.ok(statements[0][0].startsWith('SELECT rolname'));
 assert.equal(statements[1][0],'BEGIN READ ONLY');
 assert.equal(statements[2][0],'SET LOCAL ROLE anna_sd_api_runtime');
 assert.equal(statements[3][1][0],user);
 assert.match(statements[4][0],/scoped_tickets_v3/);assert.deepEqual(statements[4][1],[user]);assert.equal(statements[5][0],'COMMIT');
});

test('handler rolls back and returns 503 without leaking errors',async()=>{
 const statements=[];
 let released=false;
 const db={connect:async()=>({query:async(sql)=>{statements.push(sql);if(sql.startsWith('SELECT rolname'))return {rows:[{rolname:'sd_api_login',rolsuper:false,rolbypassrls:false,rolcreaterole:false}]};if(sql.includes('scoped_tickets_v3'))throw Error('database secret');return {rows:[]};},release(){released=true;}})};
 let response;
 const res={writeHead(status){this.status=status;},end(data){response=JSON.parse(data);}};
 await createTicketReader(()=>db,cfg)({headers:{authorization:token()}},res);
 assert.equal(res.status,503);
 assert.deepEqual(response,{error:'service_unavailable'});
 assert.equal(statements.at(-1),'ROLLBACK');
 assert.equal(released,true);
});

test('rejects privileged database connections before reading tickets',async()=>{
 const statements=[];
 let released=false;
 const db={connect:async()=>({query:async(sql)=>{statements.push(sql);return {rows:[{rolname:'neondb_owner',rolsuper:false,rolbypassrls:true,rolcreaterole:true}]};},release(){released=true;}})};
 let response;
 const res={writeHead(status){this.status=status;},end(data){response=JSON.parse(data);}};
 await createTicketReader(()=>db,cfg)({headers:{authorization:token()}},res);
 assert.equal(res.status,503);
 assert.deepEqual(response,{error:'service_unavailable'});
 assert.equal(statements.includes('SET LOCAL ROLE anna_sd_api_runtime'),false);
 assert.equal(released,true);
});

test('forged or missing organization scope is rejected without exposing records',async()=>{
 const db={connect:async()=>({query:async(sql)=>{if(sql.startsWith('SELECT rolname'))return {rows:[{rolname:'sd_api_login'}]};if(sql.includes('scoped_tickets_v3'))throw Object.assign(Error('private'),{code:'42501'});return {rows:[]}},release(){}})};let response;const res={writeHead(status){this.status=status;},end(data){response=JSON.parse(data)}};await createTicketReader(()=>db,cfg)({headers:{authorization:token(),'x-unit-id':'all'}},res);assert.equal(res.status,403);assert.deepEqual(response,{error:'scope_forbidden'});
});
