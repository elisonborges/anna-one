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
 const child=spawn(process.execPath,['--import','./tests/mock-portal-http.mjs','server.mjs'],{env:{...process.env,DATABASE_URL:'postgresql://synthetic:synthetic@no-database.invalid/test',AUTH_JWKS_URL:'https://no-auth.invalid/jwks',AUTH_ISSUER:issuer,NEXUS_TEST_JWK:JSON.stringify(jwk),NEXUS_DIRECTORY_SERVICE_KEY:'ns_'+'a'.repeat(64),NEXUS_EMAIL_ENABLED:'true',RESEND_API_KEY:'re_synthetic_only',NEXUS_EMAIL_FROM:'test@example.test',PORT:String(port)},stdio:['ignore','pipe','pipe']});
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
  // Business dedicated Master contract: separate from every cookie-only application route.
  const bi='/api/integrations/v1/business/',auth={Authorization:'Bearer '+await signed(master)};
  const bo=await fetch(base+bi+'organizations',{headers:auth});assert.equal(bo.status,200,await bo.clone().text());assert.deepEqual((await bo.json()).organizations.map(o=>Object.keys(o).sort()),[['id','name'],['id','name'],['id','name']]);assert.equal(bo.headers.get('access-control-allow-origin'),null);
  const bp=await fetch(base+bi+'projects?org='+oa,{headers:auth});assert.equal(bp.status,200,await bp.clone().text());assert.deepEqual(await bp.json(),{schema_version:'1.0',projects:[{id:'40000000-0000-4000-8000-000000000001',name:'Synthetic project',card_type:'project',completion_status:'active',paused:false}]});
  for(const [target,method,headers,status] of [[bi+'organizations','GET',{},401],[bi+'organizations','GET',{Cookie:mc},403],[bi+'organizations','GET',{Authorization:'Bearer '+await signed(member)},403],[bi+'organizations','GET',{...auth,Origin:'https://annaone.com.br'},403],[bi+'organizations','POST',auth,405],[bi+'organizations','OPTIONS',auth,405],[bi+'projects','GET',auth,400],[bi+'projects?org=10000000-0000-4000-8000-000000000009','GET',auth,403],['/api/me','GET',auth,401]])assert.equal((await fetch(base+target,{method,headers})).status,status,target);
  const readinessResponse=await fetch(base+'/health/readiness');assert.equal(readinessResponse.status,200);assert.deepEqual(await readinessResponse.json(),{ok:true,service:'anna-nexus',version:'0.2.0',database:'reachable',schema:'ready'});
  const directoryHealth=await fetch(base+'/health/directory');assert.deepEqual(await directoryHealth.json(),{directory:'connected'});
  const team=await fetch(base+'/api/members?org='+oa,{headers:{Cookie:mc}});assert.equal(team.status,200,await team.clone().text());
  const people=(await team.json()).members;assert.deepEqual(people.map(m=>[m.auth_subject,m.role,m.active,m.portal_access]),[[member,'manager',true,'authorized'],[denied,'member',false,'blocked']]);
  const mutate=(path,body,method='POST')=>fetch(base+path+'?org='+oa,{method,headers:{Cookie:mc,Origin:'https://nexus.annaone.com.br','Content-Type':'application/json'},body:JSON.stringify(body)});
  const sync=await mutate('/api/members/sync',{});assert.equal(sync.status,200,await sync.clone().text());assert.equal((await sync.json()).created,1);
  assert.equal((await mutate('/api/members/'+denied,{active:true},'PATCH')).status,403);
  assert.equal((await mutate('/api/members/'+member,{role:'admin'},'PATCH')).status,403);
  assert.equal((await mutate('/api/invitations',{email:'revoked@example.test',role:'member'})).status,403);
  const preview=await fetch(base+'/api/invitations/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:'a'.repeat(64)})});assert.equal(preview.status,403);assert.ok(!(await preview.text()).includes('revoked@example.test'));
  const card='40000000-0000-4000-8000-000000000001';
  assert.equal((await mutate('/api/cards/'+card+'/assign',{email:'revoked@example.test'})).status,403);
  // Schedule routes reuse central workspace access and project visibility.
  const otherCard='40000000-0000-4000-8000-000000000002';
  const scheduleTask='60000000-0000-4000-8000-000000000001';
  const schedule=(org,project,auth,method='GET',body)=>fetch(base+'/api/projects/'+project+'/schedule?org='+org,{method,headers:{Cookie:auth,Origin:'https://nexus.annaone.com.br','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const schedulePlan=[{task_id:scheduleTask,start:'2027-01-01',end:'2027-01-02',milestone:false,predecessors:[]}];
  const readSchedule=await schedule(oa,card,cookie);assert.equal(readSchedule.status,200,await readSchedule.clone().text());assert.equal((await readSchedule.json()).editable,true);
  const putSchedule=await schedule(oa,card,cookie,'PUT',{revision:0,plan:schedulePlan});assert.equal(putSchedule.status,200,await putSchedule.clone().text());assert.equal((await putSchedule.json()).revision,1);
  assert.equal((await schedule(oa,otherCard,cookie)).status,404);
  assert.equal((await schedule(oc,card,cookie)).status,403);
  const readOnly=await schedule('10000000-0000-4000-8000-000000000002',otherCard,cookie);assert.equal(readOnly.status,200);assert.equal((await readOnly.json()).editable,false);
  assert.equal((await schedule('10000000-0000-4000-8000-000000000002',otherCard,cookie,'PUT',{revision:0,plan:schedulePlan})).status,403);
  assert.equal((await schedule(oa,card,mc)).status,200);
  const templatesRead=await fetch(base+'/api/project-templates?org='+oa,{headers:{Cookie:cookie}});assert.equal(templatesRead.status,200);
  assert.equal((await fetch(base+'/api/project-templates?org=10000000-0000-4000-8000-000000000002',{headers:{Cookie:cookie}})).status,403);
  assert.equal((await fetch(base+'/api/projects/'+card+'/recurrences?org='+oa,{headers:{Cookie:cookie}})).status,200);
  assert.equal((await fetch(base+'/api/projects/'+otherCard+'/recurrences?org='+oa,{headers:{Cookie:cookie}})).status,404);
  const capacity=await fetch(base+'/api/team/capacity?org='+oa,{headers:{Cookie:cookie}});assert.equal(capacity.status,200,await capacity.clone().text());assert.equal((await capacity.json()).scope,'managed_projects');
  assert.equal((await fetch(base+'/api/team/capacity?org=10000000-0000-4000-8000-000000000002',{headers:{Cookie:cookie}})).status,403);
  const globalCapacity=await fetch(base+'/api/team/capacity?org='+oa,{headers:{Cookie:mc}});assert.equal(globalCapacity.status,200);assert.equal((await globalCapacity.json()).can_configure,true);
  const exp=(org,fmt,project='',auth=cookie)=>fetch(base+'/api/reports/export?org='+org+'&format='+fmt+'&days=30&project='+project,{headers:{Cookie:auth}});
  const pdf=await exp(oa,'pdf',card);assert.equal(pdf.status,200,await pdf.clone().text());assert.equal(pdf.headers.get('content-type'),'application/pdf');assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,4).toString(),'%PDF');
  const excel=await exp(oa,'xlsx',card);assert.equal(excel.status,200);assert.equal(Buffer.from(await excel.arrayBuffer()).subarray(0,2).toString(),'PK');
  assert.equal((await exp(oa,'xlsx',otherCard)).status,403);
  assert.equal((await exp('10000000-0000-4000-8000-000000000002','pdf')).status,403);
  assert.equal((await exp(oa,'zip')).status,400);
  // Recipient was initially authorized, but its verified e-mail changed between assignment and delivery.
  // No actual external provider is available in the fixture. A provider call rather than an authorization block would return failed, not blocked.
  const guarded=await mutate('/api/cards/'+card+'/assign',{email:'staff@example.test'});
  assert.equal(guarded.status,201,await guarded.clone().text());assert.equal((await guarded.json()).email_status,'blocked');


  assert.equal((await fetch(base+'/api/session/logout',{method:'POST',headers:{Origin:'https://evil.example',Cookie:cookie}})).status,403);
  const logout=await fetch(base+'/api/session/logout',{method:'POST',headers:{Origin:'https://nexus.annaone.com.br',Cookie:cookie}});assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
 }finally{child.kill();await once(child,'exit')}
});
