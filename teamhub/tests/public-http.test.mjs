import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import net from 'node:net';
test('real Node HTTP entry point rejects unauthenticated access and limits CORS',async()=>{
 const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');const port=listener.address().port;listener.close();await once(listener,'close');
 const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,DATABASE_URL:'postgresql://synthetic:synthetic@no-database.invalid/test',AUTH_JWKS_URL:'https://no-auth.invalid/jwks',AUTH_ISSUER:'https://no-auth.invalid/auth',PORT:String(port)},stdio:['ignore','pipe','pipe']});
 const base='http://127.0.0.1:'+port;
 try{
  let ready=false;
  for(let i=0;i<50;i++){try{const r=await fetch(base+'/health');if(r.ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,100))}
  assert.ok(ready,'server ready');const health=await fetch(base+'/health');assert.deepEqual(await health.json(),{ok:true,service:'anna-nexus',version:'0.2.0',check:'liveness'});
  for(const path of ['/api/me','/api/master/organizations','/api/projects?org=00000000-0000-4000-8000-000000000000','/api/projects/40000000-0000-4000-8000-000000000001/schedule?org=00000000-0000-4000-8000-000000000000','/api/production/40000000-0000-4000-8000-000000000001/quality-summary?org=00000000-0000-4000-8000-000000000000']){
   assert.equal((await fetch(base+path)).status,401);
   assert.equal((await fetch(base+path,{headers:{Authorization:'Bearer invalid'}})).status,401);
  }
  for(const origin of ['https://annaone.com.br','https://www.annaone.com.br']){
   const r=await fetch(base+'/api/master/organizations',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'Authorization'}});
   assert.equal(r.status,204);assert.equal(r.headers.get('access-control-allow-origin'),origin);
   const denied=await fetch(base+'/api/master/organizations',{headers:{Origin:origin}});assert.equal(denied.status,401);assert.equal(denied.headers.get('access-control-allow-origin'),origin);
  }
  const evil=await fetch(base+'/api/master/organizations',{method:'OPTIONS',headers:{Origin:'https://annaone.com.br.evil.example'}});
  assert.equal(evil.status,405);assert.equal(evil.headers.get('access-control-allow-origin'),null);
  assert.equal((await fetch(base+'/api/master/organizations',{headers:{Origin:'https://evil.example'}})).status,403);
  assert.equal((await fetch(base+'/api/invitations/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:'invalid'})})).status,400);
  for(const body of ['null','[]','"invalid"'])assert.equal((await fetch(base+'/api/invitations/preview',{method:'POST',headers:{'Content-Type':'application/json'},body})).status,400);
 }finally{child.kill();await once(child,'exit')}
});
