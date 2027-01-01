import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {makeHandler,registryFromQuery,canonical,hash,b64} from './worker.mjs';
import {makeGuideBridge,queries} from './guide-bridge.mjs';
const ORG='10000000-0000-4000-8000-000000000001',STORE='10000000-0000-4000-8000-000000000002',INSTANCE='10000000-0000-4000-8000-000000000003',MASTER='10000000-0000-4000-8000-000000000004',OWNER='10000000-0000-4000-8000-000000000005',LISTING='10000000-0000-4000-8000-000000000006',GRANT='10000000-0000-4000-8000-000000000007',FOREIGN='10000000-0000-4000-8000-000000000008';
const scope={org:ORG,store:STORE,instance:INSTANCE,actor:MASTER};
const profile=await hash('Fictício São João'),now=()=>Math.floor(Date.now()/1000);
let db,env,worker,key,pub,fingerprint,token,proof,receipt,consentRev=0,identity=MASTER,masterAuthorized=true,activeOrg=true;
const read=path=>readFile(new URL(path,import.meta.url),'utf8');
const fixture=await read('../../services/anna-gestao-comercial/issuer/db/001-installation-registry.sql');
async function callAs(role,fn){
 await db.exec('SET ROLE '+role);try{return await fn()}finally{await db.exec('RESET ROLE')}
}
const masterRegistry=registryFromQuery((q,args)=>db.query(q,args));
const run=(op,d={},s=scope)=>callAs('anna_commerce_guia_master',()=>masterRegistry(s,op,d));
const ownerConsent=(actor=OWNER,approved=true,fpr=fingerprint,revision=consentRev)=>callAs('anna_commerce_guia_consent',async()=>{const q=await db.query('SELECT anna_commerce_guia_link.guide_owner_consent($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) AS r',[ORG,STORE,INSTANCE,actor,revision+1,revision,LISTING,1,profile,'Fictício São João',fpr,now()+600,approved]);return q.rows[0].r});
const keypair=async()=>crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
async function setLocal(){key=await keypair();pub=b64(await crypto.subtle.exportKey('raw',key.publicKey));fingerprint=await hash(new Uint8Array(await crypto.subtle.exportKey('raw',key.publicKey)))}
async function request(path,data={},opts={}){
 const h={'Content-Type':'application/json','Origin':'https://annaone.com.br','Authorization':'Bearer aaa.bbb.ccc',...opts.headers};
 const response=await (opts.worker||worker).fetch(new Request('https://private.annaone.test/v1/link/'+path,{method:'POST',headers:h,body:opts.raw??canonical(data)}),opts.env||env);
 return {status:response.status,data:await response.json()};
}
async function makeProof(t=token,k=key){
 const p=JSON.parse(Buffer.from(t.split('.')[1],'base64url'));
 return canonical({type:'anna.commerce.guia-link.proof.v1',challengeDigest:await hash(t),challengeId:p.challengeId,nonce:p.nonce,kid:p.kid,signature:b64(await crypto.subtle.sign('Ed25519',k.privateKey,new TextEncoder().encode('anna.commerce.guia-link.proof.v1\0'+t)))})
}
async function enroll(){const r=await request('enroll',{confirm:true,publicKey:pub,fingerprint});assert.equal(r.status,200,JSON.stringify(r));return r.data}
async function issue(){const r=await request('challenge',{confirm:true});assert.equal(r.status,200,JSON.stringify(r));return r.data.challenge}
async function confirm(p=proof){return request('proof',{confirm:true,proof:p})}
const claims=t=>JSON.parse(Buffer.from(t.split('.')[1],'base64url'));
const statusData=t=>({challengeId:claims(t).challengeId,listingId:LISTING,listingRevision:1,publicProfileHash:profile});
before(async()=>{
 db=new PGlite();await db.exec(fixture);await db.exec(await read('./001-link-registry.sql'));await db.exec(await read('./002-private-guide.sql'));
 let n=now();
 await db.query('INSERT INTO anna_commerce_provisioning.pilot_scopes(organization,store,active) VALUES($1,$2,true)',[ORG,STORE]);
 await db.query("SELECT anna_commerce_provisioning.register_installation($1,$2,$3,$4)",[ORG,STORE,INSTANCE,MASTER]);
 await db.query("SELECT anna_commerce_provisioning.record_grant($1,$2,$3,$4,1,$5,$6,$7,'lab-key',$8)",[ORG,STORE,INSTANCE,MASTER,GRANT,n-10,n+1000,'a'.repeat(64)]);
 await db.query("INSERT INTO anna_commerce_guia_link.pilots(organization,store,instance,until_at) VALUES($1,$2,$3,clock_timestamp()+interval '15 minutes')",[ORG,STORE,INSTANCE]);
 env={LINK_HOMOLOGATION_ENABLED:'true',PILOT_ORGANIZATION_ID:ORG,PILOT_STORE_ID:STORE,PILOT_INSTANCE_ID:INSTANCE,MASTER_AUTH:{fetch:async r=>{const p=new URL(r.url).pathname;assert.equal(r.headers.get('Authorization'),'Bearer aaa.bbb.ccc');const data=p==='/v1/auth/verify'?{authenticated:true,user_id:identity}:p==='/v1/admin/authorize'?{authenticated:true,admin_authorized:masterAuthorized}:{items:activeOrg?[{id:ORG,status:'active'}]:[]};return Response.json(data)}}};
 for(const name of ['LINK_AUTHORITY','LINK_RECEIPT']){const k=await keypair();env[name+'_PRIVATE']=b64(await crypto.subtle.exportKey('pkcs8',k.privateKey));env[name+'_PUBLIC']=b64(await crypto.subtle.exportKey('raw',k.publicKey))}
 worker=makeHandler({createRegistry:()=>async(s,op,d)=>run(op,d,s)});await setLocal()
});
after(async()=>db?.close());
test('default gate disabled before auth',async()=>{assert.equal((await request('context',{}, {env:{}})).status,503)});
test('anonymous, wrong origin and invalid method denied',async()=>{assert.equal((await request('context',{}, {headers:{Authorization:''}})).status,401);assert.equal((await request('context',{}, {headers:{Origin:'https://evil.test'}})).status,403)});
test('non-Master denied',async()=>{masterAuthorized=false;try{assert.equal((await request('context')).status,403)}finally{masterAuthorized=true}});
test('foreign/inactive org denied',async()=>{activeOrg=false;try{assert.equal((await request('context')).status,403)}finally{activeOrg=true}});
test('SQL pilot defaults closed',async()=>{assert.equal((await request('context')).status,409);await db.exec('UPDATE anna_commerce_guia_link.pilots SET enabled=true')});
test('master role cannot forge owner consent or select table',async()=>{await assert.rejects(callAs('anna_commerce_guia_master',()=>db.query('SELECT * FROM anna_commerce_guia_link.consent')),/permission denied/);await assert.rejects(callAs('anna_commerce_guia_master',()=>db.query('SELECT anna_commerce_guia_link.owner_consent($1,$2,$3,$4,0,$5,1,$6,$7,$8,$9,true)',[ORG,STORE,INSTANCE,MASTER,LISTING,profile,'Fictício',fingerprint,now()+500])),/permission denied/)});
test('public and application roles cannot execute internal scope or snapshot',async()=>{for(const role of ['anna_commerce_guia_master','anna_commerce_guia_consent']){await assert.rejects(callAs(role,()=>db.query('SELECT anna_commerce_guia_link.snapshot($1,$2,$3,$4)',[ORG,STORE,INSTANCE,MASTER])),/permission denied/);await assert.rejects(callAs(role,()=>db.query('SELECT anna_commerce_guia_link.lock_scope($1,$2,$3,$4,true)',[ORG,STORE,INSTANCE,MASTER])),/permission denied/)}const q=await db.query("SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='anna_commerce_guia_link' AND EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')");assert.equal(q.rows[0].n,0)});
test('owner role cannot execute Master operation',async()=>{await assert.rejects(callAs('anna_commerce_guia_consent',()=>masterRegistry(scope,'context',{})),/permission denied/)});
test('no enrollment before owner consent',async()=>{assert.equal((await request('enroll',{confirm:true,publicKey:pub,fingerprint})).status,409)});
test('Master cannot be independent owner; separate role records approval',async()=>{await assert.rejects(ownerConsent(MASTER),/independent_owner_required/);consentRev=await ownerConsent();assert.equal(consentRev,1)});
test('Master identity and store verified at database',async()=>{identity=FOREIGN;try{assert.equal((await request('context')).status,409)}finally{identity=MASTER}await assert.rejects(run('context',{}, {...scope,store:FOREIGN}),/pilot_closed/)});
test('wrong fingerprint and malformed JSON rejected',async()=>{assert.equal((await request('enroll',{confirm:true,publicKey:pub,fingerprint:'b'.repeat(64)})).status,400);assert.equal((await request('context',{}, {raw:'{"x":1,"x":2}'})).status,400)});
test('enroll exact key, then prevent reuse',async()=>{assert.equal((await enroll()).keyRevision,1);assert.equal((await request('enroll',{confirm:true,publicKey:pub,fingerprint})).status,409)});
test('challenge signed and proof generated from exact bytes',async()=>{token=await issue();const p=claims(token);assert.equal(p.org,ORG);assert.equal(p.consentRevision,1);proof=await makeProof(token);assert.ok(proof.includes('signature'))});
test('tampering, wrong key, unknown challenge fail',async()=>{const p=JSON.parse(proof);assert.equal((await confirm(canonical({...p,nonce:b64(new Uint8Array(32))}))).status,409);assert.equal((await confirm(await makeProof(token,await keypair()))).status,409);assert.equal((await confirm(canonical({...p,challengeId:crypto.randomUUID()}))).status,409)});
test('confirm once and return identical signed receipt',async()=>{const r=await confirm();assert.equal(r.status,200,JSON.stringify(r));receipt=r.data.receipt;assert.equal((await confirm()).data.receipt,receipt);const count=await db.query('SELECT count(*)::int AS n FROM anna_commerce_guia_link.bindings');assert.equal(count.rows[0].n,1)});
test('minimal status projection, wrong profile denied',async()=>{const r=await request('status',statusData(token));assert.equal(r.status,200);const projection=r.data.binding;assert.deepEqual(Object.keys(projection).sort(),['bindingId','listingId','publicStoreAlias','revision','status','validUntil','verifiedAt'].sort());assert.deepEqual(projection,JSON.parse(Buffer.from(receipt.split('.')[1],'base64url')));assert.equal((await request('status',{...statusData(token),publicProfileHash:'a'.repeat(64)})).data.binding,null)});
test('withdrawal between proof-context and accept does not reactivate',async()=>{const fresh=await issue(),p=await makeProof(fresh);let intervened=false;const race=makeHandler({createRegistry:()=>async(s,op,d)=>{if(op==='accept'&&!intervened){intervened=true;consentRev=await ownerConsent(OWNER,false)}return run(op,d,s)}});const r=await request('proof',{confirm:true,proof:p},{worker:race});assert.equal(r.status,409);assert.equal((await db.query("SELECT count(*)::int AS n FROM anna_commerce_guia_link.bindings WHERE status='verified'")).rows[0].n,0)});
test('new independent consent and key rotation',async()=>{await setLocal();consentRev=await ownerConsent();assert.equal((await enroll()).keyRevision,2);assert.equal((await confirm(proof)).status,409);token=await issue();proof=await makeProof();assert.equal((await confirm()).status,200)});
test('closing and reopening pilot does not resurrect a challenge',async()=>{const oldToken=token;await db.exec('UPDATE anna_commerce_guia_link.pilots SET enabled=false');await db.exec('UPDATE anna_commerce_guia_link.pilots SET enabled=true');assert.equal((await request('status',statusData(oldToken))).status,409);assert.equal((await confirm(proof)).status,409);token=await issue();proof=await makeProof();assert.equal((await confirm()).status,200)});
test('private Guia read, independent identity and stale command protection',async()=>{
 const scopedQueries=role=>Object.fromEntries(Object.entries(queries((q,a)=>db.query(q,a))).map(([name,fn])=>[name,(...args)=>callAs(role,()=>fn(...args))]));
 const bridge=makeGuideBridge({consentRegistry:()=>scopedQueries('anna_commerce_guia_consent'),readRegistry:()=>scopedQueries('anna_commerce_guia_reader')});
 const guideEnv={...env,GUIDE_LINK_HOMOLOGATION:'true',PILOT_OWNER_ID:OWNER,MASTER_AUTH:{fetch:async r=>Response.json(new URL(r.url).pathname==='/v1/auth/verify'?{authenticated:true,user_id:OWNER}:new URL(r.url).pathname==='/v1/admin/authorize'?{authenticated:true,admin_authorized:false}:{authenticated:true,scope:'flow-context-v1',user_id:OWNER,master:false,institutions:[]})}};
 const guideCall=async(path,data,e=guideEnv)=>{const r=await bridge.fetch(new Request('https://private.test/v1/guide/'+path,{method:'POST',headers:{Origin:'https://guia.annaone.com.br','Authorization':'Bearer aaa.bbb.ccc','Content-Type':'application/json'},body:canonical(data)}),e);return {status:r.status,data:await r.json()}};
 const d={bindingId:claims(token).challengeId,listingId:LISTING,listingRevision:1,publicProfileHash:profile};
 assert.equal((await guideCall('status',d)).data.binding.status,'installation_verified_pilot');
 assert.equal((await guideCall('status',{...d,publicProfileHash:'b'.repeat(64)})).data.binding,null);
 assert.equal((await guideCall('status',d,{...guideEnv,GUIDE_LINK_HOMOLOGATION:'false'})).status,503);
 assert.equal((await guideCall('revision',{})).data.revision,consentRev);
 assert.equal((await guideCall('status',d,{...guideEnv,PILOT_OWNER_ID:FOREIGN})).status,403);
 const unverified={...guideEnv,MASTER_AUTH:{fetch:async r=>new URL(r.url).pathname==='/v1/flow/context'?Response.json({authenticated:false},{status:403}):guideEnv.MASTER_AUTH.fetch(r)}};
 assert.equal((await guideCall('status',d,unverified)).status,403);
 const stale={approved:true,expectedRevision:consentRev,localRevision:consentRev,expiresAt:now()+300,fingerprint,listingId:LISTING,listingRevision:1,publicProfileHash:profile,publicStoreAlias:'Fictício São João'};
 assert.equal((await guideCall('consent',stale)).status,409);
 await assert.rejects(callAs('anna_commerce_guia_reader',()=>db.query('SELECT * FROM anna_commerce_guia_link.bindings')),/permission denied/);
 await assert.rejects(callAs('anna_commerce_guia_consent',()=>db.query('SELECT anna_commerce_guia_link.owner_consent($1,$2,$3,$4,0,$5,1,$6,$7,$8,$9,true)',[ORG,STORE,INSTANCE,OWNER,LISTING,profile,'Fictício',fingerprint,now()+500])),/permission denied/);
});
test('upstream grant replacement invalidates prior binding',async()=>{await db.query("SELECT anna_commerce_provisioning.record_grant($1,$2,$3,$4,1,$5,$6,$7,'lab-key',$8)",[ORG,STORE,INSTANCE,MASTER,crypto.randomUUID(),now(),now()+800,'b'.repeat(64)]);assert.equal((await request('status',statusData(token))).status,409);assert.equal((await confirm()).status,409)});
test('closed pilot denies all access and preserves audit',async()=>{await db.exec('UPDATE anna_commerce_guia_link.pilots SET enabled=false');assert.equal((await request('context')).status,409);assert.ok((await db.query('SELECT count(*)::int AS n FROM anna_commerce_guia_link.events')).rows[0].n>=9);await assert.rejects(callAs('anna_commerce_guia_master',()=>db.exec('DELETE FROM anna_commerce_guia_link.events')),/permission denied/)});
