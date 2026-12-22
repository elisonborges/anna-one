-- Classroom v0.3.0: identity and permission source is the Portal AnnA One.
-- Additive replacement of the existing API contract; no school data or grants are modified.
CREATE OR REPLACE FUNCTION anna_classroom.central_module_role(p_user uuid,p_institution uuid,p_code text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM public.platform_admins p WHERE p.user_id=p_user) THEN 'master'
             ELSE (SELECT m.role FROM public.memberships m
               JOIN business.master_effective_institution_modules em ON em.institution_id=i.id AND em.module_id=mo.id AND em.enabled
               LEFT JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.module_id=mo.id AND up.user_id=p_user
               WHERE m.institution_id=i.id AND m.user_id=p_user AND m.active AND m.role IN ('institution_admin','teacher')
                 AND (i.parent_institution_id IS NULL OR EXISTS(
                   SELECT 1 FROM public.institutions parent JOIN business.master_effective_institution_modules pm
                   ON pm.institution_id=parent.id AND pm.module_id=mo.id AND pm.enabled
                   WHERE parent.id=i.parent_institution_id AND parent.status='active'))
                 AND (up.enabled IS TRUE OR (m.role='institution_admin' AND NOT EXISTS(
                   SELECT 1 FROM public.user_module_permissions p WHERE p.institution_id=i.id AND p.user_id=p_user)))
               LIMIT 1)
        END
 FROM public.institutions i JOIN public.modules mo ON mo.code=p_code AND mo.status='available'
 JOIN neon_auth."user" u ON u.id=p_user AND u."emailVerified" IS TRUE AND NOT COALESCE(u.banned,false)
 WHERE i.id=p_institution AND i.status='active'
 LIMIT 1
$$;
REVOKE ALL ON FUNCTION anna_classroom.central_module_role(uuid,uuid,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION anna_classroom.can_manage_institution(p_user uuid,p_institution uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT COALESCE(anna_classroom.central_module_role(p_user,p_institution,'turmas-e-alunos') IN ('master','institution_admin'),false) $$;

CREATE OR REPLACE FUNCTION anna_classroom.can_author_eduplay(p_user uuid,p_institution uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT COALESCE(anna_classroom.central_module_role(p_user,p_institution,'turmas-e-alunos') IN ('master','institution_admin','teacher'),false) $$;

CREATE OR REPLACE FUNCTION anna_classroom.authorized_institution(p_user uuid)
RETURNS TABLE(id uuid,name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT i.id,i.name FROM public.institutions i
 WHERE anna_classroom.can_author_eduplay(p_user,i.id) ORDER BY i.name,i.id $$;

CREATE OR REPLACE FUNCTION anna_classroom.can_link_source(p_user uuid,p_institution uuid,p_source text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT COALESCE(p_source IN ('labpc','projetos-escolares') AND
 anna_classroom.can_author_eduplay(p_user,p_institution) AND
 anna_classroom.central_module_role(p_user,p_institution,p_source) IS NOT NULL,false) $$;

REVOKE ALL ON FUNCTION anna_classroom.can_manage_institution(uuid,uuid),anna_classroom.can_author_eduplay(uuid,uuid),anna_classroom.authorized_institution(uuid),anna_classroom.can_link_source(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_classroom.can_manage_institution(uuid,uuid),anna_classroom.can_author_eduplay(uuid,uuid),anna_classroom.authorized_institution(uuid),anna_classroom.can_link_source(uuid,uuid,text) TO classroom_api_service;
