CREATE TABLE IF NOT EXISTS public.agenda_editorial_delivery (
id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
institution_id uuid NOT NULL REFERENCES public.institutions(id),
job_id uuid NOT NULL REFERENCES public.agenda_print_jobs(id),
recipient_id uuid NOT NULL REFERENCES public.app_users(id),
created_by uuid NOT NULL REFERENCES public.app_users(id),
scheduled_at timestamptz NOT NULL,
cancelled_at timestamptz,
read_at timestamptz,
created_at timestamptz NOT NULL DEFAULT now(),
UNIQUE(job_id,recipient_id)
);
ALTER TABLE public.agenda_editorial_delivery ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS agenda_editorial_delivery_recipient_idx ON public.agenda_editorial_delivery(recipient_id,institution_id,scheduled_at);