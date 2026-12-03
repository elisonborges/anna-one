-- P10 candidate: apply only after review and authorization.
BEGIN;
CREATE INDEX IF NOT EXISTS anna_p10_membership_user_active ON public.memberships(user_id,institution_id) WHERE active;
CREATE INDEX IF NOT EXISTS anna_p10_daily_author_date ON public.agenda_daily_entries(author_id,agenda_date DESC);
CREATE INDEX IF NOT EXISTS anna_p10_assignment_institution_year ON public.agenda_teaching_assignments(institution_id,academic_year,teacher_user_id);
CREATE INDEX IF NOT EXISTS anna_p10_user_normalized_email ON public.app_users(lower(trim(email)));
COMMIT;
