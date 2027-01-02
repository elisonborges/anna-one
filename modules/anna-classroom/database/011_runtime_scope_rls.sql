-- Apply ONLY after the transaction-scoped Classroom API v0.3.9 is live.
-- No role/grant changes. Owners and existing SECURITY DEFINER functions retain
-- their established behavior; the ordinary Classroom service role is scoped.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '45s';
DO $$
DECLARE
 t text;
 school_guard constant text := 'institution_id = NULLIF(current_setting(''anna_classroom.institution_id'', true), '''')::uuid';
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='classroom_api_service' AND NOT rolbypassrls AND NOT rolsuper) THEN
  RAISE EXCEPTION 'Classroom runtime role is not restricted';
 END IF;
 FOREACH t IN ARRAY ARRAY[
 'activity_publication_history','assignments','classes','display_notice_history',
 'display_notices','display_policies','enrollments','evaluation_history','evaluation_reviews',
 'evaluation_rubrics','lessons','material_history','materials','rubric_history',
 'student_account_history','student_accounts','students','submissions',
 'teacher_assignment_history','teacher_assignments']
 LOOP
  -- Restrictive policy remains mandatory even if a permissive policy is added later.
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='anna_classroom' AND tablename=t AND policyname='classroom_runtime_allowed') THEN
   EXECUTE format('CREATE POLICY classroom_runtime_allowed ON anna_classroom.%I AS PERMISSIVE FOR ALL TO classroom_api_service USING (%s) WITH CHECK (%s)',t,school_guard,school_guard);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='anna_classroom' AND tablename=t AND policyname='classroom_runtime_guard') THEN
   EXECUTE format('CREATE POLICY classroom_runtime_guard ON anna_classroom.%I AS RESTRICTIVE FOR ALL TO classroom_api_service USING (%s) WITH CHECK (%s)',t,school_guard,school_guard);
  END IF;
  EXECUTE format('ALTER TABLE anna_classroom.%I ENABLE ROW LEVEL SECURITY',t);
 END LOOP;
END
$$;
COMMIT;
