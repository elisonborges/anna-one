BEGIN;
CREATE TABLE public.agenda_assignment_import_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 requested_count integer NOT NULL CHECK(requested_count BETWEEN 1 AND 500),
 created_count integer NOT NULL CHECK(created_count BETWEEN 1 AND requested_count),
 assignment_ids uuid[] NOT NULL CHECK(cardinality(assignment_ids)=created_count),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agenda_assignment_import_scope ON public.agenda_assignment_import_batches(institution_id,created_at DESC);
ALTER TABLE public.agenda_assignment_import_batches ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.agenda_assignment_import(p_institution uuid,p_actor uuid,p_rows jsonb,p_apply boolean,p_expected jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE snapshot jsonb; total integer; n_new integer; n_block integer; inserted uuid[]; batch_id uuid; mod uuid; yr integer;
BEGIN
 IF p_rows IS NULL OR jsonb_typeof(p_rows)<>'array' OR p_apply IS NULL THEN RETURN jsonb_build_object('error','invalid'); END IF;
 total:=jsonb_array_length(p_rows);
 IF total NOT BETWEEN 1 AND 500 OR (p_apply AND (p_expected IS NULL OR jsonb_typeof(p_expected)<>'array')) THEN RETURN jsonb_build_object('error','invalid'); END IF;
 PERFORM 1 FROM public.institutions WHERE id=p_institution OR id=(SELECT parent_institution_id FROM public.institutions WHERE id=p_institution) ORDER BY id FOR SHARE;
 SELECT module_id INTO mod FROM public.organization_permission_catalog(p_institution) WHERE code='agenda' AND can_grant;
 IF mod IS NULL THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 IF NOT (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor) OR EXISTS(
 SELECT 1 FROM public.memberships m WHERE m.institution_id=p_institution AND m.user_id=p_actor AND m.active AND m.role IN ('institution_admin','manager','coordinator','coordenacao','coordenador')
 AND (EXISTS(SELECT 1 FROM public.user_module_permissions up WHERE up.institution_id=m.institution_id AND up.user_id=m.user_id AND up.module_id=mod AND up.enabled)
 OR (m.role='institution_admin' AND NOT EXISTS(SELECT 1 FROM public.user_module_permissions up WHERE up.institution_id=m.institution_id AND up.user_id=m.user_id)))))
 THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 -- Lock current memberships and permissions, then serialize imports for each requested year.
 PERFORM 1 FROM public.memberships m JOIN public.app_users u ON u.id=m.user_id WHERE m.institution_id=p_institution AND
 (m.user_id=p_actor OR lower(trim(u.email)) IN (SELECT x->>'email' FROM jsonb_array_elements(p_rows) x)) ORDER BY m.user_id FOR UPDATE OF m;
 PERFORM 1 FROM public.user_module_permissions WHERE institution_id=p_institution AND module_id=mod ORDER BY user_id FOR UPDATE;
 IF NOT (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor) OR EXISTS(
 SELECT 1 FROM public.memberships m WHERE m.institution_id=p_institution AND m.user_id=p_actor AND m.active AND m.role IN ('institution_admin','manager','coordinator','coordenacao','coordenador')
 AND (EXISTS(SELECT 1 FROM public.user_module_permissions up WHERE up.institution_id=m.institution_id AND up.user_id=m.user_id AND up.module_id=mod AND up.enabled)
 OR (m.role='institution_admin' AND NOT EXISTS(SELECT 1 FROM public.user_module_permissions up WHERE up.institution_id=m.institution_id AND up.user_id=m.user_id)))))
 THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 FOR yr IN SELECT DISTINCT (x->>'academic_year')::integer FROM jsonb_array_elements(p_rows) x ORDER BY 1 LOOP
  IF yr NOT BETWEEN 2027 AND 2100 THEN RETURN jsonb_build_object('error','invalid'); END IF;
  PERFORM public.agenda_diary_year_lock(p_institution,yr);
 END LOOP;
 WITH input AS (SELECT * FROM jsonb_to_recordset(p_rows) AS r(line integer,email text,academic_year integer,grade text,classroom text,subject text)),
 resolved AS (
 SELECT r.*,u.user_id,u.display_name,u.n,u.eligible,
 a.assignment_id,a.n AS assignment_count,a.active
 FROM input r
 CROSS JOIN LATERAL (SELECT count(*) AS n,(array_agg(m.user_id ORDER BY m.user_id))[1] AS user_id,(array_agg(au.display_name ORDER BY m.user_id))[1] AS display_name,
 bool_and(m.active AND m.role='teacher' AND EXISTS(SELECT 1 FROM public.user_module_permissions up WHERE up.institution_id=m.institution_id AND up.user_id=m.user_id AND up.module_id=mod AND up.enabled)) AS eligible
 FROM public.memberships m JOIN public.app_users au ON au.id=m.user_id WHERE m.institution_id=p_institution AND lower(trim(au.email))=r.email) u
 CROSS JOIN LATERAL (SELECT count(*) AS n,(array_agg(t.id ORDER BY t.id))[1] AS assignment_id,bool_and(t.active) AS active FROM public.agenda_teaching_assignments t WHERE t.institution_id=p_institution AND t.teacher_user_id=u.user_id AND t.academic_year=r.academic_year AND lower(trim(t.grade))=lower(r.grade) AND lower(trim(t.classroom))=lower(r.classroom) AND lower(trim(t.subject))=lower(r.subject)) a
 )
 SELECT jsonb_agg(jsonb_build_object('line',line,'email',email,'academic_year',academic_year,'grade',grade,'classroom',classroom,'subject',subject,'teacher_id',CASE WHEN n=1 THEN user_id ELSE NULL END,'teacher_name',CASE WHEN n=1 THEN display_name ELSE NULL END,'assignment_id',assignment_id,
 'result',CASE WHEN n<>1 OR NOT COALESCE(eligible,false) THEN 'teacher_unavailable' WHEN assignment_count>1 THEN 'ambiguous' WHEN assignment_count=1 AND NOT active THEN 'inactive' WHEN assignment_count=1 THEN 'existing' ELSE 'new' END) ORDER BY line) INTO snapshot FROM resolved;
 SELECT count(*) FILTER(WHERE x->>'result'='new'),count(*) FILTER(WHERE x->>'result' NOT IN ('new','existing')) INTO n_new,n_block FROM jsonb_array_elements(snapshot) x;
 IF NOT p_apply THEN RETURN jsonb_build_object('ok',true,'rows',snapshot,'requested',total,'new_count',n_new,'existing_count',total-n_new-n_block,'blocked_count',n_block); END IF;
 IF snapshot IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('error','stale'); END IF;
 IF n_block>0 THEN RETURN jsonb_build_object('error','blocked'); END IF;
 IF n_new=0 THEN RETURN jsonb_build_object('ok',true,'created',0,'skipped',total); END IF;
 WITH created AS (
 INSERT INTO public.agenda_teaching_assignments(institution_id,teacher_user_id,academic_year,grade,classroom,subject)
 SELECT p_institution,(x->>'teacher_id')::uuid,(x->>'academic_year')::integer,x->>'grade',x->>'classroom',x->>'subject' FROM jsonb_array_elements(snapshot) x WHERE x->>'result'='new'
 ON CONFLICT(institution_id,teacher_user_id,academic_year,grade,classroom,subject) DO NOTHING RETURNING id)
 SELECT array_agg(id ORDER BY id) INTO inserted FROM created;
 IF COALESCE(cardinality(inserted),0)<>n_new THEN RAISE EXCEPTION 'Assignment import conflict' USING ERRCODE='P7512'; END IF;
 INSERT INTO public.agenda_assignment_import_batches(institution_id,actor_id,requested_count,created_count,assignment_ids) VALUES(p_institution,p_actor,total,n_new,inserted) RETURNING id INTO batch_id;
 RETURN jsonb_build_object('ok',true,'created',n_new,'skipped',total-n_new,'batch_id',batch_id);
END $$;
REVOKE ALL ON FUNCTION public.agenda_assignment_import(uuid,uuid,jsonb,boolean,jsonb) FROM PUBLIC;
COMMIT;
