import {createHash} from 'node:crypto';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE_MAP={master:'admin',institution_admin:'admin',manager:'manager',teacher:'member',technician:'member'};
const ROLE_RANK={guest:0,member:1,manager:2,admin:3};
export const hashEmail=email=>createHash('sha256').update(String(email||'').trim().toLowerCase()).digest('hex');
export const directoryConfigured=(key=process.env.NEXUS_DIRECTORY_SERVICE_KEY)=>/^ns_[a-f0-9]{64}$/.test(key||'');
export const centralRole=role=>Object.hasOwn(ROLE_MAP,role)?ROLE_MAP[role]:null;
export function withinCentralRole(local,central){
 const cap=centralRole(central);
 if(!cap||!Object.hasOwn(ROLE_RANK,local))return false;
 return ROLE_RANK[local]<=ROLE_RANK[cap]
}
export function cappedDirectoryRole(local,central){
 const cap=centralRole(central);
 if(!cap||!Object.hasOwn(ROLE_RANK,local))return null;
 return withinCentralRole(local,central)?local:cap
}
const failure=(message,status=503)=>Object.assign(Error(message),{status});
export function validSubject(id){return typeof id==='string'&&UUID.test(id)}
export function createDirectoryClient({key=()=>process.env.NEXUS_DIRECTORY_SERVICE_KEY,fetcher=fetch}={}){
 async function query(mode,institutionId,extra={}){
  const k=key();if(!directoryConfigured(k))throw failure('Diretório do Portal temporariamente indisponível.');
  if(!validSubject(institutionId))throw failure('Instituição central não vinculada.',403);
  let res;try{
   res=await fetcher('https://anna-one-auditoria.elisonborg.workers.dev/v1/nexus/directory',{
    method:'POST',headers:{Authorization:'NexusService '+k,'Content-Type':'application/json'},body:JSON.stringify({mode,institutionId,...extra}),
    cache:'no-store',signal:AbortSignal.timeout(8000)
   });
  }catch{throw failure('Diretório do Portal temporariamente indisponível.')}
  if(!res.ok)throw failure('Diretório do Portal não confirmou a autorização.');
  const result=await res.json().catch(()=>null);
  if(result?.scope!=='nexus-directory-v1'||result.institution_id!==institutionId||!Array.isArray(result.members)||result.members.length>200||
   typeof result.hasMore!=='boolean'||result.members.some(x=>!validSubject(x.user_id)||!centralRole(x.role)||!(/^[a-f0-9]{64}$/.test(x.email_hash||'')))||
   new Set(result.members.map(x=>x.user_id)).size!==result.members.length)throw failure('Resposta do diretório inválida.');
  if(mode!=='roster'&&result.hasMore)throw failure('Resposta do diretório incompleta.');
  return result
 }
 return {
  configured:()=>directoryConfigured(key()),
  async check(institutionId,subjects){
   const ids=[...new Set(subjects)].filter(validSubject).map(x=>x.toLowerCase());
   const map=new Map();
   for(let i=0;i<ids.length;i+=100){
    const batch=ids.slice(i,i+100),result=await query('check',institutionId,{subjects:batch});
    for(const r of result.members){if(!batch.includes(r.user_id))throw failure('Resposta fora do escopo.');map.set(r.user_id,r)}
   }
   return map
  },
  async lookup(institutionId,email){
   const result=await query('lookup',institutionId,{email:String(email||'').trim().toLowerCase()});
   if(result.members.length!==1)return null;
   const member=result.members[0];if(member.email_hash!==hashEmail(email))throw failure('Identidade de e-mail divergente.');
   return member
  },
  async roster(institutionId){
   const members=[],seen=new Set();let after=null;
   for(let page=0;page<10;page++){
    const result=await query('roster',institutionId,{after});
    for(const r of result.members){
     if(seen.has(r.user_id)||typeof r.email!=='string'||hashEmail(r.email)!==r.email_hash||typeof r.display_name!=='string')throw failure('Diretório incompleto ou inconsistente.');
     seen.add(r.user_id);members.push(r)
    }
    if(!result.hasMore)return members;
    if(!validSubject(result.nextCursor)||after&&result.nextCursor<=after)throw failure('Cursor do diretório inválido.');
    after=result.nextCursor
   }
   throw failure('Diretório excedeu o limite de sincronização. Nenhum vínculo alterado.')
  },
  async probe(){return query('check','00000000-0000-4000-8000-000000000000',{subjects:[]})}
 }
}
