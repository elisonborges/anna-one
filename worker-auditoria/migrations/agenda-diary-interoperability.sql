BEGIN;
CREATE TABLE public.agenda_diary_export_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 config jsonb NOT NULL CHECK(jsonb_typeof(config)='object'),
 active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL REFERENCES public.app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 disabled_by uuid REFERENCES public.app_users(id),
 disabled_at timestamptz
);
CREATE INDEX agenda_diary_export_templates_scope ON public.agenda_diary_export_templates(institution_id,active,created_at);
CREATE TABLE public.agenda_diary_export_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 assignment_id uuid NOT NULL REFERENCES public.agenda_teaching_assignments(id),
 closure_id uuid NOT NULL REFERENCES public.agenda_diary_closures(id),
 closure_revision integer NOT NULL CHECK(closure_revision>0),
 template_id uuid NOT NULL REFERENCES public.agenda_diary_export_templates(id),
 template_snapshot jsonb NOT NULL,
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 row_count integer NOT NULL CHECK(row_count>=0),
 byte_count integer NOT NULL CHECK(byte_count>=0),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agenda_diary_export_events_scope ON public.agenda_diary_export_events(institution_id,assignment_id,created_at DESC);
CREATE TABLE public.agenda_diary_export_receipts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 export_id uuid NOT NULL UNIQUE REFERENCES public.agenda_diary_export_events(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 protocol text NOT NULL CHECK(length(protocol)<=160),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.agenda_diary_export_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_diary_export_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_diary_export_receipts ENABLE ROW LEVEL SECURITY;
COMMIT;
