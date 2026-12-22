import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifyBearer} from '../src/auth.js';
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const pair=()=>generateKeyPairSync('ed25519');
const issuer='https://p10-8-key-test.invalid',url=issuer+'/jwks',env={AUTH_ISSUER:issuer,AUTH_JWKS_URL:url};
const kid='public-test',actor='00000000-0000-4000-8000-000000000001';
const req=(p,now,id=kid)=>{const t=encode({alg:'EdDSA',kid:id})+'.'+encode({iss:issuer,sub:actor,iat:now,exp:now+900});return new Request('https://worker.invalid/test',{headers:{Authorization:'Bearer '+t+'.'+sign(null,Buffer.from(t),p.privateKey).toString('base64url')}})};
test('Agenda coalesces only public key reads; signature and expiry are always checked',async()=>{
 const oldFetch=globalThis.fetch,oldNow=Date.now,p=pair(),rotated=pair(),now=oldNow(),request=req(p,Math.floor(now/1000));let calls=0,current=p,fail=false;Date.now=()=>now;
 globalThis.fetch=async()=>{calls++;if(fail)throw Error("network");return {url,ok:true,json:async()=>({keys:[{...current.publicKey.export({format:'jwk'}),kid,alg:'EdDSA'}]})}};
 try{
  const verified=await Promise.all(Array.from({length:50},()=>verifyBearer(request,env,{cachePublicKeys:true})));assert.equal(calls,1);assert.ok(verified.every(x=>x.userId===actor));
  await assert.rejects(verifyBearer(req(rotated,Math.floor(now/1000)),env,{cachePublicKeys:true}));assert.equal(calls,1);
  await assert.rejects(verifyBearer(req(p,Math.floor(now/1000),'unknown'),env,{cachePublicKeys:true}));assert.equal(calls,1);
  current=rotated;Date.now=()=>now+31000;
  await assert.rejects(verifyBearer(request,env,{cachePublicKeys:true}));assert.equal(calls,2);
  assert.equal((await verifyBearer(req(rotated,Math.floor((now+31000)/1000)),env,{cachePublicKeys:true})).userId,actor);
  Date.now=()=>now+62000;fail=true;await assert.rejects(verifyBearer(req(rotated,Math.floor((now+62000)/1000)),env,{cachePublicKeys:true}));assert.equal(calls,3);fail=false;assert.equal((await verifyBearer(req(rotated,Math.floor((now+62000)/1000)),env,{cachePublicKeys:true})).userId,actor);assert.equal(calls,4);
  Date.now=()=>now+901000;await assert.rejects(verifyBearer(request,env,{cachePublicKeys:true}));assert.equal(calls,4);
 }finally{globalThis.fetch=oldFetch;Date.now=oldNow}
});
test('Cold or expired JWKS fails closed; no stale fallback or redirected origin',async()=>{
 const old=globalThis.fetch,issuer2='https://p10-8-cold.invalid',env2={AUTH_ISSUER:issuer,AUTH_JWKS_URL:issuer2+'/jwks'},p=pair(),now=Math.floor(Date.now()/1000);
 try{
  globalThis.fetch=async()=>({url:'https://foreign.invalid/jwks',ok:true,json:async()=>({keys:[{...p.publicKey.export({format:'jwk'}),kid}]})});
  await assert.rejects(verifyBearer(req(p,now),env2,{cachePublicKeys:true}));
  globalThis.fetch=async()=>({url:env2.AUTH_JWKS_URL,ok:true,json:async()=>({keys:[{...p.publicKey.export({format:'jwk'}),kid}]})});
  assert.equal((await verifyBearer(req(p,now),env2,{cachePublicKeys:true})).userId,actor);
 }finally{globalThis.fetch=old}
});
