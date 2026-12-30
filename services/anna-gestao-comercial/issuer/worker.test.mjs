import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,webcrypto} from 'node:crypto';
import {makeIssuer,authorizeMaster} from './worker.mjs';
const ORG='11111111-1111-4111-8111-111111111111',STORE='22222222-2222-4222-8222-222222222222',SUB='33333333-3333-4333-8333-333333333333',INSTANCE='44444444-4444-4444-8444-444444444444', NOW=1798650000;
const kp=generateKeyPairSync('ed25519');
const config={ENABLE_ISSUER:'true',PILOT_ORGANIZATION_ID:ORG,PILOT_STORE_ID:STORE,SIGNING_KEY_ID:'fixture',ISSUER_PRIVATE_KEY:kp.privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')};
const data={organization:ORG,store:STORE,instance:INSTANCE,days:30};
const request=(d=data,origin='https://annaone.com.br',token='Bearer a.b.c')=>new Request('https://issuer.test/v1/provisioning/grants',{method:'POST',headers:{Origin:origin,Authorization:token,'Content-Type':'application/json'},body:JSON.stringify(d)});
const issuer=makeIssuer({clock:()=>NOW,authorize:async()=>({subject:SUB,organization:ORG})});
test('issuer disabled by default; wrong origin, scope and expiry rejected',async()=>{
 assert.equal((await issuer.fetch(request(),{...config,ENABLE_ISSUER:'false'})).status,503);
 assert.equal((await issuer.fetch(request(data,'https://evil.example'),config)).status,403);
 for(const d of [{...data,organization:SUB},{...data,store:SUB},{...data,days:31},{...data,days:0},{...data,instance:'not-a-uuid'},{...data,role:'admin'}])assert.equal((await issuer.fetch(request(d),config)).status,400);
});
test('grant signed Ed25519, explicit scope, expiration; no private key material',async()=>{
 const res=await issuer.fetch(request(),config);assert.equal(res.status,200);
 const body=await res.json(),[h,p,sig]=body.grant.split('.');
 assert.deepEqual(JSON.parse(Buffer.from(h,'base64url')),{alg:'EdDSA',typ:'ANNA-COMMERCE-GRANT',kid:'fixture'});
 const c=JSON.parse(Buffer.from(p,'base64url'));assert.equal(c.org,ORG);assert.equal(c.store,STORE);assert.equal(c.instance,INSTANCE);assert.equal(c.sub,SUB);assert.equal(c.exp,NOW+30*86400);assert.equal(c.role,'master');assert.equal(c.mode,'exclusive-pilot');
 const pub=await webcrypto.subtle.importKey('spki',kp.publicKey.export({type:'spki',format:'der'}),{name:'Ed25519'},false,['verify']);
 assert(await webcrypto.subtle.verify('Ed25519',pub,Buffer.from(sig,'base64url'),Buffer.from(h+'.'+p)));
 assert(!JSON.stringify(body).includes(config.ISSUER_PRIVATE_KEY));
});
test('Master authorization checks Portal identity, role and root active institution',async()=>{
 let called=[];const fixtures={'/v1/auth/verify':{authenticated:true,user_id:SUB},'/v1/admin/authorize':{authenticated:true,admin_authorized:true},'/v1/admin/institutions':{items:[{id:ORG,status:'active',parent_institution_id:null}]}};
 const binding={fetch:async r=>{const path=new URL(r.url).pathname;called.push(path);assert.equal(r.headers.get('Authorization'),'Bearer a.b.c');return Response.json(fixtures[path])}};
 let env={...config,MASTER_AUTH:binding};
 assert.deepEqual(await authorizeMaster(request(),env),{subject:SUB,organization:ORG});
 assert.deepEqual(called,Object.keys(fixtures));fixtures['/v1/admin/authorize'].admin_authorized=false;
 assert.equal((await makeIssuer().fetch(request(),env)).status,403);
 fixtures['/v1/admin/authorize'].admin_authorized=true;fixtures['/v1/admin/institutions'].items[0].status='inactive';
 assert.equal((await makeIssuer().fetch(request(),env)).status,403);
 assert.equal((await makeIssuer().fetch(request(data,'https://annaone.com.br','Bearer invalid'),env)).status,401);
});

test('context restricted to Master; disabled issuer does not reveal private material',async()=>{
 const ctx=new Request('https://issuer.test/v1/provisioning/context',{headers:{Origin:'https://annaone.com.br',Authorization:'Bearer a.b.c'}});
 const r=await issuer.fetch(ctx,{...config,ENABLE_ISSUER:'false'});assert.equal(r.status,200);const d=await r.json();assert.deepEqual(d,{organization:ORG,store:STORE,mode:'exclusive-pilot',role:'master',enabled:false,maxDays:30});assert(!JSON.stringify(d).includes(config.ISSUER_PRIVATE_KEY));
 assert.equal((await makeIssuer({authorize:async()=>({subject:SUB,organization:SUB})}).fetch(ctx,config)).status,403);
 assert.equal((await makeIssuer().fetch(new Request(ctx.url,{headers:{Origin:'https://annaone.com.br'}}),config)).status,401);
});
