// Candidate private Worker. No public routes or default-enabled configuration.
const ORIGIN='https://annaone.com.br', CENTRAL='https://anna-one-auditoria.elisonborg.workers.dev';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEX=/^[0-9a-f]{64}$/, B64=/^[A-Za-z0-9_-]+$/;
const CHALLENGE='anna.commerce.guia-link.challenge.v1', PROOF='anna.commerce.guia-link.proof.v1', RECEIPT='anna.commerce.guia-link.central-receipt.v1';
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
function fail(status,message){throw Object.assign(Error(message),{status})}
const ensure=(ok,status=400,msg='Dados inválidos.')=>{if(!ok)fail(status,msg)};
const canonical=x=>JSON.stringify(Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0)));
const exact=(x,fields)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===fields.split(',').sort().join(',');
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function unb64(s,n){ensure(typeof s==='string'&&s.length<=8192&&B64.test(s));let r;try{r=Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0))}catch{fail(400,'Codificação inválida.')}ensure(b64(r)===s&&(n==null||r.length===n));return r}
const hash=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',typeof x==='string'?enc.encode(x):x)),v=>v.toString(16).padStart(2,'0')).join('');
function jsonStrict(str){let x;try{x=JSON.parse(str)}catch{fail(400,'JSON inválido.')}ensure(x&&typeof x==='object'&&!Array.isArray(x)&&canonical(x)===str,400,'JSON deve ser canônico, sem campos repetidos.');return x}
async function body(req){ensure(req.headers.get('Content-Type')?.split(';')[0]==='application/json',415);const reader=req.body?.getReader();ensure(reader,400);let chunks=[],len=0;try{for(;;){const {value,done}=await reader.read();if(done)break;len+=value.length;if(len>20000){await reader.cancel();fail(413,'Arquivo excede limite.')}chunks.push(value)}}finally{reader.releaseLock()}const all=new Uint8Array(len);let off=0;for(const c of chunks){all.set(c,off);off+=c.length}let str;try{str=dec.decode(all)}catch{fail(400,'UTF-8 inválido.')}return jsonStrict(str)}
async function portalMaster(req,env){
 const token=req.headers.get('Authorization');
 ensure(typeof token==='string'&&token.length<=8192&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token),401,'Entre pelo Portal AnnA One.');
 ensure(env.MASTER_AUTH?.fetch,503,'Portal indisponível.');
 const get=async path=>{let r;try{r=await env.MASTER_AUTH.fetch(new Request(CENTRAL+path,{headers:{Authorization:token,Origin:ORIGIN},redirect:'manual',signal:AbortSignal.timeout(8000)}))}catch{fail(503,'Portal indisponível.')}ensure(r.ok,r.status===401?401:r.status===403?403:503,'Autorização não confirmada.');try{return await r.json()}catch{fail(503,'Resposta do Portal inválida.')}};
 const user=await get('/v1/auth/verify');ensure(user?.authenticated===true&&UUID.test(user.user_id),401);
 const admin=await get('/v1/admin/authorize');ensure(admin?.authenticated===true&&admin.admin_authorized===true,403,'Reservado ao Master.');
 const orgs=await get('/v1/admin/institutions');ensure(Array.isArray(orgs?.items)&&orgs.items.filter(x=>x.id===env.PILOT_ORGANIZATION_ID&&x.status==='active'&&!x.parent_institution_id).length===1,403,'Organização não autorizada.');
 return user.user_id;
}
async function keys(env){
 const load=async(prefix)=>{try{const privateKey=await crypto.subtle.importKey('pkcs8',unb64(env[prefix+'_PRIVATE']),{name:'Ed25519'},false,['sign']);const raw=unb64(env[prefix+'_PUBLIC'],32);const publicKey=await crypto.subtle.importKey('raw',raw,{name:'Ed25519'},false,['verify']);const t=enc.encode('anna-commerce-guia-key-check:'+prefix);ensure(await crypto.subtle.verify('Ed25519',publicKey,await crypto.subtle.sign('Ed25519',privateKey,t),t));return {privateKey,publicKey,raw:b64(raw)}}catch{fail(503,'Chaves do laboratório não configuradas.')}};
 const authority=await load('LINK_AUTHORITY'),receipt=await load('LINK_RECEIPT');
 ensure(authority.raw!==receipt.raw,503,'Chaves de funções diferentes devem ser distintas.');
 return {authority,receipt};
}
async function sign(key,typ,p){const h=b64(enc.encode(canonical({alg:'EdDSA',typ}))),v=b64(enc.encode(canonical(p))),input=h+'.'+v;return input+'.'+b64(await crypto.subtle.sign('Ed25519',key,enc.encode(input)))}
async function verifyRegistered(token,claims,publicKey){ensure(typeof token==='string'&&token.length<=8192,400);const parts=token.split('.');ensure(parts.length===3);const [h,p,s]=parts;ensure(dec.decode(unb64(h))===canonical({alg:'EdDSA',typ:CHALLENGE}));ensure(await crypto.subtle.verify('Ed25519',publicKey,unb64(s,64),enc.encode(h+'.'+p)),409,'Desafio inválido.');const data=jsonStrict(dec.decode(unb64(p)));ensure(canonical(data)===canonical(claims),409,'Desafio divergente.');return data}
export function registryFromQuery(query){return async(scope,op,data)=>{const r=await query('SELECT anna_commerce_guia_link.master_action($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::jsonb) AS result',[scope.org,scope.store,scope.instance,scope.actor,op,JSON.stringify(data??{})]);return (Array.isArray(r)?r:r.rows)?.[0]?.result??null}}
const H={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const answer=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:H});
export function makeHandler({createRegistry}={}){return {async fetch(req,env){try{
 const path=new URL(req.url).pathname;
 if(req.method==='GET'&&path==='/health')return answer({service:'anna-commerce-guia-link-candidate',mode:'isolated-homologation',enabled:env.LINK_HOMOLOGATION_ENABLED==='true'});
 ensure(env.LINK_HOMOLOGATION_ENABLED==='true',503,'Homologação desativada.');
 ensure(req.headers.get('Origin')===ORIGIN,403);
 ensure(req.method==='POST',405);
 ensure(UUID.test(env.PILOT_ORGANIZATION_ID)&&UUID.test(env.PILOT_STORE_ID)&&UUID.test(env.PILOT_INSTANCE_ID),503,'Escopo não configurado.');
 const actor=await portalMaster(req,env),scope={org:env.PILOT_ORGANIZATION_ID,store:env.PILOT_STORE_ID,instance:env.PILOT_INSTANCE_ID,actor};
 const d=await body(req);ensure(typeof createRegistry==='function',503);
 const registry=await createRegistry(env);const db=async(op,data)=>{try{return await registry(scope,op,data)}catch(e){if(e?.code==='P0001'||e?.code==='23505'||e?.code==='23514')fail(409,'Estado ou autorização mudou. Consulte novamente.');fail(503,'Registro indisponível. Nenhum vínculo foi confirmado.')}};
 if(path==='/v1/link/context'){ensure(exact(d,''));const x=await db('context');return answer({mode:'homologation',registered:x.kid===x.fingerprint,keyRevision:x.keyRevision,listingRevision:x.listingRevision,consentRevision:x.consentRevision,validUntil:x.validUntil})}
 if(path==='/v1/link/enroll'){ensure(exact(d,'confirm,fingerprint,publicKey')&&d.confirm===true&&HEX.test(d.fingerprint));const raw=unb64(d.publicKey,32);ensure(await hash(raw)===d.fingerprint);await crypto.subtle.importKey('raw',raw,{name:'Ed25519'},false,['verify']);const out=await db('enroll',{fingerprint:d.fingerprint,publicKey:d.publicKey});return answer(out)}
 if(path==='/v1/link/revoke'){ensure(exact(d,'confirm')&&d.confirm===true);return answer(await db('revoke'))}
 if(path==='/v1/link/status'){ensure(exact(d,'challengeId,listingId,listingRevision,publicProfileHash')&&UUID.test(d.challengeId)&&UUID.test(d.listingId)&&Number.isSafeInteger(d.listingRevision)&&d.listingRevision>0&&HEX.test(d.publicProfileHash));return answer({binding:await db('status',d)})}
 if(path==='/v1/link/challenge'){
  ensure(exact(d,'confirm')&&d.confirm===true);const x=await db('context');ensure(x.kid&&x.kid===x.fingerprint,409,'Chave não inscrita.');
  const {authority}=await keys(env);const {fingerprint,publicKey,publicStoreAlias,validUntil,now,...claims}=x;
  Object.assign(claims,{aud:'anna-commerce-local-link',purpose:'guia-store-link',challengeId:crypto.randomUUID(),nonce:b64(crypto.getRandomValues(new Uint8Array(32))),iat:now,exp:Math.min(now+1800,validUntil)});
  const token=await sign(authority.privateKey,CHALLENGE,claims);await db('challenge',{claims,token});return answer({challenge:token});
 }
 if(path==='/v1/link/proof'){
  ensure(exact(d,'confirm,proof')&&d.confirm===true&&typeof d.proof==='string'&&enc.encode(d.proof).length<=8192);
  const q=jsonStrict(d.proof);ensure(exact(q,'challengeDigest,challengeId,kid,nonce,signature,type')&&q.type===PROOF&&UUID.test(q.challengeId)&&HEX.test(q.challengeDigest)&&HEX.test(q.kid));unb64(q.nonce,32);const sig=unb64(q.signature,64);
  const ctx=await db('proof-context',{challengeId:q.challengeId});const {authority,receipt}=await keys(env);
  const c=await verifyRegistered(ctx.token,ctx.claims,authority.publicKey);
  ensure(q.challengeDigest===await hash(ctx.token)&&q.challengeId===c.challengeId&&q.nonce===c.nonce&&q.kid===c.kid,409,'Prova divergente.');
  const raw=unb64(ctx.publicKey,32);ensure(await hash(raw)===q.kid,409,'Chave divergente.');
  const pub=await crypto.subtle.importKey('raw',raw,{name:'Ed25519'},false,['verify']);
  ensure(await crypto.subtle.verify('Ed25519',pub,sig,enc.encode(PROOF+'\0'+ctx.token)),409,'Assinatura inválida.');
  const expires=Math.min(ctx.validUntil,c.exp);
  const projection={bindingId:c.challengeId,listingId:c.listingId,publicStoreAlias:ctx.publicStoreAlias,status:'installation_verified_pilot',verifiedAt:ctx.now,validUntil:expires,revision:c.listingRevision};
  const signed=await sign(receipt.privateKey,RECEIPT,projection);
  const out=await db('accept',{challengeId:c.challengeId,token:ctx.token,proofDigest:await hash(d.proof),receipt:signed,verifiedAt:ctx.now,validUntil:expires});
  ensure(typeof out?.receipt==='string',503,'Confirmação indisponível.');return answer({receipt:out.receipt});
 }
 fail(404,'Rota inexistente.');
 }catch(e){return answer({error:e.status?e.message:'Operação não confirmada.'},e.status||503)}}}}
export {canonical, hash, sign, b64};
