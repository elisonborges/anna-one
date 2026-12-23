-- Minimal directory of eligible central recipients: no email or credentials.
BEGIN;
CREATE FUNCTION anna_inventory_authority.custody_candidates_v1(p_org uuid,p_user uuid,p_query text)
RETURNS TABLE(user_id uuid,display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT DISTINCT u.id,left(btrim(u.name),160)
 FROM public.memberships m JOIN neon_auth."user" u ON u.id=m.user_id
 WHERE m.institution_id=p_org AND m.active AND (p_user IS NULL OR u.id=p_user)
 AND length(btrim(u.name)) BETWEEN 1 AND 160 AND u.name !~ '[[:cntrl:]]'
 AND (p_user IS NOT NULL OR (length(btrim(p_query)) BETWEEN 2 AND 100 AND strpos(lower(u.name),lower(btrim(p_query)))>0))
 AND EXISTS(SELECT 1 FROM anna_inventory_authority.context_v1(u.id,p_org))
 ORDER BY 2,1 LIMIT 30
$fn$;
REVOKE ALL ON FUNCTION anna_inventory_authority.custody_candidates_v1(uuid,uuid,text) FROM PUBLIC;
COMMIT;
