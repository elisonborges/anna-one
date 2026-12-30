import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,webcrypto} from 'node:crypto';
import {makeIssuer,authorizeMaster} from './worker.mjs';
const ORG='11111111-1111-4111-8111-111111111111',STORE='22222222-2222-4222-8222-222222222222',SUB='33333333-3333-4333-8333-333333333333',INSTANCE='44444444-4444-4444-8444-444444444444', NOW=1798650000;
const kp=generateKeyPairSync('ed25519');
const config={REGISTRY_ENABLED:'true',REGISTRY_DATABASE_URL:'postgresql://fixture.invalid/test',ENABLE_ISSUER:'true',PILOT_ORGANIZATION_ID:ORG,PILOT_STORE_ID:STORE,SIGNING_KEY_ID:'fixture',ISSUER_PUBLIC_KEY:kp.publicKey.export({format:'jwk'}).x,ISSUER_PRIVATE_KEY:kp.privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')};
const data={organization:ORG,store:STORE,instance:INSTANCE,days:30};
const request=(d=data,origin='https://annaone.com.br',token='Bearer a.b.c')=>new Request('https://issuer.test/v1/provisioning/grants',{method:'POST',headers:{Origin:origin,Authorization:token,'Content-Type':'application/json'},body:JSON.stringify(d)});
let registration={instance:INSTANCE,status:'active',revision:1,changed_at:new Date(NOW*1000).toISOString()}, recorded=[];
const mockRegistry={get:async(_scope,instance)=>instance===INSTANCE?registration:null,register:async()=>registration,status:async(_scope,_instance,revision,status)=>{if(revision!==registration.revision)throw Object.assign(Error('conflict'),{status:409});return registration={...registration,revision:revision+1,status}},grant:async(_scope,p,revision,kid,digest)=>{recorded.push({p,revision,kid,digest});return {jti:p.jti}}};
const issuer=makeIssuer({clock:()=>NOW,authorize:async()=>({subject:SUB,organization:ORG}),createRegistry:()=>mockRegistry});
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
 assert(!JSON.stringify(body).includes(config.ISSUER_PRIVATE_KEY));assert.equal(recorded.at(-1).p.jti,c.jti);assert.match(recorded.at(-1).digest,/^[a-f0-9]{64}$/);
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
 const r=await issuer.fetch(ctx,{...config,ENABLE_ISSUER:'false'});assert.equal(r.status,200);const d=await r.json();assert.deepEqual(d,{organization:ORG,store:STORE,mode:'exclusive-pilot',role:'master',enabled:false,registryEnabled:true,keyAvailable:true,maxDays:30});assert(!JSON.stringify(d).includes(config.ISSUER_PRIVATE_KEY));
 assert.equal((await makeIssuer({authorize:async()=>({subject:SUB,organization:SUB})}).fetch(ctx,config)).status,403);
 assert.equal((await makeIssuer().fetch(new Request(ctx.url,{headers:{Origin:'https://annaone.com.br'}}),config)).status,401);
});

test('revoked registration denies issuance; registration/revision checked and no token on audit failure',async()=>{
 const endpoint=(path,body)=>new Request('https://issuer.test/v1/provisioning/'+path,{method:body?'POST':'GET',headers:{Origin:'https://annaone.com.br',Authorization:'Bearer a.b.c',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 assert.equal((await issuer.fetch(endpoint('installations/register',{instance:INSTANCE,confirm:false}),config)).status,400);
 const reg=await issuer.fetch(endpoint('installations/register',{instance:INSTANCE,confirm:true}),config);assert.equal(reg.status,200);
 const old=registration.revision;assert.equal((await issuer.fetch(endpoint('installations/status',{instance:INSTANCE,revision:old,status:'revoked',reason:'Teste'}),config)).status,200);
 assert.equal((await issuer.fetch(request(),config)).status,403);
 assert.equal((await issuer.fetch(endpoint('installations/status',{instance:INSTANCE,revision:old,status:'active',reason:'Teste'}),config)).status,409);
 await issuer.fetch(endpoint('installations/status',{instance:INSTANCE,revision:registration.revision,status:'active',reason:'Reativação'}),config);
 const fail=makeIssuer({clock:()=>NOW,authorize:async()=>({subject:SUB,organization:ORG}),createRegistry:()=>({...mockRegistry,grant:async()=>{throw Error('DB unavailable')}})});const res=await fail.fetch(request(),config);assert.equal(res.status,503);assert.equal((await res.json()).grant,undefined);
 assert.equal((await issuer.fetch(request(),{...config,REGISTRY_ENABLED:'false'})).status,503);
});

test('Master context checks configured registry without writing before enabling controls',async()=>{let checks=0;const req=new Request('https://issuer.test/v1/provisioning/context',{headers:{Origin:'https://annaone.com.br',Authorization:'Bearer a.b.c'}});const failing=makeIssuer({authorize:async()=>({subject:SUB,organization:ORG}),createRegistry:()=>({get:async()=>{checks++;throw Error('database down')}})});assert.equal((await failing.fetch(req,config)).status,503);assert.equal(checks,1);const disabled=await failing.fetch(req,{...config,REGISTRY_ENABLED:'false'});assert.equal(disabled.status,200);assert.equal(checks,1);assert.equal((await disabled.json()).enabled,false);});

test('public anchor only Master, private key mismatch never returns a grant',async()=>{const req=new Request('https://issuer.test/v1/provisioning/issuer-key',{headers:{Origin:'https://annaone.com.br',Authorization:'Bearer a.b.c'}});const r=await issuer.fetch(req,{...config,ENABLE_ISSUER:'false'});assert.equal(r.status,200);assert.deepEqual(await r.json(),{kid:'fixture',publicKey:config.ISSUER_PUBLIC_KEY});const wrong={...config,ISSUER_PUBLIC_KEY:generateKeyPairSync('ed25519').publicKey.export({format:'jwk'}).x};assert.equal((await issuer.fetch(req,wrong)).status,503);const b=await issuer.fetch(request(),wrong);assert.equal(b.status,503);assert.equal((await b.json()).grant,undefined);});
