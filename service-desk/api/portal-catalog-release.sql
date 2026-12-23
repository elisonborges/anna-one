-- Remove only the historic Service Desk exception from the existing grant catalogue.
CREATE OR REPLACE FUNCTION public.organization_permission_catalog(p_institution uuid)
 RETURNS TABLE(module_id uuid, code text, name text, status text, can_grant boolean, supported boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 SELECT md.id,md.code,md.name,md.status,
 (md.status='available' AND i.status='active'
 AND EXISTS(SELECT 1 FROM business.master_effective_institution_modules im WHERE im.institution_id=i.id AND im.module_id=md.id AND im.enabled)
 AND (i.parent_institution_id IS NULL OR (parent.status='active' AND EXISTS(SELECT 1 FROM business.master_effective_institution_modules im WHERE im.institution_id=parent.id AND im.module_id=md.id AND im.enabled)))
 AND (md.code<>'agenda' OR (EXISTS(SELECT 1 FROM public.institution_modules im WHERE im.institution_id=i.id AND im.module_id=md.id AND im.enabled)
 AND (i.parent_institution_id IS NULL OR EXISTS(SELECT 1 FROM public.institution_modules im WHERE im.institution_id=parent.id AND im.module_id=md.id AND im.enabled))))) AS can_grant,
 true AS supported
 FROM public.modules md CROSS JOIN public.institutions i LEFT JOIN public.institutions parent ON parent.id=i.parent_institution_id
 WHERE i.id=p_institution
$function$
;
