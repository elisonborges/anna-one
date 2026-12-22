// Scheduled jobs have no bearer session. Recheck the same live institutional grant used by study-guides.
export async function currentAgendaMailRecipient(sql,institution,user){
 const rows=await sql`SELECT u.email
 FROM public.institutions i
 JOIN public.memberships m ON m.institution_id=i.id AND m.user_id=${user}::uuid AND m.active=true
 JOIN public.app_users u ON u.id=m.user_id
 JOIN public.modules mo ON mo.code='agenda' AND mo.status='available'
 JOIN public.institution_modules im ON im.institution_id=i.id AND im.module_id=mo.id AND im.enabled=true
 LEFT JOIN public.institutions parent ON parent.id=i.parent_institution_id
 LEFT JOIN business.master_effective_institution_modules pim ON pim.institution_id=parent.id AND pim.module_id=mo.id
 LEFT JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.module_id=mo.id AND up.user_id=m.user_id
 WHERE i.id=${institution}::uuid AND i.status='active' AND u.email IS NOT NULL AND u.email<>''
 AND m.role IN ('teacher','institution_admin','manager','coordinator','coordenacao','coordenador')
 AND (parent.id IS NULL OR (parent.status='active' AND pim.enabled=true))
 AND (up.enabled=true OR (m.role='institution_admin' AND NOT EXISTS(SELECT 1 FROM public.user_module_permissions p WHERE p.institution_id=i.id AND p.user_id=m.user_id))) LIMIT 1`;
 return rows[0]?.email||null;
}
