-- Machine-only institutional release check. No identities or records returned.
BEGIN;
CREATE OR REPLACE FUNCTION anna_inventory_authority.device_org_allowed_v1(p_org uuid,p_source text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 WITH RECURSIVE chain AS (
 SELECT i.id,i.parent_institution_id,i.status,ARRAY[i.id] visited,false cycle FROM public.institutions i WHERE i.id=p_org
 UNION ALL SELECT p.id,p.parent_institution_id,p.status,c.visited||p.id,p.id=ANY(c.visited)
 FROM chain c JOIN public.institutions p ON p.id=c.parent_institution_id WHERE NOT c.cycle AND cardinality(c.visited)<64
 ), required(code) AS (
 SELECT 'inventario'::text UNION ALL SELECT 'labmanager' WHERE p_source='infra-rc8'
 )
 SELECT p_source IN ('portable-windows','infra-rc8') AND EXISTS(SELECT 1 FROM chain)
 AND NOT EXISTS(SELECT 1 FROM chain c WHERE c.status IS DISTINCT FROM 'active' OR c.cycle
 OR (c.parent_institution_id IS NOT NULL AND (cardinality(c.visited)>=64 OR NOT EXISTS(SELECT 1 FROM public.institutions p WHERE p.id=c.parent_institution_id)))
 OR EXISTS(SELECT 1 FROM required r WHERE NOT EXISTS(
 SELECT 1 FROM public.modules m JOIN business.master_effective_institution_modules im ON im.module_id=m.id
 WHERE m.code=r.code AND m.status='available' AND im.institution_id=c.id AND im.enabled IS TRUE)))
$fn$;
REVOKE ALL ON FUNCTION anna_inventory_authority.device_org_allowed_v1(uuid,text) FROM PUBLIC;
-- Existing isolated central reader only.
COMMIT;
