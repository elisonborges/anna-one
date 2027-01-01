// Separate private service, never mounted in Master Worker or a public router.
const PORTAL='https://annaone.com.br',AUTH='https://anna-one-auditoria.elisonborg.workers.dev';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;const HEX=/^[0-9a-f]{64}$/;
const exact=(d,k)=>d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).sort().join(',')===k.split(',').sort().join(',');
const canon=x=>JSON.stringify(Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0)));
const fail=(status)=>{throw Object.assign(Error('Operação não autorizada ou não confirmada.'),{status})};
const ensure=(x,s=400)=>{if(!x)fail(s)};
async function owner(req,env){
 const token=req.headers.get('Authorization');ensure(typeof token==='string'&&token.length<=8192&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token),401);
 ensure(env.MASTER_AUTH?.fetch,503);
 const get=async p=>{const r=await env.MASTER_AUTH.fetch(new Request(AUTH+p,{headers:{Authorization:token,Origin:PORTAL},redirect:'manual',signal:AbortSignal.timeout(8000)}));ensure(r.ok,r.status===401?401:r.status===403?403:503);return r.json()};
 const u=await get('/v1/auth/verify');ensure(u.authenticated===true&&UUID.test(u.user_id),401);
 const m=await get('/v1/admin/authorize');ensure(m.authenticated===true&&m.admin_authorized===false,403);
 // Only a verified, explicitly scoped test owner. Do not grant an institutional role.
 ensure(UUID.test(env.PILOT_OWNER_ID)&&u.user_id===env.PILOT_OWNER_ID,403);
 const verified=await get('/v1/flow/context');
 ensure(verified.authenticated===true&&verified.scope==='flow-context-v1'&&verified.user_id===u.user_id&&verified.master===false,403);
 return u.user_id;
}
async function bounded(req){
 ensure(req.headers.get('Content-Type')?.split(';')[0]==='application/json',415);const reader=req.body?.getReader();ensure(reader);
 let n=0,buf='',decoder=new TextDecoder('utf-8',{fatal:true});try{for(;;){const {value,done}=await reader.read();if(done)break;n+=value.length;if(n>8192){await reader.cancel();fail(413)}buf+=decoder.decode(value,{stream:true})}buf+=decoder.decode()}finally{reader.releaseLock()}
 let d;try{d=JSON.parse(buf)}catch{fail(400)}ensure(d&&typeof d==='object'&&!Array.isArray(d)&&canon(d)===buf);return d;
}
export function queries(query){
 const call=async(name,args,casts)=>{const q=await query('SELECT anna_commerce_guia_link.'+name+'('+casts.map((c,i)=>'$'+(i+1)+'::'+c).join(',')+') AS result',args);return (Array.isArray(q)?q:q.rows)?.[0]?.result??null};
 return {
 revision:(sc)=>call('guide_consent_revision',[...sc],['uuid','uuid','uuid','uuid']),
 consent:(sc,d)=>call('guide_owner_consent',[...sc,d.localRevision,d.expectedRevision,d.listingId,d.listingRevision,d.publicProfileHash,d.publicStoreAlias,d.fingerprint,d.expiresAt,d.approved],['uuid','uuid','uuid','uuid','integer','integer','uuid','integer','text','text','text','bigint','boolean']),
 status:(sc,d)=>call('guide_status',[...sc,d.listingId,d.listingRevision,d.publicProfileHash,d.bindingId],['uuid','uuid','uuid','uuid','uuid','integer','text','uuid'])
 };
}
const reply=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export function makeGuideBridge({consentRegistry,readRegistry}={}){return {async fetch(req,env){try{
 const p=new URL(req.url).pathname;
 ensure(env.GUIDE_LINK_HOMOLOGATION==='true',503);ensure(req.method==='POST'&&req.headers.get('Origin')==='https://guia.annaone.com.br',403);
 ensure([env.PILOT_ORGANIZATION_ID,env.PILOT_STORE_ID,env.PILOT_INSTANCE_ID].every(v=>UUID.test(v)),503);
 const actor=await owner(req,env);
 const sc=[env.PILOT_ORGANIZATION_ID,env.PILOT_STORE_ID,env.PILOT_INSTANCE_ID,actor],d=await bounded(req);
 if(p==='/v1/guide/revision'){ensure(exact(d,''));return reply({revision:await (await consentRegistry(env)).revision(sc)})}
 if(p==='/v1/guide/consent'){
  ensure(exact(d,'approved,expectedRevision,expiresAt,fingerprint,listingId,listingRevision,localRevision,publicProfileHash,publicStoreAlias')&&typeof d.approved==='boolean'&&Number.isSafeInteger(d.localRevision)&&d.localRevision>0&&Number.isSafeInteger(d.expectedRevision)&&d.expectedRevision>=0&&Number.isSafeInteger(d.expiresAt)&&UUID.test(d.listingId)&&Number.isSafeInteger(d.listingRevision)&&d.listingRevision>0&&HEX.test(d.fingerprint)&&HEX.test(d.publicProfileHash)&&typeof d.publicStoreAlias==='string'&&d.publicStoreAlias.length>=1&&d.publicStoreAlias.length<=120);
  return reply({revision:await (await consentRegistry(env)).consent(sc,d)});
 }
 if(p==='/v1/guide/status'){
  ensure(exact(d,'bindingId,listingId,listingRevision,publicProfileHash')&&UUID.test(d.bindingId)&&UUID.test(d.listingId)&&Number.isSafeInteger(d.listingRevision)&&d.listingRevision>0&&HEX.test(d.publicProfileHash));
  const binding=await (await readRegistry(env)).status(sc,d);return reply({binding});
 }
 fail(404);
 }catch(e){return reply({error:'Vínculo não confirmado.'},e.status||(e.code==='P0001'?409:503))}}}}
