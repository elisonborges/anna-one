BEGIN;
CREATE TABLE public.organization_permission_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 enabled boolean NOT NULL,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 requested_count integer NOT NULL CHECK(requested_count BETWEEN 1 AND 500),
 changed_count integer NOT NULL CHECK(changed_count BETWEEN 1 AND requested_count),
 changes jsonb NOT NULL CHECK(jsonb_typeof(changes)='array' AND jsonb_array_length(changes)=changed_count),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_permission_batches_scope ON public.organization_permission_batches(institution_id,created_at DESC);
ALTER TABLE public.organization_permission_batches ENABLE ROW LEVEL SECURITY;

-- Same entitlement source as the existing individual-permission route and portal.
-- Agenda additionally requires the manual institution flags used by its data API.
CREATE FUNCTION public.organization_permission_catalog(p_institution uuid)
RETURNS TABLE(module_id uuid,code text,name text,status text,can_grant boolean,supported boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT md.id,md.code,md.name,md.status,
 (md.code<>'service-desk' AND md.status='available' AND i.status='active'
 AND EXISTS(SELECT 1 FROM business.master_effective_institution_modules im WHERE im.institution_id=i.id AND im.module_id=md.id AND im.enabled)
 AND (i.parent_institution_id IS NULL OR (parent.status='active' AND EXISTS(SELECT 1 FROM business.master_effective_institution_modules im WHERE im.institution_id=parent.id AND im.module_id=md.id AND im.enabled)))
 AND (md.code<>'agenda' OR (EXISTS(SELECT 1 FROM public.institution_modules im WHERE im.institution_id=i.id AND im.module_id=md.id AND im.enabled)
 AND (i.parent_institution_id IS NULL OR EXISTS(SELECT 1 FROM public.institution_modules im WHERE im.institution_id=parent.id AND im.module_id=md.id AND im.enabled))))) AS can_grant,
 md.code<>'service-desk' AS supported
 FROM public.modules md CROSS JOIN public.institutions i LEFT JOIN public.institutions parent ON parent.id=i.parent_institution_id
 WHERE i.id=p_institution
$$;

CREATE FUNCTION public.organization_permission_batch(p_institution uuid,p_actor uuid,p_users uuid[],p_modules uuid[],p_enabled boolean,p_apply boolean,p_expected jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE snapshot jsonb; changes jsonb; total integer; changed integer; batch_id uuid; authorized boolean;
BEGIN
 IF p_users IS NULL OR p_modules IS NULL OR p_enabled IS NULL OR p_apply IS NULL
 OR cardinality(p_users) NOT BETWEEN 1 AND 500 OR cardinality(p_modules) NOT BETWEEN 1 AND 10
 OR cardinality(p_users)*cardinality(p_modules)>500
 OR EXISTS(SELECT 1 FROM unnest(p_users) x WHERE x IS NULL) OR EXISTS(SELECT 1 FROM unnest(p_modules) x WHERE x IS NULL)
 OR cardinality(p_users)<>(SELECT count(DISTINCT x) FROM unnest(p_users) x)
 OR cardinality(p_modules)<>(SELECT count(DISTINCT x) FROM unnest(p_modules) x)
 OR (p_apply AND (p_expected IS NULL OR jsonb_typeof(p_expected)<>'array' OR p_reason IS NULL OR length(trim(p_reason))<3 OR length(p_reason)>300))
 THEN RETURN jsonb_build_object('error','invalid'); END IF;
 total:=cardinality(p_users)*cardinality(p_modules);
 -- Keep organization status and membership state stable during this operation.
 PERFORM 1 FROM public.institutions WHERE id=p_institution OR id=(SELECT parent_institution_id FROM public.institutions WHERE id=p_institution) ORDER BY id FOR SHARE;
 SELECT EXISTS(SELECT 1 FROM public.institutions i LEFT JOIN public.institutions parent ON parent.id=i.parent_institution_id
 WHERE i.id=p_institution AND i.status='active' AND (i.parent_institution_id IS NULL OR parent.status='active')
 AND (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor)
 OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=i.id AND m.user_id=p_actor AND m.role='institution_admin' AND m.active))) INTO authorized;
 IF NOT authorized THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 PERFORM 1 FROM public.memberships WHERE institution_id=p_institution AND (user_id=ANY(p_users) OR user_id=p_actor) ORDER BY user_id FOR UPDATE;
 IF NOT (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor) OR EXISTS(SELECT 1 FROM public.memberships WHERE institution_id=p_institution AND user_id=p_actor AND role='institution_admin' AND active))
 THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 IF (SELECT count(*) FROM public.memberships m WHERE m.institution_id=p_institution AND m.user_id=ANY(p_users) AND m.active AND m.role IN ('teacher','manager','technician') AND m.user_id<>p_actor AND NOT EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=m.user_id))<>cardinality(p_users)
 THEN RETURN jsonb_build_object('error','targets'); END IF;
 PERFORM 1 FROM public.modules WHERE id=ANY(p_modules) ORDER BY id FOR SHARE;
 IF (SELECT count(*) FROM public.organization_permission_catalog(p_institution) c WHERE c.module_id=ANY(p_modules) AND c.supported AND (NOT p_enabled OR c.can_grant))<>cardinality(p_modules)
 THEN RETURN jsonb_build_object('error','modules'); END IF;
 PERFORM 1 FROM public.user_module_permissions WHERE institution_id=p_institution AND user_id=ANY(p_users) AND module_id=ANY(p_modules) ORDER BY user_id,module_id FOR UPDATE;
 SELECT jsonb_agg(jsonb_build_object('user_id',m.user_id,'module_id',c.module_id,'role',m.role,'enabled',COALESCE(up.enabled,false),'updated_at',up.updated_at,'can_grant',c.can_grant) ORDER BY m.user_id,c.module_id)
 INTO snapshot
 FROM public.memberships m CROSS JOIN public.organization_permission_catalog(p_institution) c
 LEFT JOIN public.user_module_permissions up ON up.institution_id=p_institution AND up.user_id=m.user_id AND up.module_id=c.module_id
 WHERE m.institution_id=p_institution AND m.user_id=ANY(p_users) AND c.module_id=ANY(p_modules);
 SELECT COALESCE(jsonb_agg(x ORDER BY x->>'user_id',x->>'module_id'),'[]'::jsonb) INTO changes FROM jsonb_array_elements(snapshot) x WHERE (x->>'enabled')::boolean IS DISTINCT FROM p_enabled;
 changed:=jsonb_array_length(changes);
 IF NOT p_apply THEN RETURN jsonb_build_object('ok',true,'snapshot',snapshot,'requested',total,'changed',changed,'unchanged',total-changed); END IF;
 IF snapshot IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('error','stale'); END IF;
 IF changed=0 THEN RETURN jsonb_build_object('ok',true,'requested',total,'changed',0,'unchanged',total); END IF;
 INSERT INTO public.user_module_permissions(institution_id,user_id,module_id,enabled,granted_by,updated_at)
 SELECT p_institution,(x->>'user_id')::uuid,(x->>'module_id')::uuid,p_enabled,p_actor,now() FROM jsonb_array_elements(changes) x
 ON CONFLICT(institution_id,user_id,module_id) DO UPDATE SET enabled=excluded.enabled,granted_by=excluded.granted_by,updated_at=excluded.updated_at;
 INSERT INTO public.organization_permission_batches(institution_id,actor_id,enabled,reason,requested_count,changed_count,changes)
 VALUES(p_institution,p_actor,p_enabled,trim(p_reason),total,changed,changes) RETURNING id INTO batch_id;
 RETURN jsonb_build_object('ok',true,'batch_id',batch_id,'requested',total,'changed',changed,'unchanged',total-changed);
END $$;
REVOKE ALL ON FUNCTION public.organization_permission_catalog(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.organization_permission_batch(uuid,uuid,uuid[],uuid[],boolean,boolean,jsonb,text) FROM PUBLIC;
COMMIT;
