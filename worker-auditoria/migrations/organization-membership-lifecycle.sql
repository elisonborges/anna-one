BEGIN;
CREATE TABLE public.organization_membership_lifecycle (
 institution_id uuid NOT NULL,
 user_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('active','suspended','terminated')),
 revision integer NOT NULL CHECK(revision>0),
 updated_by uuid NOT NULL REFERENCES public.app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(institution_id,user_id),
 FOREIGN KEY(institution_id,user_id) REFERENCES public.memberships(institution_id,user_id) ON DELETE RESTRICT
);
CREATE TABLE public.organization_lifecycle_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 operation text NOT NULL CHECK(operation IN ('suspend','reactivate','terminate','reintegrate')),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 300),
 changed_count integer NOT NULL CHECK(changed_count BETWEEN 1 AND 500),
 changes jsonb NOT NULL CHECK(jsonb_typeof(changes)='array' AND jsonb_array_length(changes)=changed_count),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_lifecycle_batches_scope ON public.organization_lifecycle_batches(institution_id,created_at DESC);
ALTER TABLE public.organization_membership_lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_lifecycle_batches ENABLE ROW LEVEL SECURITY;

-- Managed inactive links cannot be silently reactivated by older flows.
CREATE FUNCTION public.organization_lifecycle_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.active IS DISTINCT FROM OLD.active AND EXISTS(
 SELECT 1 FROM public.organization_membership_lifecycle l WHERE l.institution_id=NEW.institution_id AND l.user_id=NEW.user_id AND (l.state='active') IS DISTINCT FROM NEW.active)
 THEN RAISE EXCEPTION 'Lifecycle transition required' USING ERRCODE='P7511'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER organization_lifecycle_guard BEFORE UPDATE OF active ON public.memberships
FOR EACH ROW EXECUTE FUNCTION public.organization_lifecycle_guard();

-- Legacy permission routes must not grant access to a managed inactive link.
CREATE FUNCTION public.organization_inactive_grant_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.enabled THEN
  PERFORM 1 FROM public.memberships WHERE institution_id=NEW.institution_id AND user_id=NEW.user_id FOR SHARE;
  IF EXISTS(SELECT 1 FROM public.organization_membership_lifecycle l WHERE l.institution_id=NEW.institution_id AND l.user_id=NEW.user_id AND l.state<>'active')
  THEN RAISE EXCEPTION 'Inactive membership' USING ERRCODE='P7511'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER organization_inactive_grant_guard BEFORE INSERT OR UPDATE OF enabled ON public.user_module_permissions
FOR EACH ROW EXECUTE FUNCTION public.organization_inactive_grant_guard();

CREATE FUNCTION public.organization_lifecycle_batch(p_institution uuid,p_actor uuid,p_users uuid[],p_operation text,p_apply boolean,p_expected jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE snapshot jsonb; n integer; target_state text; batch_id uuid; revoked_count integer; valid_count integer;
BEGIN
 IF p_users IS NULL OR p_apply IS NULL OR p_operation IS NULL OR p_operation NOT IN ('suspend','reactivate','terminate','reintegrate')
 OR cardinality(p_users) NOT BETWEEN 1 AND 500 OR EXISTS(SELECT 1 FROM unnest(p_users) x WHERE x IS NULL)
 OR cardinality(p_users)<>(SELECT count(DISTINCT x) FROM unnest(p_users) x)
 OR (p_apply AND (p_expected IS NULL OR jsonb_typeof(p_expected)<>'array' OR p_reason IS NULL OR length(trim(p_reason))<3 OR length(p_reason)>300))
 THEN RETURN jsonb_build_object('error','invalid'); END IF;
 n:=cardinality(p_users);
 target_state:=CASE p_operation WHEN 'suspend' THEN 'suspended' WHEN 'terminate' THEN 'terminated' ELSE 'active' END;
 PERFORM 1 FROM public.institutions WHERE id=p_institution OR id=(SELECT parent_institution_id FROM public.institutions WHERE id=p_institution) ORDER BY id FOR SHARE;
 IF NOT EXISTS(SELECT 1 FROM public.institutions i LEFT JOIN public.institutions p ON p.id=i.parent_institution_id WHERE i.id=p_institution AND i.status='active' AND (i.parent_institution_id IS NULL OR p.status='active')
 AND (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor) OR EXISTS(SELECT 1 FROM public.memberships a WHERE a.institution_id=i.id AND a.user_id=p_actor AND a.role='institution_admin' AND a.active)))
 THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 PERFORM 1 FROM public.memberships WHERE institution_id=p_institution AND (user_id=ANY(p_users) OR user_id=p_actor) ORDER BY user_id FOR UPDATE;
 IF NOT (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor) OR EXISTS(SELECT 1 FROM public.memberships WHERE institution_id=p_institution AND user_id=p_actor AND role='institution_admin' AND active))
 THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 IF (SELECT count(*) FROM public.memberships m WHERE m.institution_id=p_institution AND m.user_id=ANY(p_users) AND m.role IN ('teacher','manager','technician') AND m.user_id<>p_actor AND NOT EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=m.user_id))<>n
 THEN RETURN jsonb_build_object('error','targets'); END IF;
 PERFORM 1 FROM public.organization_membership_lifecycle WHERE institution_id=p_institution AND user_id=ANY(p_users) ORDER BY user_id FOR UPDATE;
 PERFORM 1 FROM public.user_module_permissions WHERE institution_id=p_institution AND user_id=ANY(p_users) ORDER BY user_id,module_id FOR UPDATE;
 SELECT jsonb_agg(jsonb_build_object('user_id',m.user_id,'role',m.role,'active',m.active,'state',CASE WHEN m.active THEN 'active' ELSE COALESCE(l.state,'inactive') END,'revision',COALESCE(l.revision,0),
  'permissions',COALESCE((SELECT jsonb_agg(jsonb_build_object('module_id',up.module_id,'updated_at',up.updated_at) ORDER BY up.module_id) FROM public.user_module_permissions up WHERE up.institution_id=m.institution_id AND up.user_id=m.user_id AND up.enabled),'[]'::jsonb),
  'assignments',(SELECT count(*) FROM public.agenda_teaching_assignments t WHERE t.institution_id=m.institution_id AND t.teacher_user_id=m.user_id AND t.active)) ORDER BY m.user_id)
 INTO snapshot FROM public.memberships m LEFT JOIN public.organization_membership_lifecycle l ON l.institution_id=m.institution_id AND l.user_id=m.user_id
 WHERE m.institution_id=p_institution AND m.user_id=ANY(p_users);
 SELECT count(*) INTO valid_count FROM jsonb_array_elements(snapshot) x WHERE
 (p_operation='suspend' AND x->>'state'='active') OR
 (p_operation='terminate' AND x->>'state' IN ('active','suspended','inactive')) OR
 (p_operation='reactivate' AND x->>'state' IN ('suspended','inactive')) OR
 (p_operation='reintegrate' AND x->>'state'='terminated');
 IF valid_count<>n THEN RETURN jsonb_build_object('error','transition'); END IF;
 SELECT COALESCE(sum(jsonb_array_length(x->'permissions')),0)::integer INTO revoked_count FROM jsonb_array_elements(snapshot) x;
 IF NOT p_apply THEN RETURN jsonb_build_object('ok',true,'snapshot',snapshot,'requested',n,'revoked_permissions',revoked_count,'target_state',target_state); END IF;
 IF snapshot IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('error','stale'); END IF;
 -- Every transition clears existing grants, even old grants on legacy inactive links.
 UPDATE public.user_module_permissions SET enabled=false,granted_by=p_actor,updated_at=now()
 WHERE institution_id=p_institution AND user_id=ANY(p_users) AND enabled;
 INSERT INTO public.organization_membership_lifecycle(institution_id,user_id,state,revision,updated_by)
 SELECT p_institution,(x->>'user_id')::uuid,target_state,(x->>'revision')::integer+1,p_actor FROM jsonb_array_elements(snapshot) x
 ON CONFLICT(institution_id,user_id) DO UPDATE SET state=excluded.state,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=now();
 UPDATE public.memberships SET active=(target_state='active') WHERE institution_id=p_institution AND user_id=ANY(p_users);
 INSERT INTO public.organization_lifecycle_batches(institution_id,actor_id,operation,reason,changed_count,changes)
 VALUES(p_institution,p_actor,p_operation,trim(p_reason),n,snapshot) RETURNING id INTO batch_id;
 RETURN jsonb_build_object('ok',true,'batch_id',batch_id,'changed',n,'revoked_permissions',revoked_count,'target_state',target_state);
END $$;
REVOKE ALL ON FUNCTION public.organization_lifecycle_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.organization_inactive_grant_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.organization_lifecycle_batch(uuid,uuid,uuid[],text,boolean,jsonb,text) FROM PUBLIC;
COMMIT;
