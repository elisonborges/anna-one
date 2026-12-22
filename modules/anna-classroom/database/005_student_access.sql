-- v0.3.2: estudante vinculado a uma identidade central e matrícula, sem cadastro paralelo.
-- A conta central de acesso restrito (role technician no Portal atual) não é,
-- por si só, estudante: exige concessão individual e um vínculo explícito.
CREATE TABLE IF NOT EXISTS anna_classroom.student_accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 student_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES public.app_users(id),
 active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL,
 changed_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 changed_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(student_id,institution_id) REFERENCES anna_classroom.students(id,institution_id) ON DELETE RESTRICT,
 UNIQUE(id,institution_id,student_id), UNIQUE(institution_id,student_id,user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS classroom_active_student_account ON anna_classroom.student_accounts(institution_id,student_id) WHERE active;
CREATE UNIQUE INDEX IF NOT EXISTS classroom_active_portal_student ON anna_classroom.student_accounts(institution_id,user_id) WHERE active;
CREATE TABLE IF NOT EXISTS anna_classroom.student_account_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 link_id uuid NOT NULL REFERENCES anna_classroom.student_accounts(id) ON DELETE RESTRICT,
 institution_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('created','revoked','reactivated')),
 occurred_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE anna_classroom.assignments ADD COLUMN IF NOT EXISTS student_visible boolean NOT NULL DEFAULT false;
ALTER TABLE anna_classroom.assignments ADD COLUMN IF NOT EXISTS published_at timestamptz;
CREATE TABLE IF NOT EXISTS anna_classroom.activity_publication_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 institution_id uuid NOT NULL,
 assignment_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('published','withdrawn')),
 occurred_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(assignment_id,institution_id) REFERENCES anna_classroom.assignments(id,institution_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS classroom_visible_assignments ON anna_classroom.assignments(institution_id,lesson_id) WHERE student_visible;
ALTER TABLE anna_classroom.submissions ADD COLUMN IF NOT EXISTS submitted_by uuid;
ALTER TABLE anna_classroom.submissions ADD COLUMN IF NOT EXISTS student_account_id uuid;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='anna_classroom.submissions'::regclass AND conname='submission_student_account_fk') THEN
  ALTER TABLE anna_classroom.submissions ADD CONSTRAINT submission_student_account_fk FOREIGN KEY(student_account_id,institution_id,student_id)
   REFERENCES anna_classroom.student_accounts(id,institution_id,student_id) ON DELETE RESTRICT;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION anna_classroom.student_eligible(p_user uuid,p_institution uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT EXISTS(
 SELECT 1 FROM public.institutions i
 JOIN public.memberships m ON m.institution_id=i.id AND m.user_id=p_user AND m.active AND m.role='technician'
 JOIN public.app_users u ON u.id=m.user_id
 JOIN neon_auth."user" na ON na.id=u.id AND na."emailVerified" IS TRUE AND NOT COALESCE(na.banned,false)
 JOIN public.modules mo ON mo.code='turmas-e-alunos' AND mo.status='available'
 JOIN business.master_effective_institution_modules em ON em.institution_id=i.id AND em.module_id=mo.id AND em.enabled
 JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.user_id=p_user AND up.module_id=mo.id AND up.enabled
 WHERE i.id=p_institution AND i.status='active'
 AND NOT EXISTS(SELECT 1 FROM public.platform_admins p WHERE p.user_id=p_user)
 AND (i.parent_institution_id IS NULL OR EXISTS(
  SELECT 1 FROM public.institutions p JOIN business.master_effective_institution_modules pm ON pm.institution_id=p.id AND pm.module_id=mo.id AND pm.enabled
  WHERE p.id=i.parent_institution_id AND p.status='active')))
$$;

CREATE OR REPLACE FUNCTION anna_classroom.current_student(p_user uuid,p_institution uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT sa.student_id FROM anna_classroom.student_accounts sa
 WHERE sa.institution_id=p_institution AND sa.user_id=p_user AND sa.active
 AND anna_classroom.student_eligible(p_user,p_institution)
 AND EXISTS(SELECT 1 FROM anna_classroom.enrollments e WHERE e.institution_id=p_institution AND e.student_id=sa.student_id)
 LIMIT 1
$$;
CREATE OR REPLACE FUNCTION anna_classroom.authorized_institution(p_user uuid)
RETURNS TABLE(id uuid,name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT i.id,i.name FROM public.institutions i
 WHERE anna_classroom.can_author_eduplay(p_user,i.id) OR anna_classroom.current_student(p_user,i.id) IS NOT NULL
 ORDER BY i.name,i.id
$$;

CREATE OR REPLACE FUNCTION anna_classroom.student_directory(p_actor uuid,p_institution uuid)
RETURNS TABLE(id uuid,display_name text,email text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT u.id,COALESCE(NULLIF(u.display_name,''),u.email),u.email FROM public.app_users u
 JOIN public.memberships m ON m.user_id=u.id AND m.institution_id=p_institution AND m.active AND m.role='technician'
 WHERE anna_classroom.can_manage_institution(p_actor,p_institution) AND anna_classroom.student_eligible(u.id,p_institution)
 ORDER BY COALESCE(NULLIF(u.display_name,''),u.email),u.id LIMIT 1000
$$;

CREATE OR REPLACE FUNCTION anna_classroom.create_student_account(p_actor uuid,p_institution uuid,p_student uuid,p_user uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE result uuid;
BEGIN
 IF NOT anna_classroom.can_manage_institution(p_actor,p_institution) OR NOT anna_classroom.student_eligible(p_user,p_institution)
 OR NOT EXISTS(SELECT 1 FROM anna_classroom.enrollments e WHERE e.institution_id=p_institution AND e.student_id=p_student) THEN RETURN NULL; END IF;
 INSERT INTO anna_classroom.student_accounts(institution_id,student_id,user_id,created_by,changed_by)
 VALUES(p_institution,p_student,p_user,p_actor,p_actor) ON CONFLICT DO NOTHING RETURNING id INTO result;
 IF result IS NOT NULL THEN
  INSERT INTO anna_classroom.student_account_history(link_id,institution_id,actor_id,action) VALUES(result,p_institution,p_actor,'created');
 END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION anna_classroom.change_student_account(p_actor uuid,p_institution uuid,p_link uuid,p_active boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE prior anna_classroom.student_accounts%ROWTYPE;
BEGIN
 IF p_active IS NULL OR NOT anna_classroom.can_manage_institution(p_actor,p_institution) THEN RETURN false; END IF;
 SELECT * INTO prior FROM anna_classroom.student_accounts sa WHERE sa.id=p_link AND sa.institution_id=p_institution FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_active AND (NOT anna_classroom.student_eligible(prior.user_id,p_institution) OR NOT EXISTS(
  SELECT 1 FROM anna_classroom.enrollments e WHERE e.institution_id=p_institution AND e.student_id=prior.student_id)) THEN RETURN false; END IF;
 IF prior.active=p_active THEN RETURN true; END IF;
 BEGIN
  UPDATE anna_classroom.student_accounts SET active=p_active,changed_by=p_actor,changed_at=clock_timestamp() WHERE id=p_link AND institution_id=p_institution;
 EXCEPTION WHEN unique_violation THEN RETURN false;
 END;
 INSERT INTO anna_classroom.student_account_history(link_id,institution_id,actor_id,action) VALUES(p_link,p_institution,p_actor,CASE WHEN p_active THEN 'reactivated' ELSE 'revoked' END);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION anna_classroom.set_activity_visibility(p_actor uuid,p_institution uuid,p_assignment uuid,p_visible boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE current_value boolean;
BEGIN
 IF p_visible IS NULL OR NOT anna_classroom.can_manage_institution(p_actor,p_institution) THEN RETURN false; END IF;
 SELECT student_visible INTO current_value FROM anna_classroom.assignments WHERE id=p_assignment AND institution_id=p_institution FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF current_value=p_visible THEN RETURN true; END IF;
 UPDATE anna_classroom.assignments SET student_visible=p_visible,published_at=CASE WHEN p_visible THEN clock_timestamp() ELSE published_at END
 WHERE id=p_assignment AND institution_id=p_institution;
 INSERT INTO anna_classroom.activity_publication_history(institution_id,assignment_id,actor_id,action)
 VALUES(p_institution,p_assignment,p_actor,CASE WHEN p_visible THEN 'published' ELSE 'withdrawn' END);
 RETURN true;
END $$;

-- Projection intentionally reconstructs each question; never return the quiz or answer key.
CREATE OR REPLACE FUNCTION anna_classroom.student_activities(p_actor uuid,p_institution uuid)
RETURNS TABLE(id uuid,title text,instructions text,due_at timestamptz,class_name text,subject text,resource_source text,resource_url text,questions jsonb,submitted_at timestamptz,grade numeric,feedback text,can_submit boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT a.id,a.title,a.instructions,a.due_at,c.name,ta.subject,a.resource_source,a.resource_url,
 CASE WHEN a.eduplay_quiz IS NULL THEN NULL ELSE
  (SELECT jsonb_agg(jsonb_build_object('prompt',q.value->>'prompt','type',q.value->>'type','options',q.value->'options') ORDER BY q.ordinality)
   FROM jsonb_array_elements(a.eduplay_quiz->'questions') WITH ORDINALITY q(value,ordinality)) END,
 s.submitted_at,s.grade,s.feedback,(s.id IS NULL AND (a.due_at IS NULL OR a.due_at>=now()))
 FROM anna_classroom.enrollments e
 JOIN anna_classroom.classes c ON c.id=e.class_id AND c.institution_id=e.institution_id
 JOIN anna_classroom.lessons l ON l.class_id=c.id AND l.institution_id=c.institution_id
 JOIN anna_classroom.assignments a ON a.lesson_id=l.id AND a.institution_id=l.institution_id AND a.student_visible
 LEFT JOIN anna_classroom.teacher_assignments ta ON ta.id=l.teaching_assignment_id AND ta.institution_id=l.institution_id
 LEFT JOIN anna_classroom.submissions s ON s.assignment_id=a.id AND s.institution_id=e.institution_id AND s.student_id=e.student_id
 WHERE e.institution_id=p_institution AND e.student_id=anna_classroom.current_student(p_actor,p_institution)
 ORDER BY a.due_at NULLS LAST,a.created_at DESC,a.id LIMIT 200
$$;

CREATE OR REPLACE FUNCTION anna_classroom.submit_student_activity(p_actor uuid,p_institution uuid,p_assignment uuid,p_answer text,p_quiz_answers integer[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE account anna_classroom.student_accounts%ROWTYPE; quiz jsonb; due timestamptz; answer_text text; result uuid; n integer;
BEGIN
 SELECT * INTO account FROM anna_classroom.student_accounts sa WHERE sa.institution_id=p_institution AND sa.user_id=p_actor AND sa.active
 AND sa.student_id=anna_classroom.current_student(p_actor,p_institution) FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT a.eduplay_quiz,a.due_at INTO quiz,due FROM anna_classroom.assignments a
 JOIN anna_classroom.lessons l ON l.id=a.lesson_id AND l.institution_id=a.institution_id
 JOIN anna_classroom.enrollments e ON e.institution_id=l.institution_id AND e.class_id=l.class_id AND e.student_id=account.student_id
 WHERE a.id=p_assignment AND a.institution_id=p_institution AND a.student_visible FOR SHARE OF a,e;
 IF NOT FOUND OR (due IS NOT NULL AND due<clock_timestamp()) THEN RETURN NULL; END IF;
 IF quiz IS NULL THEN
  IF p_quiz_answers IS NOT NULL OR p_answer IS NULL OR length(btrim(p_answer)) NOT BETWEEN 1 AND 4000 THEN RETURN NULL; END IF;
  answer_text=btrim(p_answer);
 ELSE
  IF p_answer IS NOT NULL OR p_quiz_answers IS NULL OR jsonb_typeof(quiz->'questions') IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
  n=jsonb_array_length(quiz->'questions');
  IF n NOT BETWEEN 1 AND 20 OR array_length(p_quiz_answers,1) IS DISTINCT FROM n OR EXISTS(
   SELECT 1 FROM jsonb_array_elements(quiz->'questions') WITH ORDINALITY q(value,ordinality)
   WHERE p_quiz_answers[q.ordinality::integer] IS NULL OR p_quiz_answers[q.ordinality::integer]<0
   OR p_quiz_answers[q.ordinality::integer]>=jsonb_array_length(q.value->'options')) THEN RETURN NULL; END IF;
  answer_text=jsonb_build_object('format','anna-eduplay-response-v1','answers',to_jsonb(p_quiz_answers))::text;
 END IF;
 INSERT INTO anna_classroom.submissions(institution_id,assignment_id,student_id,answer,submitted_by,student_account_id)
 VALUES(p_institution,p_assignment,account.student_id,answer_text,p_actor,account.id)
 ON CONFLICT(assignment_id,student_id) DO NOTHING RETURNING id INTO result;
 RETURN result;
END $$;

REVOKE ALL ON TABLE anna_classroom.student_accounts,anna_classroom.student_account_history,anna_classroom.activity_publication_history FROM PUBLIC,classroom_api_service;
GRANT SELECT ON TABLE anna_classroom.student_accounts,anna_classroom.student_account_history,anna_classroom.activity_publication_history TO classroom_api_service;
REVOKE ALL ON FUNCTION anna_classroom.student_eligible(uuid,uuid),anna_classroom.current_student(uuid,uuid),anna_classroom.student_directory(uuid,uuid),anna_classroom.create_student_account(uuid,uuid,uuid,uuid),anna_classroom.change_student_account(uuid,uuid,uuid,boolean),anna_classroom.set_activity_visibility(uuid,uuid,uuid,boolean),anna_classroom.student_activities(uuid,uuid),anna_classroom.submit_student_activity(uuid,uuid,uuid,text,integer[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_classroom.current_student(uuid,uuid),anna_classroom.student_directory(uuid,uuid),anna_classroom.create_student_account(uuid,uuid,uuid,uuid),anna_classroom.change_student_account(uuid,uuid,uuid,boolean),anna_classroom.set_activity_visibility(uuid,uuid,uuid,boolean),anna_classroom.student_activities(uuid,uuid),anna_classroom.submit_student_activity(uuid,uuid,uuid,text,integer[]) TO classroom_api_service;
-- Publication and submissions are now exposed only through specific, audited functions.
-- Preserve staff read lists and ordinary activity-creation paths.
REVOKE INSERT,UPDATE,DELETE ON TABLE anna_classroom.assignments,anna_classroom.submissions FROM classroom_api_service;
GRANT SELECT ON TABLE anna_classroom.assignments,anna_classroom.submissions TO classroom_api_service;
GRANT INSERT(institution_id,lesson_id,title,instructions,due_at,created_by,eduplay_quiz,resource_source,resource_url) ON anna_classroom.assignments TO classroom_api_service;
