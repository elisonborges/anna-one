-- Central read-only Inventory authority, no grant changes and no auth credentials exposed.
BEGIN;
CREATE SCHEMA IF NOT EXISTS anna_inventory_authority;
REVOKE ALL ON SCHEMA anna_inventory_authority FROM PUBLIC;
CREATE OR REPLACE FUNCTION anna_inventory_authority.context_v1(p_user_id uuid,p_organization_id uuid DEFAULT NULL)
RETURNS TABLE(organization_id uuid,organization_name text,role text,can_write boolean,can_admin boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $fn$
 WITH RECURSIVE inventory_module AS (
  SELECT id FROM public.modules WHERE code='inventario' AND status='available'
 ), candidates AS (
  SELECT DISTINCT i.id,i.name,mb.role,mo.id module_id
  FROM public.memberships mb
  JOIN public.institutions i ON i.id=mb.institution_id
  JOIN inventory_module mo ON true
  JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.user_id=mb.user_id AND up.module_id=mo.id
  WHERE mb.user_id=p_user_id AND mb.active IS TRUE AND i.status='active' AND up.enabled IS TRUE
    AND mb.role IN ('institution_admin','manager','technician','teacher')
    AND (p_organization_id IS NULL OR i.id=p_organization_id)
    AND EXISTS(SELECT 1 FROM neon_auth."user" u WHERE u.id=p_user_id AND u."emailVerified" IS TRUE AND COALESCE(u.banned,false)=false)
 ), chain AS (
  SELECT c.id root,c.module_id,i.id,i.parent_institution_id,i.status,ARRAY[i.id] visited,false cycle
  FROM candidates c JOIN public.institutions i ON i.id=c.id
  UNION ALL
  SELECT a.root,a.module_id,p.id,p.parent_institution_id,p.status,a.visited||p.id,p.id=ANY(a.visited)
  FROM chain a JOIN public.institutions p ON p.id=a.parent_institution_id
  WHERE NOT a.cycle AND cardinality(a.visited)<64
 )
 SELECT c.id,c.name,
  CASE WHEN c.role='institution_admin' THEN 'institution_admin'
       WHEN c.role IN ('manager','technician') THEN 'operator' ELSE 'viewer' END,
  c.role IN ('institution_admin','manager','technician'),c.role='institution_admin'
 FROM candidates c
 WHERE NOT EXISTS(
  SELECT 1 FROM chain a WHERE a.root=c.id AND (
    a.cycle OR a.status<>'active' OR
    NOT EXISTS(SELECT 1 FROM business.master_effective_institution_modules im WHERE im.institution_id=a.id AND im.module_id=a.module_id AND im.enabled IS TRUE)
    OR (a.parent_institution_id IS NOT NULL AND (cardinality(a.visited)>=64 OR NOT EXISTS(SELECT 1 FROM public.institutions p WHERE p.id=a.parent_institution_id)))
  ))
 ORDER BY c.name,c.id
 LIMIT 100
$fn$;
REVOKE ALL ON FUNCTION anna_inventory_authority.context_v1(uuid,uuid) FROM PUBLIC;
-- Grant USAGE / EXECUTE only to the designated login after its provisioning and privilege audit.
COMMIT;
