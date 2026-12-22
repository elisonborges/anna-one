-- v0.3.1: vínculos docentes por turma/disciplina, preservando registros anteriores.
CREATE TABLE IF NOT EXISTS anna_classroom.teacher_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 class_id uuid NOT NULL,
 teacher_id uuid NOT NULL REFERENCES public.app_users(id),
 subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 100),
 subject_key text GENERATED ALWAYS AS (lower(btrim(subject))) STORED,
 active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL,
 changed_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 changed_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(class_id,institution_id) REFERENCES anna_classroom.classes(id,institution_id) ON DELETE RESTRICT,
 UNIQUE(institution_id,class_id,teacher_id,subject_key),
 UNIQUE(id,institution_id,class_id)
);
CREATE INDEX IF NOT EXISTS classroom_teacher_scope ON anna_classroom.teacher_assignments(institution_id,teacher_id,class_id) WHERE active;
CREATE TABLE IF NOT EXISTS anna_classroom.teacher_assignment_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 assignment_id uuid NOT NULL REFERENCES anna_classroom.teacher_assignments(id) ON DELETE RESTRICT,
 institution_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('created','revoked','reactivated')),
 occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS classroom_assignment_history_scope ON anna_classroom.teacher_assignment_history(institution_id,occurred_at DESC);
ALTER TABLE anna_classroom.lessons ADD COLUMN IF NOT EXISTS teaching_assignment_id uuid;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='anna_classroom.lessons'::regclass AND conname='lesson_teacher_assignment_fk') THEN
  ALTER TABLE anna_classroom.lessons ADD CONSTRAINT lesson_teacher_assignment_fk
   FOREIGN KEY(teaching_assignment_id,institution_id,class_id) REFERENCES anna_classroom.teacher_assignments(id,institution_id,class_id) ON DELETE RESTRICT;
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS classroom_lesson_teacher_assignment ON anna_classroom.lessons(institution_id,teaching_assignment_id);

CREATE OR REPLACE FUNCTION anna_classroom.teacher_directory(p_actor uuid,p_institution uuid)
RETURNS TABLE(id uuid,display_name text,email text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT u.id,COALESCE(NULLIF(u.display_name,''),u.email),u.email
 FROM public.app_users u JOIN public.memberships m ON m.user_id=u.id AND m.institution_id=p_institution AND m.active AND m.role='teacher'
 WHERE anna_classroom.can_manage_institution(p_actor,p_institution)
 AND anna_classroom.central_module_role(u.id,p_institution,'turmas-e-alunos')='teacher'
 ORDER BY COALESCE(NULLIF(u.display_name,''),u.email),u.id
 LIMIT 1000
$$;

CREATE OR REPLACE FUNCTION anna_classroom.create_teacher_assignment(p_actor uuid,p_institution uuid,p_class uuid,p_teacher uuid,p_subject text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE result uuid;
BEGIN
 IF NOT anna_classroom.can_manage_institution(p_actor,p_institution)
 OR anna_classroom.central_module_role(p_teacher,p_institution,'turmas-e-alunos') IS DISTINCT FROM 'teacher'
 OR NOT EXISTS(SELECT 1 FROM public.app_users u WHERE u.id=p_teacher)
 OR NOT EXISTS(SELECT 1 FROM anna_classroom.classes c WHERE c.id=p_class AND c.institution_id=p_institution)
 OR p_subject IS NULL OR length(btrim(p_subject)) NOT BETWEEN 1 AND 100 THEN RETURN NULL; END IF;
 INSERT INTO anna_classroom.teacher_assignments(institution_id,class_id,teacher_id,subject,created_by,changed_by)
 VALUES(p_institution,p_class,p_teacher,btrim(p_subject),p_actor,p_actor)
 ON CONFLICT(institution_id,class_id,teacher_id,subject_key) DO NOTHING RETURNING id INTO result;
 IF result IS NOT NULL THEN
  INSERT INTO anna_classroom.teacher_assignment_history(assignment_id,institution_id,actor_id,action) VALUES(result,p_institution,p_actor,'created');
 END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION anna_classroom.change_teacher_assignment(p_actor uuid,p_institution uuid,p_assignment uuid,p_active boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE current_row anna_classroom.teacher_assignments%ROWTYPE;
BEGIN
 IF p_active IS NULL OR NOT anna_classroom.can_manage_institution(p_actor,p_institution) THEN RETURN false; END IF;
 SELECT * INTO current_row FROM anna_classroom.teacher_assignments a WHERE a.institution_id=p_institution AND a.id=p_assignment FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_active AND anna_classroom.central_module_role(current_row.teacher_id,p_institution,'turmas-e-alunos') IS DISTINCT FROM 'teacher' THEN RETURN false; END IF;
 IF current_row.active=p_active THEN RETURN true; END IF;
 UPDATE anna_classroom.teacher_assignments SET active=p_active,changed_by=p_actor,changed_at=clock_timestamp() WHERE id=p_assignment AND institution_id=p_institution;
 INSERT INTO anna_classroom.teacher_assignment_history(assignment_id,institution_id,actor_id,action)
 VALUES(p_assignment,p_institution,p_actor,CASE WHEN p_active THEN 'reactivated' ELSE 'revoked' END);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION anna_classroom.can_plan_lesson(p_actor uuid,p_institution uuid,p_class uuid,p_assignment uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT EXISTS(SELECT 1 FROM anna_classroom.classes c WHERE c.id=p_class AND c.institution_id=p_institution)
 AND ( (p_assignment IS NULL AND anna_classroom.can_manage_institution(p_actor,p_institution))
 OR EXISTS(SELECT 1 FROM anna_classroom.teacher_assignments a
 WHERE a.id=p_assignment AND a.institution_id=p_institution AND a.class_id=p_class AND a.active
 AND anna_classroom.central_module_role(a.teacher_id,p_institution,'turmas-e-alunos')='teacher'
 AND (anna_classroom.can_manage_institution(p_actor,p_institution) OR a.teacher_id=p_actor)) )
$$;

CREATE OR REPLACE FUNCTION anna_classroom.can_access_lesson(p_actor uuid,p_institution uuid,p_lesson uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT EXISTS(SELECT 1 FROM anna_classroom.lessons l
 WHERE l.id=p_lesson AND l.institution_id=p_institution
 AND (anna_classroom.can_manage_institution(p_actor,p_institution) OR
 anna_classroom.can_plan_lesson(p_actor,p_institution,l.class_id,l.teaching_assignment_id)))
$$;

REVOKE ALL ON TABLE anna_classroom.teacher_assignments,anna_classroom.teacher_assignment_history FROM PUBLIC,classroom_api_service;
GRANT SELECT ON TABLE anna_classroom.teacher_assignments,anna_classroom.teacher_assignment_history TO classroom_api_service;
REVOKE ALL ON FUNCTION anna_classroom.teacher_directory(uuid,uuid),anna_classroom.create_teacher_assignment(uuid,uuid,uuid,uuid,text),anna_classroom.change_teacher_assignment(uuid,uuid,uuid,boolean),anna_classroom.can_plan_lesson(uuid,uuid,uuid,uuid),anna_classroom.can_access_lesson(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_classroom.teacher_directory(uuid,uuid),anna_classroom.create_teacher_assignment(uuid,uuid,uuid,uuid,text),anna_classroom.change_teacher_assignment(uuid,uuid,uuid,boolean),anna_classroom.can_plan_lesson(uuid,uuid,uuid,uuid),anna_classroom.can_access_lesson(uuid,uuid,uuid) TO classroom_api_service;
