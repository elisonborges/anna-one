// Same institution and individual-grant rules as Portal Hub /v1/institution/me,
// scoped explicitly per institution for AnnA Flow. Do not infer from aggregated modules.
export async function resolveFlowContext(sql,userId){
 const identity=await sql`SELECT id,email,name,"emailVerified" AS verified,COALESCE(banned,false) AS banned FROM neon_auth."user" WHERE id=${userId}::uuid`;
 const u=identity[0];if(!u||u.verified!==true||u.banned!==false)return null;
 const m=await sql`SELECT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${userId}::uuid) AS ok`;
 const master=m[0]?.ok===true;
 const rows=master?[]:await sql`SELECT DISTINCT i.id AS institution_id,i.name,mb.role
 FROM public.memberships mb JOIN public.institutions i ON i.id=mb.institution_id
 JOIN business.master_effective_institution_modules im ON im.institution_id=i.id
 JOIN public.modules mo ON mo.id=im.module_id AND mo.code='anna-flow' AND mo.status='available'
 LEFT JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.user_id=mb.user_id AND up.module_id=mo.id
 WHERE mb.user_id=${userId}::uuid AND mb.active=true AND i.status='active' AND im.enabled=true
 AND (i.parent_institution_id IS NULL OR EXISTS(SELECT 1 FROM public.institutions parent JOIN business.master_effective_institution_modules pim ON pim.institution_id=parent.id AND pim.module_id=mo.id WHERE parent.id=i.parent_institution_id AND parent.status='active' AND pim.enabled=true))
 AND (up.enabled=true OR (mb.role='institution_admin' AND im.manual_enabled=true AND NOT EXISTS(SELECT 1 FROM public.user_module_permissions any_up WHERE any_up.institution_id=i.id AND any_up.user_id=mb.user_id)))
 ORDER BY i.name LIMIT 100`;
 return {authenticated:true,user_id:String(u.id),email:String(u.email).toLowerCase(),display_name:typeof u.name==='string'?u.name:null,master,institutions:rows.map(r=>({institution_id:String(r.institution_id),name:r.name,role:r.role})),scope:'flow-context-v1'}
}
