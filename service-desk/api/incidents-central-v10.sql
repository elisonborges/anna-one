-- No new grants. Check currently effective Service Desk and source-module releases.
CREATE FUNCTION anna_sd_bridge.incident_source_allowed_v10(p_org uuid,p_source text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,business,pg_temp
AS $$ SELECT EXISTS(
 SELECT 1 FROM public.institutions i WHERE i.id=p_org AND i.status='active' AND p_source IN ('display','infra')
 AND NOT EXISTS(SELECT 1 FROM (VALUES ('service-desk'),(CASE p_source WHEN 'display' THEN 'anna-display' ELSE 'labmanager' END)) required(code)
 WHERE NOT EXISTS(SELECT 1 FROM public.modules m JOIN business.master_effective_institution_modules e ON e.module_id=m.id AND e.enabled AND e.institution_id=i.id
 WHERE m.code=required.code AND m.status='available' AND (i.parent_institution_id IS NULL OR EXISTS(SELECT 1 FROM public.institutions parent JOIN business.master_effective_institution_modules pe ON pe.institution_id=parent.id AND pe.module_id=m.id AND pe.enabled WHERE parent.id=i.parent_institution_id AND parent.status='active'))))
) $$;
REVOKE ALL ON FUNCTION anna_sd_bridge.incident_source_allowed_v10(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd_bridge.incident_source_allowed_v10(uuid,text) TO anna_sd_portal_reader;
