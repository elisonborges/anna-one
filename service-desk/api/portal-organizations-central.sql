-- Portal canonical organization scope. Read-only projection, no credentials.
CREATE FUNCTION anna_sd_bridge.context_v2(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,business,pg_temp
AS $$
WITH person AS (SELECT id,email FROM neon_auth."user" WHERE id=p_user AND "emailVerified" AND NOT COALESCE(banned,false)),
scopes AS (
 SELECT DISTINCT i.id,i.parent_institution_id,m.role
 FROM person u JOIN public.memberships m ON m.user_id=u.id AND m.active
 JOIN public.institutions i ON i.id=m.institution_id AND i.status='active'
 JOIN business.master_effective_institution_modules e ON e.institution_id=i.id AND e.enabled
 JOIN public.modules mo ON mo.id=e.module_id AND mo.code='service-desk' AND mo.status='available'
 JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.user_id=m.user_id AND up.module_id=mo.id AND up.enabled
 WHERE (i.parent_institution_id IS NULL OR EXISTS(
  SELECT 1 FROM public.institutions parent JOIN business.master_effective_institution_modules pe ON pe.institution_id=parent.id AND pe.module_id=mo.id AND pe.enabled
  WHERE parent.id=i.parent_institution_id AND parent.status='active'))
)
SELECT jsonb_build_object('master', EXISTS(SELECT 1 FROM public.platform_admins a WHERE a.user_id=person.id),
 'email',lower(trim(person.email)),
 'institutions',COALESCE((SELECT jsonb_agg(DISTINCT id ORDER BY id) FROM scopes),'[]'::jsonb),
 'scopes',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'parent_id',parent_institution_id,'role',role) ORDER BY id) FROM scopes),'[]'::jsonb))
FROM person
$$;
REVOKE ALL ON FUNCTION anna_sd_bridge.context_v2(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd_bridge.context_v2(uuid) TO anna_sd_portal_reader;
CREATE FUNCTION anna_sd_bridge.organizations_v2(p_actor uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,business,pg_temp
AS $$
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM public.platform_admins a JOIN neon_auth."user" u ON u.id=a.user_id WHERE a.user_id=p_actor AND u."emailVerified" AND NOT COALESCE(u.banned,false)) THEN NULL ELSE
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'parent_id',i.parent_institution_id,'client_code',i.client_code,
 'effective',EXISTS(SELECT 1 FROM business.master_effective_institution_modules e JOIN public.modules m ON m.id=e.module_id AND m.code='service-desk' AND m.status='available' WHERE e.institution_id=i.id AND e.enabled)) ORDER BY i.parent_institution_id NULLS FIRST,i.name)
 FROM public.institutions i WHERE i.status='active'),'[]'::jsonb) END
$$;
REVOKE ALL ON FUNCTION anna_sd_bridge.organizations_v2(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd_bridge.organizations_v2(uuid) TO anna_sd_portal_reader;
