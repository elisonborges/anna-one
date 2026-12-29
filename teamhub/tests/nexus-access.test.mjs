import test from 'node:test';import assert from 'node:assert/strict';
import {cookieAssertion,portalCookie,clearCookie,effectiveRole,validateContext,centralResolver} from '../nexus-access.mjs';
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',c='00000000-0000-4000-8000-000000000003';
const subject='00000000-0000-4000-8000-000000000004';
const ctx={scope:'nexus-context-v1',authenticated:true,user_id:subject,master:false,institutions:[{institution_id:a,name:'A',role:'manager'},{institution_id:b,name:'B',role:'teacher'}]};
const exp=Math.floor(Date.now()/1000)+500;
const token='aaa.'+Buffer.from(JSON.stringify({exp})).toString('base64url')+'.bbb';
test('roles scoped by UUID and capped by the central role',()=>{
 assert.equal(effectiveRole(ctx,a,'manager'), 'manager');assert.equal(effectiveRole(ctx,b,'admin'),'member');
 assert.equal(effectiveRole(ctx,c,'admin'),null);assert.equal(effectiveRole(ctx,a,'guest'),'guest');
 assert.equal(effectiveRole(ctx,a,'manager',false),null);assert.equal(effectiveRole(ctx,b,null),'member');
});
test('Master reaches every authorized active mapped institution without a local role',()=>{
 assert.equal(effectiveRole({...ctx,master:true},a,null),'admin');assert.equal(effectiveRole({...ctx,master:true},b,'member',false),'admin');assert.equal(effectiveRole({...ctx,master:true},c,'admin'),null)
});
test('reject context from another identity and malformed institution',()=>{
 assert.throws(()=>validateContext(ctx,c),{status:502});assert.throws(()=>validateContext({...ctx,institutions:[{institution_id:'not-a-uuid',name:'same',role:'admin'}]},subject),{status:502})
});
test('HttpOnly same-site secure cookie, bounded expiry and duplicate rejection',()=>{
 const v=portalCookie(token);assert.match(v,/Secure; HttpOnly; SameSite=Strict; Max-Age=/);assert.equal(cookieAssertion(v),token);assert.equal(cookieAssertion(v+'; nexus_portal_assertion=other'),null);assert.match(clearCookie(),/Max-Age=0/);
});
test('revalidate revoked grant after 60 seconds and fail closed on outage',async()=>{
 let now=Date.now(),calls=0,revoked=false,offline=false;
 const resolver=centralResolver({clock:()=>now,fetcher:async()=>{calls++;if(offline)throw Error('offline');return new Response(JSON.stringify(revoked?{...ctx,institutions:[]}:ctx),{status:200})}});
 assert.equal((await resolver(token,subject)).institutions.length,2);
 revoked=true;now+=59000;assert.equal((await resolver(token,subject)).institutions.length,2);assert.equal(calls,1);
 now+=2000;assert.equal((await resolver(token,subject)).institutions.length,0);assert.equal(calls,2);
 offline=true;now+=61000;await assert.rejects(resolver(token,subject),{status:503});
});
test('central authorization has fixed trusted Portal origin, no redirects and no bypass on denial',async()=>{
 const token='a.b.c';
 const r=centralResolver({duration:0,fetcher:async(url,opts)=>{
  assert.equal(url,'https://anna-one-auditoria.elisonborg.workers.dev/v1/nexus/context');
  assert.equal(opts.headers.Origin,'https://annaone.com.br');assert.equal(opts.headers.Authorization,'Bearer '+token);assert.equal(opts.redirect,'error');
  return new Response('{}',{status:403});
 }});
 await assert.rejects(r(token,'subject'),e=>e.status===403&&e.authStage==='central_http_403');
});
