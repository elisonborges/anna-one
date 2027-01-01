import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {CatalogError} from './catalog.mjs';
const fail=(s,m)=>{throw new CatalogError(s,m)};
const invalid=()=>fail(401,'Convite ou acesso inválido, expirado ou revogado. Solicite um novo convite ao responsável.');
const id=v=>{if(!isUuid(v))fail(400,'Identificador inválido');return v};
const keys=(p,a)=>{if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!a.includes(k)))fail(400,'Campos inválidos')};
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),b=>b.toString(16).padStart(2,'0')).join('');
export function normalizeContact(kind,value){
 if(typeof value!=='string'||value.length>254)fail(400,'Informe um contato válido.');
 const v=value.trim();
 if(kind==='email'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))return v.toLowerCase();
 if(kind==='phone'&&/^\+?[\d ().-]+$/.test(v)){let n=v.replace(/\D/g,'');if(n.length===10||n.length===11)n='55'+n;if(/^55[1-9]\d{9,10}$/.test(n))return n;}
 fail(400,'Informe um e-mail ou telefone brasileiro válido.');
}
const scope=(sql,org)=>sql`SELECT set_config('anna_barber.organization_id',${org},true)`;
function enabled(env){if(env.PILOT_DIRECT_PROFESSIONAL_ENABLED!=='true'||!isUuid(env.PILOT_ORGANIZATION_ID))fail(403,'Acesso individual ainda não liberado pelo Master.');return env.PILOT_ORGANIZATION_ID;}
export async function createDirectInvite(sql,env,s,p){
 const org=enabled(env);if(s.organizationId!==org)fail(403,'Organização não autorizada.');
 keys(p,['unitId','professionalId','kind','contact','revision']);
 const u=id(p.unitId),pro=id(p.professionalId),contact=normalizeContact(p.kind,p.contact),revision=p.revision;
 if(!Number.isInteger(revision)||revision<0||revision>2147483646)fail(400,'Revisão inválida.');
 const invite=random(),digest=await hash(invite),actor=crypto.randomUUID();
 const q=sql`INSERT INTO anna_barber.professional_portal_links(organization_id,unit_id,professional_id,subject_id,email,access_mode,contact_kind,invite_hash,invite_expires_at,active,updated_by)
 SELECT ${org}::uuid,${u}::uuid,${pro}::uuid,${actor}::uuid,${contact},'direct',${p.kind},${digest},now()+interval '24 hours',true,${s.subject}::uuid FROM anna_barber.professionals p JOIN anna_barber.units u ON u.organization_id=p.organization_id AND u.id=p.unit_id
 WHERE p.organization_id=${org}::uuid AND p.unit_id=${u}::uuid AND p.id=${pro}::uuid AND p.active AND u.active AND (${revision}=0 OR EXISTS(SELECT 1 FROM anna_barber.professional_portal_links old WHERE old.organization_id=p.organization_id AND old.unit_id=p.unit_id AND old.professional_id=p.id))
 ON CONFLICT(organization_id,unit_id,professional_id) DO UPDATE SET subject_id=EXCLUDED.subject_id,email=EXCLUDED.email,access_mode='direct',contact_kind=EXCLUDED.contact_kind,invite_hash=EXCLUDED.invite_hash,invite_expires_at=EXCLUDED.invite_expires_at,session_hash=NULL,session_expires_at=NULL,active=true,revision=professional_portal_links.revision+1,updated_by=EXCLUDED.updated_by,updated_at=now()
 WHERE professional_portal_links.revision=${revision} AND (NOT professional_portal_links.active OR professional_portal_links.access_mode='direct') RETURNING revision,invite_expires_at AS "expiresAt"`;
 const [,r]=await sql.transaction([scope(sql,org),q]);if(r.length!==1)fail(409,'Convite não criado. Confira o profissional e revogue primeiro eventual vínculo ativo com o Portal.');
 return {invite,expiresAt:r[0].expiresAt,revision:r[0].revision};
}
export async function redeemDirectInvite(sql,env,p){
 const org=enabled(env);keys(p,['invite','kind','contact']);
 if(typeof p.invite!=='string'||!(/^[0-9a-f]{64}$/.test(p.invite)))invalid();
 let contact;try{contact=normalizeContact(p.kind,p.contact)}catch{invalid()}
 const digest=await hash(p.invite),session=random(),sessionHash=await hash(session);
 const [,r]=await sql.transaction([scope(sql,org),sql`UPDATE anna_barber.professional_portal_links l SET invite_hash=NULL,invite_expires_at=NULL,session_hash=${sessionHash},session_expires_at=now()+interval '7 days',revision=l.revision+1,updated_at=now() FROM anna_barber.professionals p,anna_barber.units u WHERE l.organization_id=${org}::uuid AND l.access_mode='direct' AND l.active AND l.invite_hash=${digest} AND l.invite_expires_at>now() AND l.email=${contact} AND l.contact_kind=${p.kind} AND p.organization_id=l.organization_id AND p.unit_id=l.unit_id AND p.id=l.professional_id AND p.active AND u.organization_id=l.organization_id AND u.id=l.unit_id AND u.active RETURNING l.session_expires_at AS "expiresAt"`]);if(r.length!==1)invalid();
 return {token:'beauty_'+session,expiresAt:r[0].expiresAt};
}
export async function directScope(req,env,sql){
 const org=enabled(env),m=req.headers.get('Authorization')?.match(/^Bearer beauty_([0-9a-f]{64})$/);if(!m)invalid();const digest=await hash(m[1]);
 const [,r]=await sql.transaction([scope(sql,org),sql`SELECT l.subject_id AS subject,l.unit_id AS "unitId",l.professional_id AS "professionalId",l.revision AS "linkRevision",l.access_mode AS "accessMode" FROM anna_barber.professional_portal_links l JOIN anna_barber.professionals p ON p.organization_id=l.organization_id AND p.unit_id=l.unit_id AND p.id=l.professional_id JOIN anna_barber.units u ON u.organization_id=l.organization_id AND u.id=l.unit_id WHERE l.organization_id=${org}::uuid AND l.access_mode='direct' AND l.active AND l.session_hash=${digest} AND l.session_expires_at>now() AND p.active AND u.active`]);if(r.length!==1)invalid();
 return {organizationId:org,role:'professional',...r[0]};
}
export async function logoutDirect(sql,env,req){
 const s=await directScope(req,env,sql),digest=await hash(req.headers.get('Authorization').slice('Bearer beauty_'.length));await sql.transaction([scope(sql,s.organizationId),sql`UPDATE anna_barber.professional_portal_links SET active=false,session_hash=NULL,session_expires_at=NULL,revision=revision+1,updated_at=now() WHERE organization_id=${s.organizationId}::uuid AND subject_id=${s.subject}::uuid AND session_hash=${digest} AND access_mode='direct'`]);return {ok:true};
}
