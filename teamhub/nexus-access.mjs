import {createHash} from 'node:crypto';
import {decodeJwt} from 'jose';
import {masterStatusError} from './portal-auth.mjs';
export const PORTAL_ORIGINS=new Set(['https://annaone.com.br','https://www.annaone.com.br']);
export const NEXUS_ORIGIN='https://nexus.annaone.com.br';
const COOKIE='nexus_portal_assertion';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function denied(message='Acesso não autorizado pelo Portal AnnA One.',status=403,authStage='portal_scope'){return Object.assign(Error(message),{status,authStage})}
export function cookieAssertion(cookie=''){
 const entries=cookie.split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));
 return entries.length===1?entries[0].slice(COOKIE.length+1):null
}
export function portalCookie(token){
 const exp=decodeJwt(token).exp,seconds=exp-Math.floor(Date.now()/1000);
 if(token.length>3500||!Number.isInteger(exp)||seconds<=0||seconds>900)throw denied('Credencial do Portal inválida.',401,'cookie_window');
 return COOKIE+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+seconds
}
export const clearCookie=()=>COOKIE+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0';
const permissions={institution_admin:'admin',manager:'manager',teacher:'member',technician:'member'};
const rank={guest:0,member:1,manager:2,admin:3};
export function institutionScope(context,id){if(!UUID.test(String(id||'')))return null;return context?.institutions?.find(i=>i.institution_id===String(id))||null}
export function effectiveRole(context,institution,localRole,active=true){
 const scope=institutionScope(context,institution);if(!scope)return null;
 if(context.master===true)return 'admin';
 if(active===false)return null;
 const cap=permissions[scope.role];if(!cap)return null;
 if(localRole===null||localRole===undefined)return cap;
 if(!(localRole in rank))return null;
 return rank[localRole]<=rank[cap]?localRole:cap
}
export function validateContext(data,subject){
 if(data?.scope!=='nexus-context-v1'||data.authenticated!==true||data.user_id!==subject||typeof data.master!=='boolean'||!Array.isArray(data.institutions)||
 data.institutions.some(x=>!UUID.test(String(x.institution_id||''))||typeof x.name!=='string'||!['master','institution_admin','manager','teacher','technician'].includes(x.role)))throw denied('Resposta de autorização central inválida.',502,'central_schema');
 return data
}
export function centralResolver({fetcher=fetch,clock=()=>Date.now(),duration=60000}={}){
 const cache=new Map();
 return async(token,subject)=>{
  const key=createHash('sha256').update(token).digest('hex'),now=clock(),hit=cache.get(key);
  if(hit&&hit.until>now)return validateContext(hit.value,subject);
  cache.delete(key);let response;
  try{response=await fetcher('https://anna-one-auditoria.elisonborg.workers.dev/v1/nexus/context',{headers:{Authorization:'Bearer '+token,Accept:'application/json',Origin:'https://annaone.com.br'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)})}
  catch{throw denied('Autorização central temporariamente indisponível.',503,'central_network')}
  if(!response.ok){const e=masterStatusError(response.status);throw denied(response.status===403?'Conta sem acesso: confira a verificação do e-mail e a autorização no Portal.':e.message,e.status,'central_http_'+response.status)}
  const data=validateContext(await response.json().catch(()=>null),subject);
  const until=Math.min(now+duration,decodeJwt(token).exp*1000);
  if(until>now){if(cache.size>=500)cache.delete(cache.keys().next().value);cache.set(key,{until,value:data})}
  return data
 }
}
