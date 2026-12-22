-- v0.3.3: rubricas, correção, revisão institucional, histórico e recibos privados.
CREATE UNIQUE INDEX IF NOT EXISTS classroom_submission_scope_key ON anna_classroom.submissions(id,institution_id);
CREATE TABLE IF NOT EXISTS anna_classroom.evaluation_rubrics (
 assignment_id uuid PRIMARY KEY,
 institution_id uuid NOT NULL,
 criteria jsonb NOT NULL CHECK(jsonb_typeof(criteria)='array'),
 changed_by uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(assignment_id,institution_id) REFERENCES anna_classroom.assignments(id,institution_id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS anna_classroom.rubric_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 institution_id uuid NOT NULL, assignment_id uuid NOT NULL, actor_id uuid NOT NULL,
 criteria jsonb NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(assignment_id,institution_id) REFERENCES anna_classroom.assignments(id,institution_id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS anna_classroom.evaluation_reviews (
 submission_id uuid PRIMARY KEY,
 institution_id uuid NOT NULL,
 criteria jsonb NOT NULL,
 scores numeric[] NOT NULL,
 grade numeric(5,2) NOT NULL CHECK(grade BETWEEN 0 AND 100),
 feedback text NOT NULL CHECK(length(btrim(feedback)) BETWEEN 1 AND 4000),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','pending_release','released')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 changed_by uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(submission_id,institution_id) REFERENCES anna_classroom.submissions(id,institution_id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS anna_classroom.evaluation_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 institution_id uuid NOT NULL, submission_id uuid NOT NULL,
 actor_id uuid NOT NULL, action text NOT NULL CHECK(action IN ('saved','submitted','released','returned','reopened')),
 version integer NOT NULL, snapshot jsonb NOT NULL, reason text,
 occurred_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(submission_id,institution_id) REFERENCES anna_classroom.submissions(id,institution_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS classroom_evaluation_history_scope ON anna_classroom.evaluation_history(institution_id,submission_id,version DESC);
CREATE INDEX IF NOT EXISTS classroom_evaluation_status ON anna_classroom.evaluation_reviews(institution_id,state,changed_at DESC);

CREATE OR REPLACE FUNCTION anna_classroom.valid_rubric(p_criteria jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=''
AS $$
DECLARE criterion jsonb; points numeric; total numeric:=0; labels text[]:=ARRAY[]::text[]; label text;
BEGIN
 IF jsonb_typeof(p_criteria) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(p_criteria) NOT BETWEEN 1 AND 10 THEN RETURN false; END IF;
 FOR criterion IN SELECT value FROM jsonb_array_elements(p_criteria) LOOP
  IF jsonb_typeof(criterion) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(criterion))<>2
   OR jsonb_typeof(criterion->'label') IS DISTINCT FROM 'string' OR jsonb_typeof(criterion->'max_points') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
  label=lower(btrim(criterion->>'label'));points=(criterion->>'max_points')::numeric;
  IF length(label) NOT BETWEEN 1 AND 120 OR label=ANY(labels) OR points NOT BETWEEN 1 AND 100 OR points<>trunc(points) THEN RETURN false; END IF;
  labels=array_append(labels,label);total=total+points;
 END LOOP;
 RETURN total=100;
END $$;

CREATE OR REPLACE FUNCTION anna_classroom.can_review_submission(p_actor uuid,p_institution uuid,p_submission uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT EXISTS(SELECT 1 FROM anna_classroom.submissions s JOIN anna_classroom.assignments a ON a.id=s.assignment_id AND a.institution_id=s.institution_id
 WHERE s.id=p_submission AND s.institution_id=p_institution AND anna_classroom.can_access_lesson(p_actor,p_institution,a.lesson_id))
$$;

CREATE OR REPLACE FUNCTION anna_classroom.set_evaluation_rubric(p_actor uuid,p_institution uuid,p_assignment uuid,p_criteria jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE prior jsonb;
BEGIN
 IF NOT anna_classroom.valid_rubric(p_criteria) THEN RETURN false; END IF;
 PERFORM 1 FROM anna_classroom.assignments a WHERE a.id=p_assignment AND a.institution_id=p_institution
 AND anna_classroom.can_access_lesson(p_actor,p_institution,a.lesson_id) FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT criteria INTO prior FROM anna_classroom.evaluation_rubrics WHERE assignment_id=p_assignment AND institution_id=p_institution;
 IF prior=p_criteria THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM anna_classroom.evaluation_reviews r JOIN anna_classroom.submissions s ON s.id=r.submission_id AND s.institution_id=r.institution_id
 WHERE s.assignment_id=p_assignment AND s.institution_id=p_institution) THEN RETURN false; END IF;
 INSERT INTO anna_classroom.evaluation_rubrics(assignment_id,institution_id,criteria,changed_by)
 VALUES(p_assignment,p_institution,p_criteria,p_actor)
 ON CONFLICT(assignment_id) DO UPDATE SET criteria=excluded.criteria,changed_by=excluded.changed_by,changed_at=clock_timestamp();
 INSERT INTO anna_classroom.rubric_history(institution_id,assignment_id,actor_id,criteria) VALUES(p_institution,p_assignment,p_actor,p_criteria);
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION anna_classroom.save_evaluation(p_actor uuid,p_institution uuid,p_submission uuid,p_scores numeric[],p_feedback text,p_expected integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE prior anna_classroom.evaluation_reviews%ROWTYPE; criteria_value jsonb; assignment_value uuid; n integer; total numeric; row_version integer; saved anna_classroom.evaluation_reviews%ROWTYPE; official_grade numeric; official_feedback text;
BEGIN
 IF p_expected IS NULL OR p_expected<0 OR p_feedback IS NULL OR length(btrim(p_feedback)) NOT BETWEEN 1 AND 4000 OR p_scores IS NULL OR array_ndims(p_scores) IS DISTINCT FROM 1 OR array_lower(p_scores,1) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
 SELECT a.id,s.grade,s.feedback INTO assignment_value,official_grade,official_feedback
 FROM anna_classroom.submissions s JOIN anna_classroom.assignments a ON a.id=s.assignment_id AND a.institution_id=s.institution_id
 WHERE s.id=p_submission AND s.institution_id=p_institution AND anna_classroom.can_access_lesson(p_actor,p_institution,a.lesson_id)
 FOR UPDATE OF a;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO prior FROM anna_classroom.evaluation_reviews r WHERE r.submission_id=p_submission AND r.institution_id=p_institution FOR UPDATE;
 IF FOUND THEN
  IF prior.state<>'draft' OR prior.version<>p_expected THEN RETURN NULL; END IF;
  criteria_value=prior.criteria;row_version=prior.version+1;
 ELSE
  IF p_expected<>0 THEN RETURN NULL; END IF;
  SELECT criteria INTO criteria_value FROM anna_classroom.evaluation_rubrics WHERE assignment_id=assignment_value AND institution_id=p_institution;
  criteria_value=COALESCE(criteria_value,'[{"label":"Desempenho na atividade","max_points":100}]'::jsonb);
  row_version=1;
 END IF;
 n=jsonb_array_length(criteria_value);
 IF array_length(p_scores,1) IS DISTINCT FROM n OR EXISTS(
  SELECT 1 FROM jsonb_array_elements(criteria_value) WITH ORDINALITY q(value,ordinality)
  WHERE p_scores[q.ordinality::integer] IS NULL OR p_scores[q.ordinality::integer] NOT BETWEEN 0 AND (q.value->>'max_points')::numeric
  OR p_scores[q.ordinality::integer]<>round(p_scores[q.ordinality::integer],2)) THEN RETURN NULL; END IF;
 SELECT sum(v) INTO total FROM unnest(p_scores) v;
 INSERT INTO anna_classroom.evaluation_reviews(submission_id,institution_id,criteria,scores,grade,feedback,version,changed_by)
 VALUES(p_submission,p_institution,criteria_value,p_scores,total,btrim(p_feedback),row_version,p_actor)
 ON CONFLICT(submission_id) DO UPDATE SET scores=excluded.scores,grade=excluded.grade,feedback=excluded.feedback,version=excluded.version,changed_by=excluded.changed_by,changed_at=clock_timestamp()
 RETURNING * INTO saved;
 INSERT INTO anna_classroom.evaluation_history(institution_id,submission_id,actor_id,action,version,snapshot)
 VALUES(p_institution,p_submission,p_actor,'saved',row_version,to_jsonb(saved)||jsonb_build_object('official_grade_before',official_grade,'official_feedback_before',official_feedback));
 RETURN row_version;
END $$;

CREATE OR REPLACE FUNCTION anna_classroom.transition_evaluation(p_actor uuid,p_institution uuid,p_submission uuid,p_action text,p_expected integer,p_reason text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE prior anna_classroom.evaluation_reviews%ROWTYPE; next_state text; event_name text; saved anna_classroom.evaluation_reviews%ROWTYPE; official_grade numeric; official_feedback text;
BEGIN
 IF p_expected IS NULL OR NOT anna_classroom.can_review_submission(p_actor,p_institution,p_submission) THEN RETURN NULL; END IF;
 IF p_action<>'submit' AND NOT anna_classroom.can_manage_institution(p_actor,p_institution) THEN RETURN NULL; END IF;
 SELECT * INTO prior FROM anna_classroom.evaluation_reviews r WHERE r.submission_id=p_submission AND r.institution_id=p_institution FOR UPDATE;
 IF NOT FOUND OR prior.version<>p_expected THEN RETURN NULL; END IF;
 IF p_action='submit' AND prior.state='draft' THEN next_state='pending_release';event_name='submitted';
 ELSIF p_action='release' AND prior.state='pending_release' THEN next_state='released';event_name='released';
 ELSIF p_action='return' AND prior.state='pending_release' THEN next_state='draft';event_name='returned';
 ELSIF p_action='reopen' AND prior.state='released' THEN next_state='draft';event_name='reopened';
 ELSE RETURN NULL; END IF;
 IF p_action IN ('return','reopen') AND (p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000) THEN RETURN NULL; END IF;
 SELECT grade,feedback INTO official_grade,official_feedback FROM anna_classroom.submissions WHERE id=p_submission AND institution_id=p_institution FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_action='release' THEN
  UPDATE anna_classroom.submissions SET grade=prior.grade,feedback=prior.feedback WHERE id=p_submission AND institution_id=p_institution;
 END IF;
 UPDATE anna_classroom.evaluation_reviews SET state=next_state,version=prior.version+1,changed_by=p_actor,changed_at=clock_timestamp()
 WHERE submission_id=p_submission AND institution_id=p_institution RETURNING * INTO saved;
 INSERT INTO anna_classroom.evaluation_history(institution_id,submission_id,actor_id,action,version,snapshot,reason)
 VALUES(p_institution,p_submission,p_actor,event_name,saved.version,to_jsonb(saved)||jsonb_build_object('official_grade_before',official_grade,'official_feedback_before',official_feedback),CASE WHEN p_action IN ('return','reopen') THEN btrim(p_reason) ELSE NULL END);
 RETURN saved.version;
END $$;

CREATE OR REPLACE FUNCTION anna_classroom.student_receipts(p_actor uuid,p_institution uuid)
RETURNS TABLE(id uuid,title text,submitted_at timestamptz,grade numeric,feedback text,visible boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT s.id,CASE WHEN a.student_visible THEN a.title ELSE 'Atividade retirada' END,s.submitted_at,s.grade,s.feedback,a.student_visible
 FROM anna_classroom.submissions s JOIN anna_classroom.assignments a ON a.id=s.assignment_id AND a.institution_id=s.institution_id
 WHERE s.institution_id=p_institution AND s.student_id=anna_classroom.current_student(p_actor,p_institution)
 ORDER BY s.submitted_at DESC,s.id LIMIT 200
$$;

REVOKE ALL ON TABLE anna_classroom.evaluation_rubrics,anna_classroom.rubric_history,anna_classroom.evaluation_reviews,anna_classroom.evaluation_history FROM PUBLIC,classroom_api_service;
GRANT SELECT ON TABLE anna_classroom.evaluation_rubrics,anna_classroom.rubric_history,anna_classroom.evaluation_reviews,anna_classroom.evaluation_history TO classroom_api_service;
REVOKE ALL ON FUNCTION anna_classroom.valid_rubric(jsonb),anna_classroom.can_review_submission(uuid,uuid,uuid),anna_classroom.set_evaluation_rubric(uuid,uuid,uuid,jsonb),anna_classroom.save_evaluation(uuid,uuid,uuid,numeric[],text,integer),anna_classroom.transition_evaluation(uuid,uuid,uuid,text,integer,text),anna_classroom.student_receipts(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_classroom.can_review_submission(uuid,uuid,uuid),anna_classroom.set_evaluation_rubric(uuid,uuid,uuid,jsonb),anna_classroom.save_evaluation(uuid,uuid,uuid,numeric[],text,integer),anna_classroom.transition_evaluation(uuid,uuid,uuid,text,integer,text),anna_classroom.student_receipts(uuid,uuid) TO classroom_api_service;
