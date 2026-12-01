-- P2: calendário e grade de horários. Migração aditiva, sem registros reais automáticos.
BEGIN;
CREATE TABLE IF NOT EXISTS public.agenda_school_calendars (
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 academic_year integer NOT NULL CHECK (academic_year BETWEEN 2027 AND 2100),
 config jsonb NOT NULL CHECK (jsonb_typeof(config)='object'),
 updated_by uuid NOT NULL REFERENCES public.app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(institution_id,academic_year)
);
CREATE TABLE IF NOT EXISTS public.agenda_class_schedules (
 assignment_id uuid PRIMARY KEY REFERENCES public.agenda_teaching_assignments(id),
 config jsonb NOT NULL CHECK (jsonb_typeof(config)='object'),
 updated_by uuid NOT NULL REFERENCES public.app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.agenda_calendar_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 academic_year integer NOT NULL CHECK (academic_year BETWEEN 2027 AND 2100),
 assignment_id uuid REFERENCES public.agenda_teaching_assignments(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 snapshot jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agenda_calendar_history_scope ON public.agenda_calendar_history(institution_id,academic_year,created_at);
ALTER TABLE public.agenda_school_calendars ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_class_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_calendar_history ENABLE ROW LEVEL SECURITY;
COMMIT;
