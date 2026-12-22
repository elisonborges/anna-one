import test from 'node:test';import assert from 'node:assert/strict';import {generateKeyPair,exportJWK,SignJWT} from 'jose';import {spawn} from 'node:child_process';import {once} from 'node:events';import net from 'node:net';
test('real HTTP server: verified Portal bridge, scoped workspaces, denied cross-institution, Master, cookie CSRF',async()=>{
 const {privateKey,publicKey}=await generateKeyPair('EdDSA');
 const jwk={...await exportJWK(publicKey),kid:'nexus-test',alg:'EdDSA',use:'sig'};
 const issuer='https://no-auth.invalid/auth',now=Math.floor(Date.now()/1000);
 const signed=async sub=>new SignJWT({sub,email:'synthetic@example.test',email_verified:true,iss:issuer,iat:now,exp:now+300}).setProtectedHeader({alg:'EdDSA',kid:'nexus-test'}).sign(privateKey);
 const member='20000000-0000-4000-8000-000000000001',master='20000000-0000-4000-8000-000000000002',denied='20000000-0000-4000-8000-000000000003';
 const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',c='00000000-0000-4000-8000-000000000003';
 const oa='10000000-0000-4000-8000-000000000001',oc='10000000-0000-4000-8000-000000000003';
 const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;listener.close();await once(listener,'close');
 const child=spawn(process.execPath,['--import','./tests/mock-portal-http.mjs','server.mjs'],{env:{...process.env,DATABASE_URL:'postgresql://synthetic:synthetic@no-database.invalid/test',AUTH_JWKS_URL:'https://no-auth.invalid/jwks',AUTH_ISSUER:issuer,NEXUS_TEST_JWK:JSON.stringify(jwk),PORT:String(port)},stdio:['ignore','pipe','pipe']});
 const base='http://127.0.0.1:'+port;let errors='';child.stderr.on('data',v=>errors+=v);
 try{
  let ready=false;for(let i=0;i<50;i++){try{if((await fetch(base+'/health')).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,100))}assert.ok(ready,errors);
  const bridge=(sub,origin='https://annaone.com.br',cookie='')=>signed(sub).then(token=>fetch(base+'/api/portal-nexus/session',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+token,Cookie:cookie,'Content-Type':'application/json'},body:'{}'}));
  const memberRes=await bridge(member);assert.equal(memberRes.status,200,await memberRes.clone().text());const cookie=memberRes.headers.get('set-cookie').split(';')[0];assert.match(memberRes.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);assert.equal(memberRes.headers.get('access-control-allow-credentials'),'true');
  const session=await fetch(base+'/api/session',{headers:{Cookie:cookie}});assert.equal(session.status,200);assert.equal((await session.json()).subject,member);
  const orgs=await fetch(base+'/api/me',{headers:{Cookie:cookie}});assert.equal(orgs.status,200,errors+' '+await orgs.clone().text());const list=(await orgs.json()).organizations;assert.deepEqual(list.map(x=>[x.master_institution_id,x.role]),[[a,'manager'],[b,'member']]);
  const choose=(id,origin='https://nexus.annaone.com.br')=>fetch(base+'/api/workspace/select',{method:'POST',headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({institution_id:id})});
  const first=await choose(a);assert.equal(first.status,200,await first.clone().text());assert.equal((await first.json()).organization.role,'manager');
  const second=await choose(b);assert.equal(second.status,200,await second.clone().text());assert.equal((await second.json()).organization.role,'member');
  assert.equal((await choose(c)).status,403);assert.equal((await choose(a,'https://evil.example')).status,403);
  assert.equal((await fetch(base+'/api/projects?org='+oc,{headers:{Cookie:cookie}})).status,403);
  assert.equal((await fetch(base+'/api/me',{headers:{Authorization:'Bearer '+await signed(member)}})).status,401);
  assert.equal((await bridge(denied)).status,403);assert.equal((await bridge(member,'https://evil.example')).status,403);
  assert.equal((await bridge(master,'https://nexus.annaone.com.br',cookie)).status,403);
  const m=await bridge(master);assert.equal(m.status,200);const mc=m.headers.get('set-cookie').split(';')[0];
  const ml=await fetch(base+'/api/me',{headers:{Cookie:mc}});assert.equal(ml.status,200);assert.deepEqual((await ml.json()).organizations.map(x=>x.role),['admin','admin','admin']);
  assert.equal((await fetch(base+'/api/session/logout',{method:'POST',headers:{Origin:'https://evil.example',Cookie:cookie}})).status,403);
  const logout=await fetch(base+'/api/session/logout',{method:'POST',headers:{Origin:'https://nexus.annaone.com.br',Cookie:cookie}});assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
 }finally{child.kill();await once(child,'exit')}
});
