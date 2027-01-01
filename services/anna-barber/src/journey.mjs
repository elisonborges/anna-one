import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {directScope} from './direct-access.mjs';
import {CatalogError} from './catalog.mjs';
const deny=(msg,status=400)=>{throw new CatalogError(status,msg)};
const id=x=>{if(!isUuid(x))deny('Identificador inválido');return x.toLowerCase()};
const rev=x=>{if(!Number.isInteger(x)||x<0||x>2147483646)deny('Revisão inválida');return x};
const keys=(p,a)=>{if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!a.includes(k)))deny('Campos inválidos')};
const email=x=>{if(typeof x!=='string'||!/^\S+@\S+\.\S+$/.test(x.trim())||x.length>254)deny('Informe o e-mail cadastrado no Portal');return x.trim().toLowerCase()};
const reason=x=>{if(typeof x!=='string'||x.trim().length>250)deny('Confira a justificativa');return x.trim()};
const conflict=e=>{if(['23503','23505','23514','42501','40001'].includes(e?.code))deny('Operação não confirmada. Atualize a jornada e confira o acesso.',409);throw e;};
const central='https://anna-one-auditoria.elisonborg.workers.dev';
async function centralGet(req,env,path){let r;try{r=await env.MASTER_AUTH.fetch(new Request(central+path,{headers:{Authorization:req.headers.get('Authorization'),Origin:'https://annaone.com.br'},redirect:'manual',signal:AbortSignal.timeout(8000)}));}catch{deny('Portal indisponível',503)}if(!r.ok)deny('Vínculo ou acesso não confirmado pelo Portal',r.status===401?401:r.status===404?404:r.status===403?403:503);try{return await r.json()}catch{deny('Resposta do Portal inválida',503)}}
export async function professionalScope(req,env,sql){
 if(req.headers.get('Authorization')?.startsWith('Bearer beauty_'))return directScope(req,env,sql);
 const token=req.headers.get('Authorization');if(!token||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i.test(token)||token.length>8192)deny('Entre pelo Portal AnnA One.',401);
 const org=env.PILOT_ORGANIZATION_ID;if(env.PILOT_PROFESSIONAL_ENABLED!=='true'||!isUuid(org)||!env.MASTER_AUTH?.fetch)deny('Acesso do profissional ainda não liberado pelo Master.',403);
 const auth=await centralGet(req,env,'/v1/auth/verify');if(auth.authenticated!==true||!isUuid(auth.user_id))deny('Sessão inválida',401);
 const me=await centralGet(req,env,'/v1/institution/me');if(me.authorized!==true||!Array.isArray(me.institutions)||me.institutions.length!==1||me.institutions[0].id!==org||me.institutions[0].role==='institution_admin'||!me.modules?.some(m=>m.code==='anna-barber'))deny('Módulo não liberado para esta conta',403);
 const [,r]=await sql.transaction([sql`SELECT set_config('anna_barber.organization_id',${org},true)`,sql`SELECT l.unit_id AS "unitId",l.professional_id AS "professionalId",l.revision AS "linkRevision",l.access_mode AS "accessMode" FROM anna_barber.professional_portal_links l JOIN anna_barber.professionals p ON p.organization_id=l.organization_id AND p.unit_id=l.unit_id AND p.id=l.professional_id JOIN anna_barber.units u ON u.organization_id=l.organization_id AND u.id=l.unit_id WHERE l.organization_id=${org}::uuid AND l.subject_id=${auth.user_id}::uuid AND l.access_mode='portal' AND l.active AND p.active AND u.active`]);if(r.length!==1)deny('Conta não vinculada a um profissional ativo',403);return {organizationId:org,subject:auth.user_id,role:'professional',...r[0]};
}
// Hold the exact professional link, profile and unit for the transaction.
 // Revocation, invitation replacement and profile/unit deactivation cannot
 // slip between the initial session lookup and a later delegated operation.
export function guardedProfessionalSql(sql,s){
 const guarded=(...args)=>sql(...args);
 guarded.transaction=async queries=>{
  const check=sql`WITH eligible AS MATERIALIZED(
   SELECT l.revision,l.access_mode,l.session_expires_at FROM anna_barber.professional_portal_links l
   JOIN anna_barber.professionals p ON p.organization_id=l.organization_id AND p.unit_id=l.unit_id AND p.id=l.professional_id
   JOIN anna_barber.units u ON u.organization_id=l.organization_id AND u.id=l.unit_id
   WHERE l.organization_id=${s.organizationId}::uuid AND l.unit_id=${s.unitId}::uuid AND l.professional_id=${s.professionalId}::uuid
    AND l.subject_id=${s.subject}::uuid AND l.revision=${s.linkRevision} AND l.access_mode=${s.accessMode} AND l.active AND p.active AND u.active
    AND (l.access_mode='portal' OR (l.access_mode='direct' AND l.session_hash IS NOT NULL AND l.session_expires_at>clock_timestamp()))
   FOR UPDATE OF l,p FOR SHARE OF u
  ) SELECT 1/(CASE WHEN EXISTS(SELECT 1 FROM eligible WHERE access_mode='portal' OR session_expires_at>clock_timestamp()) THEN 1 ELSE 0 END) AS authorized`;
  try{const r=await sql.transaction([queries[0],check,...queries.slice(1)]);return [r[0],...r.slice(2)]}
  catch(e){if(e?.code==='22012')deny('Vínculo ou sessão encerrado. Entre novamente.',403);throw e;}
 };
 return guarded;
}
export async function writeLink(req,env,sql,scope,p){
 keys(p,['unitId','professionalId','email','active','revision']);const org=scope.organizationId,u=id(p.unitId),pro=id(p.professionalId),r=rev(p.revision);if(typeof p.active!=='boolean')deny('Situação inválida');
 let cmd;if(p.active){const e=email(p.email),d=await centralGet(req,env,'/v1/admin/user-modules?institution_id='+encodeURIComponent(org)+'&email='+encodeURIComponent(e));
 if(d.institution_id!==org||d.institution_status!=='active'||d.user?.active!==true||!isUuid(d.user.id)||d.user.email?.toLowerCase()!==e||d.user.role==='institution_admin'||d.user.id===scope.subject||!d.modules?.some(m=>m.code==='anna-barber'&&m.status==='available'&&m.effective===true&&m.user_enabled===true&&m.institution_enabled===true))deny('Use uma conta individual ativa e expressamente liberada para o módulo pelo Portal.',403);
 cmd=r===0?sql`INSERT INTO anna_barber.professional_portal_links(organization_id,unit_id,professional_id,subject_id,email,active,updated_by) VALUES(${org}::uuid,${u}::uuid,${pro}::uuid,${d.user.id}::uuid,${e},true,${scope.subject}::uuid) ON CONFLICT DO NOTHING RETURNING revision`:sql`UPDATE anna_barber.professional_portal_links SET subject_id=${d.user.id}::uuid,email=${e},access_mode='portal',contact_kind=NULL,invite_hash=NULL,invite_expires_at=NULL,session_hash=NULL,session_expires_at=NULL,active=true,revision=revision+1,updated_by=${scope.subject}::uuid,updated_at=now() WHERE organization_id=${org}::uuid AND unit_id=${u}::uuid AND professional_id=${pro}::uuid AND revision=${r} AND (NOT active OR access_mode='portal') RETURNING revision`;
 }else{cmd=sql`UPDATE anna_barber.professional_portal_links SET active=false,invite_hash=NULL,invite_expires_at=NULL,session_hash=NULL,session_expires_at=NULL,revision=revision+1,updated_by=${scope.subject}::uuid,updated_at=now() WHERE organization_id=${org}::uuid AND unit_id=${u}::uuid AND professional_id=${pro}::uuid AND revision=${r} RETURNING revision`;}
 try{const [,rows]=await sql.transaction([sql`SELECT set_config('anna_barber.organization_id',${org},true)`,cmd]);if(rows.length!==1)deny('Vínculo não confirmado. Atualize.',409);return {saved:true,revision:rows[0].revision};}catch(e){conflict(e)}
}
export async function readJourney(sql,scope,url){
 const org=scope.organizationId,self=scope.role==='professional',u=self?scope.unitId:id(url.searchParams.get('unitId')),pro=self?scope.professionalId:id(url.searchParams.get('professionalId'));
 const [,who,rows,events,link]=await sql.transaction([sql`SELECT set_config('anna_barber.organization_id',${org},true)`,sql`SELECT p.display_name AS name,p.active AND u.active AS active,u.timezone FROM anna_barber.professionals p JOIN anna_barber.units u ON p.organization_id=u.organization_id AND p.unit_id=u.id WHERE p.organization_id=${org}::uuid AND p.unit_id=${u}::uuid AND p.id=${pro}::uuid AND (NOT ${self}::boolean OR EXISTS(SELECT 1 FROM anna_barber.professional_portal_links l WHERE l.organization_id=p.organization_id AND l.unit_id=p.unit_id AND l.professional_id=p.id AND l.subject_id=${scope.subject}::uuid AND l.active))`,sql`SELECT day::text,state,revision,started_at AS "startedAt",updated_at AS "updatedAt",ended_at AS "endedAt" FROM anna_barber.journeys WHERE organization_id=${org}::uuid AND unit_id=${u}::uuid AND professional_id=${pro}::uuid ORDER BY day DESC LIMIT 31`,sql`SELECT day::text,revision,action,event_at AS "eventAt",source,reason FROM anna_barber.journey_events WHERE organization_id=${org}::uuid AND unit_id=${u}::uuid AND professional_id=${pro}::uuid AND day IN (SELECT day FROM anna_barber.journeys WHERE organization_id=${org}::uuid AND unit_id=${u}::uuid AND professional_id=${pro}::uuid ORDER BY day DESC LIMIT 31) ORDER BY day DESC,revision DESC LIMIT 500`,sql`SELECT email,active,revision,access_mode AS "mode",contact_kind AS "contactKind",invite_expires_at AS "inviteExpiresAt",session_expires_at AS "sessionExpiresAt" FROM anna_barber.professional_portal_links WHERE organization_id=${org}::uuid AND unit_id=${u}::uuid AND professional_id=${pro}::uuid`]);if(who.length!==1)deny('Profissional não encontrado',404);
 const now=new Date(),today=new Intl.DateTimeFormat('en-CA',{timeZone:who[0].timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now),current=rows.find(r=>r.state!=='ended')??rows.find(r=>r.day===today)??null;
 return {name:who[0].name,active:who[0].active,today,current,history:rows,events,...(!self?{link:link[0]??null}:{})};
}
export async function writeJourney(sql,scope,p){
 const self=scope.role==='professional';keys(p,self?['action','revision','requestId']:['unitId','professionalId','action','revision','requestId','reason']);const u=self?scope.unitId:id(p.unitId),pro=self?scope.professionalId:id(p.professionalId),org=scope.organizationId;
 if(!['start','pause','resume','end',...(!self?['note']:[])].includes(p.action))deny('Ação inválida');const note=self?'':reason(p.reason);if(!self&&note.length<3)deny('Informe a justificativa do registro administrativo');
 try{const [,r]=await sql.transaction([sql`SELECT set_config('anna_barber.organization_id',${org},true)`,sql`SELECT * FROM anna_barber.record_journey(${org}::uuid,${u}::uuid,${pro}::uuid,${id(scope.subject)}::uuid,${self?'professional':'admin'},${p.action},${note},${id(p.requestId)}::uuid,${rev(p.revision)})`]);if(r.length!==1)deny('Registro não confirmado',409);return {saved:true,...r[0]};}catch(e){conflict(e)}
}
