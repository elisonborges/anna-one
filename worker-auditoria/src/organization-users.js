import {neon} from "@neondatabase/serverless";
import {verifyBearer} from "./auth.js";
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const validText=(v,max,min=0)=>typeof v==="string"&&v.trim().length>=min&&v.trim().length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const email=v=>validText(v,254,3)&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
export function normalizeIntake(rows){
 if(!Array.isArray(rows)||rows.length<1||rows.length>500)return null;
 const seen=new Set(),out=[];
 for(const r of rows){
  if(!r||!email(r.email)||!validText(r.name,160,2)||!["teacher","manager","technician"].includes(r.role)||!validText(r.department??"",120)||!validText(r.job_title??"",120))return null;
  const login=r.email.trim().toLowerCase();if(seen.has(login))return null;seen.add(login);
  out.push({email:login,display_name:r.name.trim(),requested_role:r.role,department:(r.department??"").trim(),job_title:(r.job_title??"").trim()});
 }return out;
}
export async function handleOrganizationUsers(request,env,cors,url,makeSql=neon){
 const send=(b,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...cors}});
 let actor;try{actor=(await verifyBearer(request,env)).userId}catch{return send({error:"Autenticação necessária"},401)}
 try{
  const sql=makeSql(env.DATABASE_URL),institution=url.searchParams.get("institution_id");
  const scope=await sql`SELECT i.id,i.name,i.organization_kind,i.parent_institution_id,p.name AS parent_name FROM public.institutions i LEFT JOIN public.institutions p ON p.id=i.parent_institution_id WHERE i.status='active' AND (p.id IS NULL OR p.status='active') AND (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${actor}::uuid) OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=i.id AND m.user_id=${actor}::uuid AND m.role='institution_admin' AND m.active)) ORDER BY i.name,i.id`;
  if(request.method==="GET"&&!institution)return send({institutions:scope});
  if(!uuid(institution)||!scope.some(i=>i.id===institution))return send({error:"Organização não autorizada"},403);
  if(request.method==="GET"){
   const people=await sql`SELECT u.id,u.display_name,u.email,m.role,m.active,COALESCE(p.department,'') AS department,COALESCE(p.job_title,'') AS job_title,COALESCE(p.revision,0) AS revision,p.updated_at, CASE WHEN m.active THEN 'active' ELSE COALESCE(l.state,'inactive') END AS lifecycle_state, COALESCE(l.revision,0) AS lifecycle_revision, (m.role IN ('teacher','manager','technician') AND u.id<>${actor}::uuid AND NOT EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=u.id)) AS can_manage_lifecycle, (m.active AND m.role<>'institution_admin' AND u.id<>${actor}::uuid AND NOT EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=u.id)) AS can_edit, (NOT EXISTS(SELECT 1 FROM public.user_module_permissions up WHERE up.institution_id=m.institution_id AND up.user_id=m.user_id AND up.enabled) AND NOT EXISTS(SELECT 1 FROM public.agenda_teaching_assignments ta WHERE ta.institution_id=m.institution_id AND ta.teacher_user_id=m.user_id AND ta.active)) AS role_change_available FROM public.memberships m JOIN public.app_users u ON u.id=m.user_id LEFT JOIN public.organization_membership_profiles p ON p.institution_id=m.institution_id AND p.user_id=m.user_id LEFT JOIN public.organization_membership_lifecycle l ON l.institution_id=m.institution_id AND l.user_id=m.user_id WHERE m.institution_id=${institution}::uuid ORDER BY u.display_name,u.id LIMIT 2000`;
   const pending=await sql`SELECT r.id,r.email,r.display_name,r.requested_role,r.department,r.job_title,r.status,r.created_at,v.expires_at,CASE WHEN v.request_id IS NULL THEN 'not_issued' WHEN v.revoked_at IS NOT NULL THEN 'revoked' WHEN v.expires_at<=now() THEN 'expired' ELSE 'issued' END AS invitation_status FROM public.organization_user_requests r LEFT JOIN public.organization_user_invites v ON v.request_id=r.id WHERE r.institution_id=${institution}::uuid AND r.status='pending' ORDER BY r.created_at DESC,r.id LIMIT 2000`;
   const modules=await sql`SELECT * FROM public.organization_permission_catalog(${institution}::uuid) ORDER BY name,module_id`;
   return send({institution:scope.find(i=>i.id===institution),people,pending,modules,limit:2000});
  }
  if(request.method!=="POST")return send({error:"Método não permitido"},405);
  const b=await request.json().catch(()=>null);
  if(["lifecycle_preview","lifecycle_apply"].includes(b?.action)){
   const apply=b.action==="lifecycle_apply";
   if(!Array.isArray(b.user_ids)||b.user_ids.length<1||b.user_ids.length>500||!b.user_ids.every(uuid)||new Set(b.user_ids.map(x=>x.toLowerCase())).size!==b.user_ids.length||!["suspend","reactivate","terminate","reintegrate"].includes(b.operation)||apply&&(b.confirmed!==true||!validText(b.reason,300,3)||!Array.isArray(b.snapshot)||b.snapshot.length!==b.user_ids.length||JSON.stringify(b.snapshot).length>1000000))return send({error:"Lote inválido. Selecione até 500 vínculos e confirme a prévia."},400);
   const result=(await sql`SELECT public.organization_lifecycle_batch(${institution}::uuid,${actor}::uuid,${b.user_ids}::uuid[],${b.operation},${apply},${apply?JSON.stringify(b.snapshot):null}::jsonb,${apply?b.reason.trim():null}) AS result`)[0]?.result;
   if(result?.ok)return send(result);
   const errors={invalid:[400,"Dados inválidos"],forbidden:[403,"Organização não autorizada"],targets:[403,"O lote contém vínculo protegido ou externo à organização"],transition:[409,"A situação de um ou mais vínculos não permite esta operação"],stale:[409,"Os vínculos ou permissões mudaram. Faça nova conferência."]};
   const [code,message]=errors[result?.error]||[503,"Operação indisponível"];return send({error:message},code);
  }
  if(["permissions_preview","permissions_apply"].includes(b?.action)){
   const apply=b.action==="permissions_apply",ids=(v,n)=>Array.isArray(v)&&v.length>=1&&v.length<=n&&v.every(uuid)&&new Set(v.map(x=>x.toLowerCase())).size===v.length;
   if(!ids(b.user_ids,500)||!ids(b.module_ids,10)||b.user_ids.length*b.module_ids.length>500||typeof b.enabled!=="boolean"||apply&&(b.confirmed!==true||!validText(b.reason,300,3)||!Array.isArray(b.snapshot)||b.snapshot.length!==b.user_ids.length*b.module_ids.length||JSON.stringify(b.snapshot).length>180000))return send({error:"Lote inválido. Selecione até 500 combinações e confirme a prévia."},400);
   const result=(await sql`SELECT public.organization_permission_batch(${institution}::uuid,${actor}::uuid,${b.user_ids}::uuid[],${b.module_ids}::uuid[],${b.enabled},${apply},${apply?JSON.stringify(b.snapshot):null}::jsonb,${apply?b.reason.trim():null}) AS result`)[0]?.result;
   if(result?.ok)return send(result);
   const errors={invalid:[400,"Dados inválidos"],forbidden:[403,"Organização não autorizada"],targets:[403,"O lote contém vínculo inativo, protegido ou externo à organização"],modules:[403,"O lote contém módulo indisponível ou não autorizado para esta operação"],stale:[409,"As permissões ou perfis mudaram. Faça uma nova conferência."]};
   const [code,message]=errors[result?.error]||[503,"Operação indisponível"];return send({error:message},code);
  }
  if(b?.action==="edit_membership"){
   if(b.confirmed!==true||!uuid(b.user_id)||!["teacher","manager","technician"].includes(b.expected_role)||!["teacher","manager","technician"].includes(b.role)||!Number.isInteger(b.revision)||b.revision<0||b.revision>2147483646||!validText(b.department,120)||!validText(b.job_title,120)||!validText(b.reason,300,3))return send({error:"Dados inválidos ou confirmação ausente"},400);
   const result=(await sql`SELECT public.organization_membership_edit(${institution}::uuid,${actor}::uuid,${b.user_id}::uuid,${b.expected_role},${b.revision}::integer,${b.role},${b.department.trim()},${b.job_title.trim()},${b.reason.trim()}) AS result`)[0]?.result;
   if(result?.ok)return send(result);
   const errors={forbidden:[403,"Organização não autorizada"],protected:[403,"Perfil administrativo, Master ou própria conta não pode ser alterado"],unavailable:[404,"Vínculo não encontrado nesta organização"],inactive:[409,"Vínculo inativo. Utilize a gestão de situação quando disponível"],stale:[409,"O vínculo mudou. Atualize a lista antes de editar"],module_permissions:[409,"Revise e revogue os acessos de módulos antes de mudar o perfil"],teaching_assignments:[409,"Há atribuições docentes ativas. Regularize-as antes de mudar o perfil"],invalid:[400,"Dados inválidos"]};
   const [code,message]=errors[result?.error]||[503,"Operação indisponível"];return send({error:message},code);
  }
  const rows=normalizeIntake(b?.rows);
  if(!rows||!["preview","import"].includes(b?.action)||b.action==="import"&&b.confirmed!==true)return send({error:"Lote inválido: 1 a 500 e-mails únicos, nomes e perfis válidos, com confirmação explícita"},400);
  // Não consulta contas de outras organizações. Identidades externas não são enumeradas.
  const classified=await sql`WITH input AS (SELECT * FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(email text,display_name text,requested_role text,department text,job_title text))
  SELECT r.*,CASE WHEN matches.n>1 THEN 'conflict' WHEN matches.n=1 THEN CASE WHEN matches.active AND matches.role=r.requested_role THEN 'linked' ELSE 'conflict' END WHEN EXISTS(SELECT 1 FROM public.organization_user_requests p WHERE p.institution_id=${institution}::uuid AND p.email=r.email AND p.status='pending' AND p.requested_role<>r.requested_role) THEN 'conflict' WHEN EXISTS(SELECT 1 FROM public.organization_user_requests p WHERE p.institution_id=${institution}::uuid AND p.email=r.email AND p.status='pending') THEN 'pending' ELSE 'new_request' END AS result
  FROM input r CROSS JOIN LATERAL (SELECT count(*) AS n,bool_and(m.active) AS active,min(m.role) AS role FROM public.memberships m JOIN public.app_users u ON u.id=m.user_id WHERE m.institution_id=${institution}::uuid AND lower(trim(u.email))=r.email) matches ORDER BY r.email`;
  if(b.action==="preview")return send({rows:classified});
  if(classified.some(r=>r.result==="conflict"))return send({error:"Há vínculos inativos ou perfis divergentes. Corrija o lote antes de importar.",rows:classified},409);
  const result=await sql`WITH authorized AS (
  SELECT i.id FROM public.institutions i LEFT JOIN public.institutions p ON p.id=i.parent_institution_id WHERE i.id=${institution}::uuid AND i.status='active' AND (p.id IS NULL OR p.status='active') AND (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${actor}::uuid) OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=i.id AND m.user_id=${actor}::uuid AND m.role='institution_admin' AND m.active))
  ), input AS (SELECT * FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(email text,display_name text,requested_role text,department text,job_title text)),
  candidates AS (SELECT r.* FROM input r WHERE NOT EXISTS(SELECT 1 FROM public.memberships m JOIN public.app_users u ON u.id=m.user_id WHERE m.institution_id=${institution}::uuid AND lower(trim(u.email))=r.email) AND NOT EXISTS(SELECT 1 FROM public.organization_user_requests p WHERE p.institution_id=${institution}::uuid AND p.email=r.email AND p.status='pending')),
  batch AS (INSERT INTO public.organization_user_import_batches(institution_id,actor_id,row_count) SELECT id,${actor}::uuid,${rows.length} FROM authorized RETURNING id,institution_id),
  inserted AS (INSERT INTO public.organization_user_requests(institution_id,batch_id,email,display_name,requested_role,department,job_title) SELECT b.institution_id,b.id,r.email,r.display_name,r.requested_role,r.department,r.job_title FROM batch b CROSS JOIN candidates r ON CONFLICT(institution_id,email) WHERE status='pending' DO NOTHING RETURNING id)
  SELECT (SELECT id FROM batch) AS batch_id,(SELECT count(*)::int FROM inserted) AS created`;
  if(!result[0]?.batch_id)return send({error:"Organização não autorizada"},403);
  return send({batch_id:result[0].batch_id,created:result[0].created,skipped:rows.length-result[0].created,notice:"Solicitações preparadas. Nenhuma conta ou convite foi ativado."},201);
 }catch(e){console.error("organization users",e?.code||"error");return send({error:"Operação indisponível"},503)}
}
