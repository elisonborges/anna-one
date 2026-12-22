import {neon} from "@neondatabase/serverless";
import {verifyBearer} from "./auth.js";
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export async function handleAgendaPeople(request,env,cors,url,sqlFactory=neon){
 const send=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json","cache-control":"no-store",...cors}});
 let actor;try{actor=(await verifyBearer(request,env)).userId}catch{return send({error:"Autenticação necessária"},401)}
 try{
 const sql=sqlFactory(env.DATABASE_URL);
 const master=(await sql`SELECT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${actor}::uuid) AS ok`)[0]?.ok===true;
 const institution=url.searchParams.get("institution_id");
 if(!uuid(institution))return send({error:"Selecione uma instituição"},400);
 const scope=await sql`SELECT i.id,md.id AS module_id FROM public.institutions i JOIN public.institution_modules im ON im.institution_id=i.id AND im.enabled=true JOIN public.modules md ON md.id=im.module_id AND md.code='agenda' AND md.status='available' LEFT JOIN public.institutions p ON p.id=i.parent_institution_id LEFT JOIN business.master_effective_institution_modules pm ON pm.institution_id=p.id AND pm.module_id=md.id WHERE i.id=${institution}::uuid AND i.status='active' AND (p.id IS NULL OR (p.status='active' AND pm.enabled=true)) AND (${master} OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=i.id AND m.user_id=${actor}::uuid AND m.active=true AND m.role='institution_admin' AND (EXISTS(SELECT 1 FROM public.user_module_permissions allowed WHERE allowed.institution_id=i.id AND allowed.user_id=m.user_id AND allowed.module_id=md.id AND allowed.enabled=true) OR NOT EXISTS(SELECT 1 FROM public.user_module_permissions existing WHERE existing.institution_id=i.id AND existing.user_id=m.user_id))))`;
 if(!scope.length)return send({error:"Instituição ou módulo não autorizado"},403);
 const moduleId=scope[0].module_id;
 if(request.method==="GET"){
 const people=await sql`SELECT u.id,u.display_name,u.email,CASE WHEN m.role='technician' AND up.agenda_reviewer=true THEN 'reviewer' ELSE m.role END AS role,m.role AS central_role,m.active,COALESCE(up.enabled,false) AS agenda_enabled FROM public.memberships m JOIN public.app_users u ON u.id=m.user_id LEFT JOIN public.user_module_permissions up ON up.institution_id=m.institution_id AND up.user_id=m.user_id AND up.module_id=${moduleId} WHERE m.institution_id=${institution}::uuid ORDER BY u.display_name,u.email`;
 return send({people,is_master:master});
 }
 if(request.method!=="PUT")return send({error:"Método inválido"},405);
 const b=await request.json().catch(()=>null);
 if(!b||typeof b.email!=="string"||b.email.length>254||!["teacher","manager","technician","reviewer"].includes(b.role)||typeof b.enabled!=="boolean")return send({error:"Dados inválidos"},400);
 const target=await sql`SELECT u.id,m.role,m.active,EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=u.id) AS is_master FROM public.app_users u LEFT JOIN public.memberships m ON m.user_id=u.id AND m.institution_id=${institution}::uuid WHERE lower(u.email)=lower(${b.email.trim()}) AND (${master} OR m.user_id IS NOT NULL) LIMIT 1`;
 if(!target.length)return send({error:"Conta central não encontrada ou não vinculada. Solicite o vínculo ao Master."},404);
 const t=target[0];if(t.id===actor||t.is_master||t.role==="institution_admin")return send({error:"Não é permitido alterar esta conta administrativa"},403);
 const centralRole=b.role==="reviewer"?"technician":b.role;
 if(t.role&&t.role!==centralRole)return send({error:"O perfil central existente é diferente. Altere-o no portal AnnA One."},409);
 if(t.role&&!t.active)return send({error:"Vínculo central inativo"},409);
 if(!t.role&&!b.enabled)return send({error:"Não existe vínculo para desativar"},409);
 await sql`WITH member AS (INSERT INTO public.memberships(institution_id,user_id,role,active) VALUES(${institution}::uuid,${t.id}::uuid,${centralRole},true) ON CONFLICT(institution_id,user_id) DO NOTHING) INSERT INTO public.user_module_permissions(institution_id,user_id,module_id,enabled,granted_by,updated_at,agenda_reviewer) VALUES(${institution}::uuid,${t.id}::uuid,${moduleId},${b.enabled},${actor}::uuid,now(),${b.role==="reviewer"}) ON CONFLICT(institution_id,user_id,module_id) DO UPDATE SET enabled=excluded.enabled,granted_by=excluded.granted_by,updated_at=now(),agenda_reviewer=excluded.agenda_reviewer`;
 return send({saved:true});
 }catch(e){console.error("agenda people",e?.code||"error");return send({error:"Operação indisponível"},503)}
}
