'use strict';
// Same Neon Auth issuer/signature requirements as the central Portal Worker.
// No trust in client-provided identities, and no cross-Worker HTTP dependency.
const {webcrypto}=require('node:crypto');
const issuer='https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech';
const jwksUrl=issuer+'/neondb/auth/.well-known/jwks.json';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const jwtPattern=/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const asJson=s=>JSON.parse(Buffer.from(s,'base64url').toString('utf8'));
async function verifyCentralJwt(authorization,fetcher=fetch,loadKeys){
 if(typeof authorization!=='string'||authorization.length>8192||!jwtPattern.test(authorization))return {status:401};
 let h,p,s,header,claims;
 try{
  [h,p,s]=authorization.slice(7).split('.');header=asJson(h);claims=asJson(p);
  const now=Math.floor(Date.now()/1000);
  if(header.alg!=='EdDSA'||typeof header.kid!=='string'||!header.kid||header.crit||header.jwk||header.jku||
     claims.iss!==issuer||!uuid.test(claims.sub||'')||!Number.isInteger(claims.exp)||claims.exp<=now||
     !Number.isInteger(claims.iat)||claims.iat>now+30||claims.exp-claims.iat>900||
     (claims.nbf!==undefined&&(!Number.isInteger(claims.nbf)||claims.nbf>now)))return {status:401};
 }catch(_){return {status:401};}
 let keys;
 try{
  let data;
  if(loadKeys){data=await loadKeys();}
  else{
   const r=await fetcher(jwksUrl,{redirect:'manual'});
   if(!r.ok||(r.url&&new URL(r.url).origin!==issuer))return {status:503,stage:'portal_jwks'};
   data=await r.json();
  }
  if(!Array.isArray(data?.keys))return {status:503,stage:'portal_jwks'};
  keys=data.keys.filter(k=>k.kid===header.kid&&k.kty==='OKP'&&k.crv==='Ed25519'&&(!k.alg||k.alg==='EdDSA')&&(!k.use||k.use==='sig')&&typeof k.x==='string');
 }catch(e){console.warn('[service-desk/portal-jwks]',{code:e?.code||'internal',name:e?.name||'Error'});return {status:503,stage:'portal_jwks'};}
 if(keys.length!==1)return {status:401};
 try{
  const key=await (globalThis.crypto?.subtle||webcrypto.subtle).importKey('jwk',keys[0],'Ed25519',false,['verify']);
  const valid=await (globalThis.crypto?.subtle||webcrypto.subtle).verify('Ed25519',key,Buffer.from(s,'base64url'),Buffer.from(h+'.'+p));
  return valid?{status:200,userId:claims.sub}:{status:401};
 }catch(_){return {status:401};}
}
module.exports={verifyCentralJwt,issuer,jwksUrl};
