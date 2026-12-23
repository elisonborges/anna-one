-- Run in the CENTRAL Portal database, not in the reception database.
INSERT INTO public.modules(code,name,status) VALUES('anna-recepcao','AnnA Recepção','available') ON CONFLICT(code) DO NOTHING;
CREATE SCHEMA IF NOT EXISTS anna_reception_authority;
REVOKE ALL ON SCHEMA anna_reception_authority FROM PUBLIC;
CREATE OR REPLACE FUNCTION anna_reception_authority.context_v1(p_user uuid,p_org uuid DEFAULT NULL)
RETURNS TABLE(organization_id uuid,organization_name text,central_role text,user_name text,is_master boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 WITH RECURSIVE verified AS (
  SELECT u.id,u.name,EXISTS(SELECT 1 FROM public.platform_admins a WHERE a.user_id=u.id) master
  FROM neon_auth."user" u WHERE u.id=p_user AND u."emailVerified" IS TRUE AND COALESCE(u.banned,false)=false
 ), mod AS (SELECT id FROM public.modules WHERE code='anna-recepcao' AND status='available'), candidates AS (
  SELECT DISTINCT i.id,i.name,mb.role,mo.id module_id
  FROM verified v JOIN public.memberships mb ON mb.user_id=v.id AND mb.active
  JOIN public.institutions i ON i.id=mb.institution_id AND i.status='active'
  JOIN mod mo ON true JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.user_id=v.id AND up.module_id=mo.id AND up.enabled
  WHERE NOT v.master AND (p_org IS NULL OR i.id=p_org)
 ), chain AS (
 SELECT c.id root,c.module_id,i.id,i.parent_institution_id,i.status,ARRAY[i.id] visited,false cycle FROM candidates c JOIN public.institutions i ON i.id=c.id
 UNION ALL SELECT a.root,a.module_id,p.id,p.parent_institution_id,p.status,a.visited||p.id,p.id=ANY(a.visited)
 FROM chain a JOIN public.institutions p ON p.id=a.parent_institution_id WHERE NOT a.cycle AND cardinality(a.visited)<64
 )
 SELECT i.id,i.name,'master'::text,v.name,true FROM verified v JOIN public.institutions i ON i.status='active' AND (p_org IS NULL OR i.id=p_org) WHERE v.master
 UNION ALL
 SELECT c.id,c.name,c.role,v.name,false FROM candidates c CROSS JOIN verified v
 WHERE NOT EXISTS(SELECT 1 FROM chain a WHERE a.root=c.id AND (a.cycle OR a.status<>'active' OR NOT EXISTS(SELECT 1 FROM business.master_effective_institution_modules im WHERE im.institution_id=a.id AND im.module_id=a.module_id AND im.enabled) OR (a.parent_institution_id IS NOT NULL AND (cardinality(a.visited)>=64 OR NOT EXISTS(SELECT 1 FROM public.institutions p WHERE p.id=a.parent_institution_id)))))
 ORDER BY 2,1 LIMIT 100
$fn$;
CREATE OR REPLACE FUNCTION anna_reception_authority.staff_candidate_v1(p_actor uuid,p_org uuid,p_email text)
RETURNS TABLE(user_id uuid,user_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT u.id,u.name FROM neon_auth."user" u
 WHERE lower(u.email)=lower(p_email) AND EXISTS(SELECT 1 FROM anna_reception_authority.context_v1(p_actor,p_org) a WHERE a.central_role IN ('master','institution_admin'))
 AND EXISTS(SELECT 1 FROM anna_reception_authority.context_v1(u.id,p_org) t WHERE t.central_role NOT IN ('master','institution_admin'))
 LIMIT 1
$fn$;
REVOKE ALL ON FUNCTION anna_reception_authority.context_v1(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION anna_reception_authority.staff_candidate_v1(uuid,uuid,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA anna_reception_authority TO anna_reception_authority_runtime;
GRANT EXECUTE ON FUNCTION anna_reception_authority.context_v1(uuid,uuid),anna_reception_authority.staff_candidate_v1(uuid,uuid,text) TO anna_reception_authority_runtime;
