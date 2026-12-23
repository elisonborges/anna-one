'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {verifyPortalPrincipal,resolveLocal,authorizePortal,createPortalExchange}=require('./portal-exchange.cjs');
const id='11111111-1111-4111-8111-111111111111',local='22222222-2222-4222-8222-222222222222',org='33333333-3333-4333-8333-333333333333';
const {generateKeyPairSync,sign}=require('node:crypto');
const {issuer,jwksUrl}=require('./portal-jwt.cjs');
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const now=Math.floor(Date.now()/1000);
const payload=enc({alg:'EdDSA',kid:'sd-test'})+'.'+enc({iss:issuer,sub:id,iat:now,exp:now+300});
const token='Bearer '+payload+'.'+sign(null,Buffer.from(payload),privateKey).toString('base64url');
const jwks={keys:[{...publicKey.export({format:'jwk'}),kid:'sd-test',alg:'EdDSA',use:'sig'}]};
const response=(status,data)=>({url:jwksUrl,status,ok:status===200,json:async()=>data});
const api=(ctx={master:true,institutions:[],scopes:[],email:'test@example.invalid'})=>({fetch:async(url,opts)=>{assert.equal(url,jwksUrl);assert.equal(opts.redirect,'manual');return response(200,jwks)},context:async(user)=>{assert.equal(user,id);return ctx?{email:'test@example.invalid',scopes:(ctx.institutions||[]).map(id=>({id,role:'teacher',parent_id:null})),...ctx}:ctx}});
const pool=(result=local,role='anna_sd_app_login')=>{const calls=[];return {calls,factory:()=>({connect:async()=>({query:async(q,args)=>{calls.push([q,args]);if(q.includes('pg_roles'))return {rows:[{rolname:role}]};if(q.includes('portal_sync_v2'))return {rows:[{local_id:result}]};return {rows:[]}},release:()=>calls.push(['release'])})})}};
test('Portal verifies JWT, then exact central identity and scoped permissions',async()=>{
 assert.deepEqual(await verifyPortalPrincipal(token,{},api({master:false,institutions:[org]})),{status:200,centralId:id,master:false,institutions:[org],scopes:[{id:org,role:'teacher',parent_id:null}],email:'test@example.invalid'});
 assert.equal((await verifyPortalPrincipal('bad',{},api())).status,401);
 assert.equal((await verifyPortalPrincipal(token,{},api(null))).status,403);
 assert.equal((await verifyPortalPrincipal(token,{},api({master:false,institutions:[]}))).status,403);
 assert.equal((await verifyPortalPrincipal(token,{},api({master:false,institutions:['wrong']}))).status,403);
 assert.equal((await verifyPortalPrincipal(token,{}, {...api(),fetch:async()=>response(401,{})})).status,503);
 assert.equal((await verifyPortalPrincipal(token.slice(0,-5)+'XXXXX',{},api())).status,401);
 assert.equal((await verifyPortalPrincipal(token,{}, {...api(),keys:async()=>jwks})).status,200);
 assert.equal((await verifyPortalPrincipal(token,{}, {...api(),context:async()=>{throw Error('down')}})).status,503);
});
test('Local link is read-only with restricted role, no email fallback',async()=>{
 const p=pool();const result=await authorizePortal(p.factory,token,{},api({master:false,institutions:[org]}));
 assert.equal(result.localId,local);assert.deepEqual(p.calls.find(x=>x[0].includes('portal_sync_v2'))[1],[id,false,'test@example.invalid',JSON.stringify([{id:org,role:'teacher',parent_id:null}])]);
 assert.ok(p.calls.some(x=>x[0]==='BEGIN'));assert.ok(p.calls.some(x=>x[0]==='SET LOCAL ROLE anna_sd_identity_runtime'));
 assert.equal((await resolveLocal(pool(null).factory,{status:200,centralId:id,master:true,institutions:[]})).status,403);
 assert.equal((await resolveLocal(pool(local,'neondb_owner').factory,{status:200,centralId:id,master:true,institutions:[]})).status,503);
});
test('Exchange produces only short-lived local token after central and local checks',async()=>{
 const cfg={SD_JWT_SECRET:'x'.repeat(32),SD_JWT_ISSUER:'anna-sd',SD_JWT_AUDIENCE:'api'};
 const call=async(deps,authorization=token)=>{let status,data;await createPortalExchange(pool().factory,cfg,deps)({headers:{authorization}},{writeHead:s=>status=s,end:d=>data=JSON.parse(d)});return {status,data}};
 const r=await call(api());assert.equal(r.status,200);assert.equal(r.data.expires_in,900);assert.equal(require('./auth.cjs').verifyToken('Bearer '+r.data.access_token,cfg).id,local);
 assert.equal((await call(api(null))).status,403);
});
