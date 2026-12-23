-- Apply to central AnnA One database; no existing object modified.
CREATE ROLE anna_sd_portal_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE SCHEMA anna_sd_bridge;
REVOKE ALL ON SCHEMA anna_sd_bridge FROM PUBLIC;
CREATE FUNCTION anna_sd_bridge.context_v1(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, public, business, pg_temp
AS $$
 SELECT CASE WHEN NOT EXISTS(
   SELECT 1 FROM neon_auth."user" u WHERE u.id=p_user AND u."emailVerified" AND NOT COALESCE(u.banned,false)
 ) THEN NULL ELSE jsonb_build_object(
   'master', EXISTS(SELECT 1 FROM public.platform_admins p WHERE p.user_id=p_user),
   'institutions',COALESCE((
    SELECT jsonb_agg(DISTINCT i.id ORDER BY i.id)
    FROM public.memberships m JOIN public.institutions i ON i.id=m.institution_id AND i.status='active'
    JOIN business.master_effective_institution_modules e ON e.institution_id=i.id AND e.enabled
    JOIN public.modules mo ON mo.id=e.module_id AND mo.code='service-desk' AND mo.status='available'
    JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.user_id=m.user_id AND up.module_id=mo.id AND up.enabled
    WHERE m.user_id=p_user AND m.active
      AND (i.parent_institution_id IS NULL OR EXISTS(
       SELECT 1 FROM public.institutions parent JOIN business.master_effective_institution_modules pe ON pe.institution_id=parent.id AND pe.module_id=mo.id AND pe.enabled
       WHERE parent.id=i.parent_institution_id AND parent.status='active'))
   ),'[]'::jsonb)
 ) END
$$;
REVOKE ALL ON FUNCTION anna_sd_bridge.context_v1(uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA anna_sd_bridge TO anna_sd_portal_reader;
GRANT EXECUTE ON FUNCTION anna_sd_bridge.context_v1(uuid) TO anna_sd_portal_reader;
