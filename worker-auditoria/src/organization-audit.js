import {neon} from "@neondatabase/serverless";
import {verifyBearer} from "./auth.js";
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const categories=["intake","invitations","memberships","permissions","lifecycle","assignments"];
const date=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
export function auditFilters(q){
 const from=q.get("from"),to=q.get("to"),category=q.get("category")||"all",page=q.get("page")||"1",size=q.get("size")||"100",actor=q.get("actor_id")||null;
 if(!date(from)||!date(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>365||!["all",...categories].includes(category)||!/^[1-9]\d{0,3}$/.test(page)||!["100","1000"].includes(size)||Number(size)===1000&&page!=="1"||actor&&!uuid(actor))return null;
 return {from,to,category,actor,page:Number(page),size:Number(size)};
}
export async function handleOrganizationAudit(request,env,cors,url,makeSql=neon){
 const send=(b,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...cors}});
 if(request.method!=="GET")return send({error:"Método não permitido"},405);
 let actor;try{actor=(await verifyBearer(request,env)).userId}catch{return send({error:"Autenticação necessária"},401)}
 const institution=url.searchParams.get("institution_id"),id=url.searchParams.get("event_id"),category=url.searchParams.get("category");
 if(!uuid(institution)||id&&(!uuid(id)||!categories.includes(category)))return send({error:"Seleção inválida"},400);
 const filters=id?null:auditFilters(url.searchParams);if(!id&&!filters)return send({error:"Informe período válido de até 366 dias e filtros válidos"},400);
 try{
  const sql=makeSql(env.DATABASE_URL);
  // All reads are scoped by the authorized institution, including event detail.
  const allowed=await sql`SELECT i.id,i.name FROM public.institutions i LEFT JOIN public.institutions p ON p.id=i.parent_institution_id WHERE i.id=${institution}::uuid AND i.status='active' AND (p.id IS NULL OR p.status='active') AND (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${actor}::uuid) OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=i.id AND m.user_id=${actor}::uuid AND m.role='institution_admin' AND m.active))`;
  if(!allowed.length)return send({error:"Organização não autorizada"},403);
  if(id){
   const rows=await sql`SELECT e.id,e.category,e.action,e.created_at,e.actor_id,u.display_name AS actor_name,e.subject_id,e.subject_label,e.item_count,e.reason,e.detail FROM public.organization_audit_events e LEFT JOIN public.app_users u ON u.id=e.actor_id WHERE e.institution_id=${institution}::uuid AND e.id=${id}::uuid AND e.category=${category} AND EXISTS(SELECT 1 FROM public.institutions i LEFT JOIN public.institutions p ON p.id=i.parent_institution_id WHERE i.id=e.institution_id AND i.status='active' AND (i.parent_institution_id IS NULL OR p.status='active')) AND (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${actor}::uuid) OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=e.institution_id AND m.user_id=${actor}::uuid AND m.role='institution_admin' AND m.active))`;
   return rows.length?send({event:rows[0]}):send({error:"Evento não encontrado nesta organização"},404);
  }
  const {from,to,category:kind,actor:actorFilter,page,size}=filters;
  const result=await sql`WITH authorized AS (
   SELECT i.id,i.name FROM public.institutions i LEFT JOIN public.institutions p ON p.id=i.parent_institution_id WHERE i.id=${institution}::uuid AND i.status='active' AND (p.id IS NULL OR p.status='active') AND (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${actor}::uuid) OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=i.id AND m.user_id=${actor}::uuid AND m.role='institution_admin' AND m.active))
  ), filtered AS (
   SELECT e.id,e.category,e.action,e.created_at,e.actor_id,e.subject_id,e.subject_label,e.item_count,e.reason FROM public.organization_audit_events e JOIN authorized a ON a.id=e.institution_id
   WHERE e.created_at>=(${from}::date::timestamp AT TIME ZONE 'America/Fortaleza') AND e.created_at<((${to}::date+1)::timestamp AT TIME ZONE 'America/Fortaleza')
   AND (${kind}='all' OR e.category=${kind}) AND (${actorFilter}::uuid IS NULL OR e.actor_id=${actorFilter}::uuid)
  ), selected AS (
   SELECT f.*,u.display_name AS actor_name,s.display_name AS subject_name FROM filtered f LEFT JOIN public.app_users u ON u.id=f.actor_id LEFT JOIN public.app_users s ON s.id=f.subject_id
   ORDER BY f.created_at DESC,f.category,f.id LIMIT ${size} OFFSET ${(page-1)*size}
  ), summary AS (
   SELECT count(*)::int AS total,count(*) FILTER(WHERE m.active)::int AS active,count(*) FILTER(WHERE NOT m.active AND l.state='suspended')::int AS suspended,count(*) FILTER(WHERE NOT m.active AND l.state='terminated')::int AS terminated,count(*) FILTER(WHERE NOT m.active AND l.state IS NULL)::int AS inactive
   FROM public.memberships m JOIN authorized a ON a.id=m.institution_id LEFT JOIN public.organization_membership_lifecycle l ON l.institution_id=m.institution_id AND l.user_id=m.user_id
  )
  SELECT (SELECT to_jsonb(a) FROM authorized a) AS institution,
   (SELECT count(*)::int FROM filtered) AS total,
   COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at DESC,s.category,s.id) FROM selected s),'[]'::jsonb) AS events,
   (SELECT to_jsonb(s) FROM summary s) || jsonb_build_object(
    'pending_requests',(SELECT count(*)::int FROM public.organization_user_requests r JOIN authorized a ON a.id=r.institution_id WHERE r.status='pending'),
    'enabled_permissions',(SELECT count(*)::int FROM public.user_module_permissions p JOIN authorized a ON a.id=p.institution_id WHERE p.enabled),
    'active_assignments',(SELECT count(*)::int FROM public.agenda_teaching_assignments t JOIN authorized a ON a.id=t.institution_id WHERE t.active)
   ) AS current_summary`;
  const d=result[0];if(!d?.institution)return send({error:"Organização não autorizada"},403);
  return send({...d,page,size,filters:{from,to,category:kind,actor_id:actorFilter},scope:"P0-P7",generated_at:new Date().toISOString()});
 }catch(e){console.error("organization audit",e?.code||"error");return send({error:"Consulta indisponível"},503)}
}
