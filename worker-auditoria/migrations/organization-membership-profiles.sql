BEGIN;
CREATE TABLE public.organization_membership_profiles (
 institution_id uuid NOT NULL,
 user_id uuid NOT NULL,
 department text NOT NULL DEFAULT '' CHECK(length(department)<=120),
 job_title text NOT NULL DEFAULT '' CHECK(length(job_title)<=120),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_by uuid NOT NULL REFERENCES public.app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(institution_id,user_id),
 FOREIGN KEY(institution_id,user_id) REFERENCES public.memberships(institution_id,user_id) ON DELETE RESTRICT
);
CREATE TABLE public.organization_membership_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 user_id uuid NOT NULL REFERENCES public.app_users(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 action text NOT NULL CHECK(action IN ('profile_created','profile_updated','role_changed')),
 before_state jsonb NOT NULL,
 after_state jsonb NOT NULL,
 reason text NOT NULL CHECK(length(reason)<=300),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_membership_events_scope ON public.organization_membership_events(institution_id,user_id,created_at DESC);
ALTER TABLE public.organization_membership_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_membership_events ENABLE ROW LEVEL SECURITY;

-- Preserva os metadados da solicitação aceita. Não altera dados de outros vínculos.
CREATE FUNCTION public.organization_profile_from_invite() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE r public.organization_user_requests%ROWTYPE; p public.organization_membership_profiles%ROWTYPE;
BEGIN
 IF OLD.accepted_at IS NULL AND NEW.accepted_at IS NOT NULL AND NEW.accepted_by IS NOT NULL THEN
  SELECT * INTO r FROM public.organization_user_requests WHERE id=NEW.request_id AND status='accepted';
  IF NOT FOUND THEN RAISE EXCEPTION 'Accepted request missing'; END IF;
  INSERT INTO public.organization_membership_profiles(institution_id,user_id,department,job_title,updated_by)
  VALUES(r.institution_id,NEW.accepted_by,r.department,r.job_title,NEW.accepted_by)
  ON CONFLICT(institution_id,user_id) DO NOTHING RETURNING * INTO p;
  IF FOUND THEN
   INSERT INTO public.organization_membership_events(institution_id,user_id,actor_id,action,before_state,after_state,reason)
   VALUES(r.institution_id,NEW.accepted_by,NEW.accepted_by,'profile_created','{}'::jsonb,
     jsonb_build_object('role',r.requested_role,'department',p.department,'job_title',p.job_title,'revision',p.revision),'Aceite do convite profissional');
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER organization_profile_from_invite AFTER UPDATE OF accepted_at ON public.organization_user_invites
FOR EACH ROW EXECUTE FUNCTION public.organization_profile_from_invite();
-- Recupera metadados de eventuais convites aceitos antes da migração P4, sem sobrescrever perfis.
WITH recovered AS (
 INSERT INTO public.organization_membership_profiles(institution_id,user_id,department,job_title,updated_by)
 SELECT DISTINCT ON (r.institution_id,v.accepted_by) r.institution_id,v.accepted_by,r.department,r.job_title,v.accepted_by
 FROM public.organization_user_requests r JOIN public.organization_user_invites v ON v.request_id=r.id
 JOIN public.memberships m ON m.institution_id=r.institution_id AND m.user_id=v.accepted_by
 WHERE r.status='accepted' AND v.accepted_at IS NOT NULL
 ORDER BY r.institution_id,v.accepted_by,v.accepted_at DESC,r.id
 ON CONFLICT(institution_id,user_id) DO NOTHING RETURNING *
)
INSERT INTO public.organization_membership_events(institution_id,user_id,actor_id,action,before_state,after_state,reason)
SELECT p.institution_id,p.user_id,p.updated_by,'profile_created','{}'::jsonb,
 jsonb_build_object('role',m.role,'department',p.department,'job_title',p.job_title,'revision',p.revision),'Recuperação de dados do convite aceito'
FROM recovered p JOIN public.memberships m ON m.institution_id=p.institution_id AND m.user_id=p.user_id;


-- Edição limitada aos perfis operacionais. Não promove administradores, não revoga
-- nem concede permissões e não move usuários entre organizações.
CREATE FUNCTION public.organization_membership_edit(p_institution uuid,p_actor uuid,p_user uuid,p_expected_role text,p_revision integer,p_role text,p_department text,p_job_title text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE m public.memberships%ROWTYPE; p public.organization_membership_profiles%ROWTYPE; old_state jsonb; new_state jsonb; old_revision integer; changing_role boolean;
BEGIN
 IF p_role IS NULL OR p_role NOT IN ('teacher','manager','technician') OR p_expected_role IS NULL OR p_revision IS NULL OR p_revision<0
 OR p_department IS NULL OR length(p_department)>120 OR p_job_title IS NULL OR length(p_job_title)>120
 OR p_reason IS NULL OR length(trim(p_reason))<3 OR length(p_reason)>300 THEN RETURN jsonb_build_object('error','invalid'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.institutions i LEFT JOIN public.institutions parent ON parent.id=i.parent_institution_id
 WHERE i.id=p_institution AND i.status='active' AND (parent.id IS NULL OR parent.status='active')
 AND (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor)
 OR EXISTS(SELECT 1 FROM public.memberships a WHERE a.institution_id=i.id AND a.user_id=p_actor AND a.role='institution_admin' AND a.active)))
 THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 SELECT * INTO m FROM public.memberships WHERE institution_id=p_institution AND user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','unavailable'); END IF;
 IF p_user=p_actor OR m.role='institution_admin' OR EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_user)
 THEN RETURN jsonb_build_object('error','protected'); END IF;
 IF NOT m.active THEN RETURN jsonb_build_object('error','inactive'); END IF;
 SELECT * INTO p FROM public.organization_membership_profiles WHERE institution_id=p_institution AND user_id=p_user FOR UPDATE;
 old_revision:=COALESCE(p.revision,0);
 IF m.role<>p_expected_role OR old_revision<>p_revision THEN RETURN jsonb_build_object('error','stale'); END IF;
 changing_role:=m.role<>p_role;
 IF changing_role THEN
  -- Bloqueia alterações simultâneas dos registros existentes; novos registros dependem da FK do vínculo.
  PERFORM 1 FROM public.user_module_permissions WHERE institution_id=p_institution AND user_id=p_user FOR UPDATE;
  PERFORM 1 FROM public.agenda_teaching_assignments WHERE institution_id=p_institution AND teacher_user_id=p_user FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.user_module_permissions WHERE institution_id=p_institution AND user_id=p_user AND enabled)
  THEN RETURN jsonb_build_object('error','module_permissions'); END IF;
  IF EXISTS(SELECT 1 FROM public.agenda_teaching_assignments WHERE institution_id=p_institution AND teacher_user_id=p_user AND active)
  THEN RETURN jsonb_build_object('error','teaching_assignments'); END IF;
 END IF;
 old_state:=jsonb_build_object('role',m.role,'department',COALESCE(p.department,''),'job_title',COALESCE(p.job_title,''),'revision',old_revision);
 IF NOT changing_role AND COALESCE(p.department,'')=p_department AND COALESCE(p.job_title,'')=p_job_title
 THEN RETURN jsonb_build_object('ok',true,'unchanged',true,'revision',old_revision); END IF;
 IF changing_role THEN UPDATE public.memberships SET role=p_role WHERE institution_id=p_institution AND user_id=p_user; END IF;
 INSERT INTO public.organization_membership_profiles(institution_id,user_id,department,job_title,revision,updated_by,updated_at)
 VALUES(p_institution,p_user,p_department,p_job_title,old_revision+1,p_actor,now())
 ON CONFLICT(institution_id,user_id) DO UPDATE SET department=excluded.department,job_title=excluded.job_title,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
 new_state:=jsonb_build_object('role',p_role,'department',p_department,'job_title',p_job_title,'revision',old_revision+1);
 INSERT INTO public.organization_membership_events(institution_id,user_id,actor_id,action,before_state,after_state,reason)
 VALUES(p_institution,p_user,p_actor,CASE WHEN changing_role THEN 'role_changed' WHEN old_revision=0 THEN 'profile_created' ELSE 'profile_updated' END,old_state,new_state,trim(p_reason));
 RETURN jsonb_build_object('ok',true,'revision',old_revision+1,'role_changed',changing_role);
END $$;
REVOKE ALL ON FUNCTION public.organization_profile_from_invite() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.organization_membership_edit(uuid,uuid,uuid,text,integer,text,text,text,text) FROM PUBLIC;
COMMIT;
