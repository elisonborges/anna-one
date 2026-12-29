import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPair,SignJWT} from 'jose';
import {readBearer,verifyPortalIdentity,masterStatusError} from '../portal-auth.mjs';
const {privateKey,publicKey}=await generateKeyPair('EdDSA');
const other=await generateKeyPair('EdDSA');
const now=Math.floor(Date.now()/1000);
const config={issuer:'https://portal.example/auth',audience:'portal'};
const base={sub:'f78b86b1-5088-4a4a-826e-77849b9ff789',iss:config.issuer,aud:'portal',iat:now,exp:now+120,email:' TEST@Example.com ',email_verified:true};
const signed=(claims=base,key=privateKey,header={alg:'EdDSA',kid:'portal-key'})=>new SignJWT(claims).setProtectedHeader(header).sign(key);
test('valid central token preserves stable subject and normalized email',async()=>{
 const token=await signed(); assert.deepEqual(await verifyPortalIdentity(readBearer('Bearer '+token),publicKey,config),{subject:base.sub,email:'test@example.com',emailVerified:true});
});
test('optional audience configuration remains backward compatible',async()=>{
 const {aud,...claims}=base; assert.equal((await verifyPortalIdentity(await signed(claims),publicKey,{issuer:config.issuer})).subject,base.sub);
});
for(const [name,patch] of [['wrong issuer',{iss:'https://other.example'}],['wrong audience',{aud:'other'}],['invalid subject',{sub:'non-uuid'}],['exp absent',{exp:undefined}],['iat absent',{iat:undefined}],['expired',{exp:now-1}],['future issue',{iat:now+60}],['excess lifetime',{exp:now+901}],['reversed duration',{iat:now+10,exp:now+5}],['fractional iat',{iat:now-0.1}],['future nbf',{nbf:now+60}]]){
 test(name+' denied',async()=>assert.rejects(verifyPortalIdentity(await signed({...base,...patch}),publicKey,config),{status:401}));
}
test('wrong signature denied',async()=>assert.rejects(verifyPortalIdentity(await signed(base,other.privateKey),publicKey,config),{status:401}));
test('missing key id denied',async()=>assert.rejects(verifyPortalIdentity(await signed(base,privateKey,{alg:'EdDSA'}),publicKey,config),{status:401}));
test('embedded key URL denied',async()=>assert.rejects(verifyPortalIdentity(await signed(base,privateKey,{alg:'EdDSA',kid:'x',jku:'https://evil.example'}),publicKey,config),{status:401}));
test('malformed or oversized token denied',()=>{for(const x of ['', 'Bearer invalid','Bearer a.b.c extra','Bearer '+'a'.repeat(8200)+'.b.c'])assert.throws(()=>readBearer(x),{status:401});});
test('distinguish expired session, denied Master and provider outage',()=>{
 assert.equal(masterStatusError(401).status,401);assert.equal(masterStatusError(403).status,403);
 for(const v of [429,500,503,504])assert.equal(masterStatusError(v).status,503);assert.equal(masterStatusError(404).status,502);
});
test('safe reason codes separate issuer, audience and lifetime without exposing claims or token',async()=>{
 for(const [patch,stage] of [[{iss:'https://other.example'},'jwt_claim_iss'],[{aud:'another'},'jwt_claim_aud'],[{exp:now+901},'jwt_claim_window']]){
  await assert.rejects(verifyPortalIdentity(await signed({...base,...patch}),publicKey,config),e=>e.status===401&&e.authStage===stage&&e.message==='Sessão inválida ou expirada.');
 }
});
