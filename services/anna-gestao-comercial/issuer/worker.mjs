import {registryFromEnv} from './registry.mjs';
// Isolated pilot issuer. No deployment or production signing key in repository.
const ORIGIN='https://annaone.com.br', CENTRAL='https://anna-one-auditoria.elisonborg.workers.dev';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INSTALL=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_DAYS=30, enc=new TextEncoder();
function abort(status,message){throw Object.assign(new Error(message),{status})}
function encode(raw){return btoa(String.fromCharCode(...new Uint8Array(raw))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')}
function decode(s){if(typeof s!=='string'||!/^[A-Za-z0-9_-]+$/.test(s)||s.length>2048)abort(503,'Emissor não configurado.');return Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/').padEnd(Math.ceil(s.length/4)*4,'=')),x=>x.charCodeAt(0))}
function json64(x){return encode(enc.encode(JSON.stringify(x)))}
function scopeConfigured(env){return UUID.test(env.PILOT_ORGANIZATION_ID)&&UUID.test(env.PILOT_STORE_ID)}
function registryEnabled(env){return env.REGISTRY_ENABLED==='true'&&typeof env.REGISTRY_DATABASE_URL==='string'&&env.REGISTRY_DATABASE_URL.length>0}
function keyAvailable(env){return /^[-_A-Za-z0-9]{1,32}$/.test(env.SIGNING_KEY_ID||'')&&typeof env.ISSUER_PRIVATE_KEY==='string'&&env.ISSUER_PRIVATE_KEY.length>0&&/^[A-Za-z0-9_-]{43}$/.test(env.ISSUER_PUBLIC_KEY||'')}
function enabled(env){return registryEnabled(env)&&env.ENABLE_ISSUER==='true'&&scopeConfigured(env)&&keyAvailable(env)}
async function keyPair(env){
 if(!keyAvailable(env))abort(503,'Chave do emissor ainda não configurada.');
 try{
  const secret=await crypto.subtle.importKey('pkcs8',decode(env.ISSUER_PRIVATE_KEY),{name:'Ed25519'},false,['sign']);
  const raw=decode(env.ISSUER_PUBLIC_KEY);if(raw.length!==32||encode(raw)!==env.ISSUER_PUBLIC_KEY)throw Error();
  const pub=await crypto.subtle.importKey('raw',raw,{name:'Ed25519'},false,['verify']);
  const check=enc.encode('anna-commerce-key-check:'+env.SIGNING_KEY_ID),signature=await crypto.subtle.sign('Ed25519',secret,check);
  if(!await crypto.subtle.verify('Ed25519',pub,signature,check))throw Error();
  return {secret,pub};
 }catch{abort(503,'Chaves do emissor não correspondem. Nenhuma concessão emitida.')}
}
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':ORIGIN,'Vary':'Origin','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
export async function authorizeMaster(req,env){
 const token=req.headers.get('Authorization');
 if(typeof token!=='string'||token.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))abort(401,'Entre pelo Portal AnnA One.');
 if(!env.MASTER_AUTH?.fetch)abort(503,'Autorização não configurada.');
 const get=async path=>{let r;try{r=await env.MASTER_AUTH.fetch(new Request(CENTRAL+path,{headers:{Authorization:token,Origin:ORIGIN},redirect:'manual',signal:AbortSignal.timeout(8000)}))}catch{abort(503,'Portal indisponível.')}if(!r.ok)abort(r.status===401?401:r.status===403?403:503,'Autorização não confirmada.');try{return await r.json()}catch{abort(503,'Resposta do Portal inválida.')}};
 const verified=await get('/v1/auth/verify');if(verified?.authenticated!==true||!UUID.test(verified.user_id))abort(401,'Identidade não confirmada.');
 const master=await get('/v1/admin/authorize');if(master?.authenticated!==true||master.admin_authorized!==true)abort(403,'Piloto reservado ao Master.');
 const institutions=await get('/v1/admin/institutions');const matched=institutions?.items?.filter(x=>x.id===env.PILOT_ORGANIZATION_ID&&x.status==='active'&&!x.parent_institution_id)??[];
 if(matched.length!==1)abort(403,'Organização piloto indisponível.');
 return {subject:verified.user_id,organization:env.PILOT_ORGANIZATION_ID};
}
async function body(req){if(req.headers.get('Content-Type')?.split(';')[0]!=='application/json')abort(415,'Envie JSON.');let reader=req.body?.getReader();if(!reader)abort(400,'Dados obrigatórios.');let size=0,parts=[];try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();abort(413,'Dados excedem limite.')}parts.push(value)}}finally{reader.releaseLock()}let all=new Uint8Array(size),offset=0;for(const x of parts){all.set(x,offset);offset+=x.length}try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(all))}catch{abort(400,'JSON inválido.')}}
export function makeIssuer({authorize=authorizeMaster,clock=()=>Math.floor(Date.now()/1000),createRegistry=registryFromEnv}={}){return {async fetch(req,env){
 try{
  const url=new URL(req.url);
  if(url.pathname==='/health'&&req.method==='GET')return response({service:'anna-commerce-provisioning',version:'0.2.22',mode:'pilot',enabled:enabled(env),registryEnabled:registryEnabled(env),keyAvailable:keyAvailable(env)});
  if(!['/v1/provisioning/grants','/v1/provisioning/context','/v1/provisioning/installations','/v1/provisioning/installations/register','/v1/provisioning/installations/status','/v1/provisioning/issuer-key'].includes(url.pathname))abort(404,'Rota inexistente.');
  if(req.headers.get('Origin')!==ORIGIN)abort(403,'Origem não autorizada.');
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'}});
  if(!scopeConfigured(env))abort(503,'Piloto não configurado.');
  const read=['/v1/provisioning/context','/v1/provisioning/installations','/v1/provisioning/issuer-key'].includes(url.pathname);if(req.method!==(read?'GET':'POST'))abort(405,'Método não permitido.');
  // Context is restricted by Portal/Master too. Never disclose issuer credentials.
  const actor=await authorize(req,env);if(!UUID.test(actor?.subject)||actor.organization!==env.PILOT_ORGANIZATION_ID)abort(403,'Escopo não confirmado.');
  if(url.pathname.endsWith('/context')){
    if(registryEnabled(env)){try{await createRegistry(env).get({organization:env.PILOT_ORGANIZATION_ID,store:env.PILOT_STORE_ID,subject:actor.subject},'ffffffff-ffff-4fff-8fff-ffffffffffff')}catch{abort(503,'Cadastro central indisponível. Nenhuma alteração foi feita.')}}
    return response({organization:env.PILOT_ORGANIZATION_ID,store:env.PILOT_STORE_ID,mode:'exclusive-pilot',role:'master',enabled:enabled(env),registryEnabled:registryEnabled(env),keyAvailable:keyAvailable(env),maxDays:MAX_DAYS});
  }
  if(url.pathname.endsWith('/issuer-key')){await keyPair(env);return response({kid:env.SIGNING_KEY_ID,publicKey:env.ISSUER_PUBLIC_KEY});}
  const scope={organization:env.PILOT_ORGANIZATION_ID,store:env.PILOT_STORE_ID,subject:actor.subject};
  if(url.pathname.endsWith('/grants')&&!enabled(env))abort(503,'Emissor piloto não habilitado.');
  if(!registryEnabled(env))abort(503,'Cadastro central ainda não habilitado.');
  const registry=createRegistry(env);
  const db=async fn=>{try{return await fn()}catch(e){if(e?.code==='P0001'||e?.status===409)abort(409,'Instalação não autorizada ou estado alterado. Consulte novamente.');abort(503,'Registro central indisponível. Nenhuma autorização foi entregue.')}};
  const publicRow=r=>r?{instance:r.instance,status:r.status,revision:r.revision,changedAt:r.changed_at}:null;
  if(url.pathname.endsWith('/installations')){
    const instance=url.searchParams.get('instance');if(!INSTALL.test(instance||''))abort(400,'Identificação inválida.');
    return response({installation:publicRow(await db(()=>registry.get(scope,instance)))});
  }
  const d=await body(req);
  if(url.pathname.endsWith('/register')){
    if(!d||Array.isArray(d)||Object.keys(d).sort().join(',')!=='confirm,instance'||d.confirm!==true||!INSTALL.test(d.instance||''))abort(400,'Confirme a identificação da instalação piloto.');
    return response({installation:publicRow(await db(()=>registry.register(scope,d.instance)))});
  }
  if(url.pathname.endsWith('/status')){
    if(!d||Array.isArray(d)||Object.keys(d).sort().join(',')!=='instance,reason,revision,status'||!INSTALL.test(d.instance||'')||!Number.isSafeInteger(d.revision)||d.revision<1||!['active','revoked'].includes(d.status)||typeof d.reason!=='string'||d.reason.trim().length<3||d.reason.trim().length>240)abort(400,'Informe situação, revisão e motivo.');
    return response({installation:publicRow(await db(()=>registry.status(scope,d.instance,d.revision,d.status,d.reason.trim())))});
  }
  if(!d||Array.isArray(d)||Object.keys(d).sort().join(',')!=='days,instance,organization,store'||d.organization!==env.PILOT_ORGANIZATION_ID||d.store!==env.PILOT_STORE_ID||!INSTALL.test(d.instance)||!Number.isInteger(d.days)||d.days<1||d.days>MAX_DAYS)abort(400,'Instalação, escopo ou duração inválidos.');
  const registered=await db(()=>registry.get(scope,d.instance));if(!registered||registered.status!=='active'||!Number.isSafeInteger(registered.revision)||registered.revision<1)abort(403,'Instalação precisa estar cadastrada e ativa no Portal.');
  const iat=clock();if(!Number.isSafeInteger(iat))abort(503,'Relógio indisponível.');
  const {secret:key,pub}=await keyPair(env);
  const h={alg:'EdDSA',typ:'ANNA-COMMERCE-GRANT',kid:env.SIGNING_KEY_ID};
  const p={iss:'anna-one-commerce',aud:'anna-commerce-pdv',sub:actor.subject,org:d.organization,store:d.store,instance:d.instance,iat,nbf:iat,exp:iat+d.days*86400,jti:crypto.randomUUID(),mode:'exclusive-pilot',role:'master'};
  const msg=json64(h)+'.'+json64(p),sig=await crypto.subtle.sign('Ed25519',key,enc.encode(msg));if(!await crypto.subtle.verify('Ed25519',pub,sig,enc.encode(msg)))abort(503,'Assinatura não validada.');
  const grant=msg+'.'+encode(sig),digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(grant))),x=>x.toString(16).padStart(2,'0')).join('');
  const record=await db(()=>registry.grant(scope,p,registered.revision,h.kid,digest));if(record?.jti!==p.jti)abort(503,'Registro da autorização não confirmado.');
  return response({grant,expiresAt:new Date(p.exp*1000).toISOString(),mode:p.mode});
 }catch(e){return response({error:e.status?e.message:'Não foi possível emitir a concessão.'},e.status||503)}
}}}
export default makeIssuer();
