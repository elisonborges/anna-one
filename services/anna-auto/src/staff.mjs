import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail,AutoError} from './model.mjs';
const ORIGIN='https://annaone.com.br',CENTRAL='https://anna-one-auditoria.elisonborg.workers.dev';
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
export const ROLE_AREAS={
 owner:['management','reception','workshop','cashier'],reception:['reception'],mechanic:['workshop'],cashier:['cashier']
};
export const ROLE_LABELS={owner:'Proprietário / administrador',reception:'Recepcionista',mechanic:'Mecânico',cashier:'Caixa'};
export function validRole(r){return typeof r==='string'&&Object.hasOwn(ROLE_AREAS,r)}
const loginOk=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
const enabled=env=>env.PILOT_STAFF_ENABLED==='true';
async function central(request,env,path){
 const token=request.headers.get('Authorization'),org=env.PILOT_ORGANIZATION_ID;
 if(!token||token.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i.test(token))fail(401,'Entre pelo Portal AnnA One.');
 if(!isUuid(org)||!env.MASTER_AUTH?.fetch)fail(503,'Piloto indisponível.');
 try{const r=await env.MASTER_AUTH.fetch(new Request(CENTRAL+path,{headers:{Authorization:token,Origin:ORIGIN},redirect:'manual',signal:AbortSignal.timeout(8000)}));if(!r.ok)fail([401,403,404].includes(r.status)?r.status:503,'Permissão não confirmada pelo Portal.');return await r.json()}catch(e){if(e instanceof AutoError)throw e;fail(503,'Autorização indisponível.')}
}
function exactEntitlement(d,org,subject,role){return d?.institution_id===org&&d.institution_status==='active'&&d.user?.active===true&&d.user.id===subject&&((role==='owner')===(d.user.role==='institution_admin'))&&d.modules?.some(m=>m.code==='anna-auto'&&m.status==='available'&&m.effective===true&&m.user_enabled===true&&m.institution_enabled===true)}
export async function listGrants(sql,s,u,env){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');
 const [,unit,rows]=await sql.transaction([scope(sql,s.organizationId),sql`SELECT 1 FROM anna_auto.units WHERE organization_id=${s.organizationId}::uuid AND id=${u}::uuid AND NOT public_enabled`,sql`SELECT grant_id AS "grantId",revision,id,subject_id AS "subjectId",role,professional_id AS "professionalId",active FROM anna_auto.pilot_staff_grants WHERE organization_id=${s.organizationId}::uuid AND unit_id=${u}::uuid ORDER BY grant_id,revision LIMIT 201`]);
 if(!unit.length)fail(404,'Estabelecimento indisponível.');if(rows.length>200)fail(409,'Limite de vínculos atingido.');return {enabled:enabled(env),grants:rows};
}
export async function grantStaff(request,env,sql,s,p){
 if(!enabled(env)&&p?.revision!==1)fail(403,'Vínculos reais ainda não liberados pelo Master.');
 if(!isUuid(p?.id)||!isUuid(p?.unitId)||!isUuid(p?.grantId)||!int(p?.revision,0,1))fail(400,'Confira vínculo.');
 const o=s.organizationId,u=p.unitId,id=p.id,g=p.grantId;
 let q,match;
 if(!p.revision){
  if(!exact(p,'email,grantId,id,professionalId,revision,role,unitId')||id!==g||!loginOk(p.email)||!validRole(p.role)||(p.role==='mechanic'?!isUuid(p.professionalId):p.professionalId!==null))fail(400,'Confira conta Portal, perfil e profissional.');
  const d=await central(request,env,'/v1/admin/user-modules?institution_id='+encodeURIComponent(o)+'&email='+encodeURIComponent(p.email.trim().toLowerCase())),sub=d?.user?.id;
  if(!isUuid(sub)||sub===s.subject||!exactEntitlement(d,o,sub,p.role)||d.user.email?.toLowerCase()!==p.email.toLowerCase())fail(403,'Conta sem vínculo e autorização individual confirmados.');
  q=sql`INSERT INTO anna_auto.pilot_staff_grants(organization_id,unit_id,grant_id,revision,id,subject_id,role,professional_id,active,actor)
  SELECT ${o}::uuid,${u}::uuid,${g}::uuid,1,${id}::uuid,${sub}::uuid,${p.role},${p.professionalId}::uuid,true,${s.subject}::uuid
  WHERE EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
  AND NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(grant_id) active FROM anna_auto.pilot_staff_grants WHERE organization_id=${o}::uuid AND subject_id=${sub}::uuid ORDER BY grant_id,revision DESC) x WHERE active)
  AND (${p.role}<>'mechanic' OR EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(professional_id) professional_id,active FROM anna_auto.pilot_team_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND professional_id=${p.professionalId}::uuid ORDER BY professional_id,revision DESC) p WHERE active))
  AND (SELECT count(*) FROM anna_auto.pilot_staff_grants WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND revision=1)<100 ON CONFLICT DO NOTHING RETURNING id`;
  match=sql`SELECT id FROM anna_auto.pilot_staff_grants WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid AND grant_id=${g}::uuid AND revision=1 AND subject_id=${sub}::uuid AND role=${p.role} AND professional_id IS NOT DISTINCT FROM ${p.professionalId}::uuid`;
 }else{
  if(!exact(p,'grantId,id,revision,unitId')||id===g)fail(400,'Confira revogação.');
  q=sql`INSERT INTO anna_auto.pilot_staff_grants(organization_id,unit_id,grant_id,revision,id,subject_id,role,professional_id,active,actor) SELECT organization_id,unit_id,grant_id,2,${id}::uuid,subject_id,role,professional_id,false,${s.subject}::uuid FROM anna_auto.pilot_staff_grants WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND grant_id=${g}::uuid AND revision=1 AND active ON CONFLICT DO NOTHING RETURNING id`;
  match=sql`SELECT id FROM anna_auto.pilot_staff_grants WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid AND grant_id=${g}::uuid AND revision=2`;
 }
 const [,,ins,rows]=await sql.transaction([scope(sql,o),lock(sql,o),q,match]);if(rows.length!==1)fail(409,'Vínculo conflitante ou unidade indisponível.');return {saved:true,id,replayed:!ins.length};
}
export async function authorizeStaff(request,env,sql){
 if(!enabled(env))fail(403,'Acesso de equipe ainda não liberado.');
 const verified=await central(request,env,'/v1/auth/verify');if(verified?.authenticated!==true||!isUuid(verified.user_id))fail(401,'Sessão inválida.');
 const o=env.PILOT_ORGANIZATION_ID,sub=verified.user_id,me=await central(request,env,'/v1/institution/me');
 if(me?.authorized!==true||!Array.isArray(me.institutions)||me.institutions.length!==1||me.institutions[0].id!==o||!me.modules?.some(m=>m.code==='anna-auto'))fail(403,'Módulo não liberado para a organização.');
 const [,rows]=await sql.transaction([scope(sql,o),sql`SELECT g.grant_id AS "grantId",g.unit_id AS "unitId",g.role,g.professional_id AS "professionalId" FROM (SELECT DISTINCT ON(grant_id) * FROM anna_auto.pilot_staff_grants WHERE organization_id=${o}::uuid AND subject_id=${sub}::uuid ORDER BY grant_id,revision DESC) g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id WHERE g.active AND u.active AND NOT u.public_enabled LIMIT 2`]);
 const g=rows[0];if(rows.length!==1||!validRole(g.role)||((g.role==='owner')!==(me.institutions[0].role==='institution_admin')))fail(403,'Vínculo ativo não confirmado.');
 if(g.role==='owner'){
  let email;try{const token=request.headers.get('Authorization').slice(7),part=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'),claims=JSON.parse(atob(part.padEnd(Math.ceil(part.length/4)*4,'=')));if(claims.sub!==sub||!loginOk(claims.email))fail(403,'Identidade não confirmada.');email=claims.email}catch{fail(403,'Identidade não confirmada.')}
  const d=await central(request,env,'/v1/admin/user-modules?institution_id='+encodeURIComponent(o)+'&email='+encodeURIComponent(email));if(!exactEntitlement(d,o,sub,'owner'))fail(403,'Permissão individual não confirmada.');
 }
 return {organizationId:o,subject:sub,...g};
}
export async function roleWorkspace(sql,s,u,r,professionalId=null,preview=false){
 if(!isUuid(u)||!validRole(r)||(r==='mechanic'?!isUuid(professionalId):professionalId!==null))fail(400,'Confira o perfil e o profissional.');
 if(!preview&&(s.unitId!==u||s.role!==r||s.professionalId!==professionalId||!isUuid(s.grantId)))fail(403,'Escopo não autorizado.');
 const o=s.organizationId;
 // All projections share a tenant-scoped statement; the non-preview grant is rechecked in that statement.
 const [,rows]=await sql.transaction([scope(sql,o),sql`
 WITH allowed AS MATERIALIZED(SELECT x.organization_id org,x.id unit,x.name FROM anna_auto.units x WHERE x.organization_id=${o}::uuid AND x.id=${u}::uuid AND NOT x.public_enabled AND (${preview} OR (x.active AND EXISTS(SELECT 1 FROM anna_auto.pilot_staff_grants g WHERE g.organization_id=x.organization_id AND g.unit_id=x.id AND g.grant_id=${s.grantId??null}::uuid AND g.subject_id=${s.subject}::uuid AND g.role=${r} AND g.active AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_staff_grants newer WHERE newer.organization_id=g.organization_id AND newer.unit_id=g.unit_id AND newer.grant_id=g.grant_id AND newer.revision>g.revision))))
 ), jobs AS MATERIALIZED(SELECT DISTINCT ON(w.intake_id) w.intake_id,w.snapshot FROM anna_auto.pilot_workshop_events w JOIN allowed a ON a.org=w.organization_id AND a.unit=w.unit_id ORDER BY w.intake_id,w.revision DESC),
 staff AS MATERIALIZED(SELECT DISTINCT ON(t.professional_id) t.professional_id,t.label,t.active FROM anna_auto.pilot_team_revisions t JOIN allowed a ON a.org=t.organization_id AND a.unit=t.unit_id ORDER BY t.professional_id,t.revision DESC),
 assignments AS MATERIALIZED(SELECT DISTINCT ON(l.assignment_id) l.assignment_id,l.intake_id,l.professional_id,l.item_index,l.status,l.snapshot FROM anna_auto.pilot_labor_events l JOIN allowed a ON a.org=l.organization_id AND a.unit=l.unit_id ORDER BY l.assignment_id,l.revision DESC),
 reception AS (SELECT i.code,v.plate,i.category,i.created_at,COALESCE(j.snapshot->'order'->>'status',j.snapshot->'quote'->>'status','received') status FROM anna_auto.pilot_intakes i JOIN allowed a ON a.org=i.organization_id AND a.unit=i.unit_id JOIN anna_auto.pilot_vehicles v ON v.organization_id=i.organization_id AND v.unit_id=i.unit_id AND v.id=i.vehicle_id LEFT JOIN jobs j ON j.intake_id=i.id WHERE ${r} IN('owner','reception') ORDER BY i.created_at DESC LIMIT 201),
 appointments AS (SELECT v.plate,p.service_day,p.start_minute,p.end_minute,p.box,p.status,p.category FROM anna_auto.pilot_appointments p JOIN allowed a ON a.org=p.organization_id AND a.unit=p.unit_id JOIN anna_auto.pilot_vehicles v ON v.organization_id=p.organization_id AND v.unit_id=p.unit_id AND v.id=p.vehicle_id WHERE ${r} IN('owner','reception') ORDER BY p.service_day DESC,p.start_minute LIMIT 201),
 mechanics AS (SELECT t.assignment_id,t.snapshot->>'orderCode' AS code,t.snapshot->>'itemTitle' AS title,t.item_index,t.status FROM assignments t JOIN staff m ON m.professional_id=t.professional_id AND m.active WHERE ${r}='mechanic' AND t.professional_id=${professionalId}::uuid ORDER BY t.assignment_id LIMIT 201),
 cashier AS (SELECT j.snapshot->'order'->>'code' AS code,j.snapshot->'order'->>'status' AS status,((j.snapshot->'quote'->>'totalCents')::int+COALESCE((SELECT sum((x->>'qty')::int*(x->>'unitCents')::int) FROM jsonb_array_elements(COALESCE(j.snapshot->'supplements','[]'::jsonb)) x),0))::int AS "totalCents" FROM jobs j WHERE ${r} IN('owner','cashier') AND j.snapshot->'order'->>'status' IN('ready','delivered') ORDER BY code LIMIT 201)
 SELECT (SELECT name FROM allowed) AS unit,EXISTS(SELECT 1 FROM staff WHERE professional_id=${professionalId}::uuid AND active) AS professional,
 jsonb_build_object('reception',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM reception x),'appointments',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM appointments x),'mechanics',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM mechanics x),'cashier',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM cashier x)) AS data`]);
 const q=rows[0];if(!q?.unit||(r==='mechanic'&&!q.professional))fail(403,'Unidade ou profissional ativo não confirmado.');
 if(Object.values(q.data).some(x=>x.length>200))fail(409,'Limite de consulta atingido.');
 return {role:r,roleLabel:ROLE_LABELS[r],areas:ROLE_AREAS[r],unitId:u,unitName:q.unit,preview,readOnly:true,staffWrites:false,data:q.data};
}
