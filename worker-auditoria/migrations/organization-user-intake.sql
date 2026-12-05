BEGIN;
CREATE TABLE public.organization_user_import_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 row_count integer NOT NULL CHECK(row_count BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,institution_id)
);
CREATE TABLE public.organization_user_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 batch_id uuid NOT NULL,
 email text NOT NULL CHECK(length(email) BETWEEN 3 AND 254 AND email=lower(trim(email))),
 display_name text NOT NULL CHECK(length(trim(display_name)) BETWEEN 2 AND 160),
 requested_role text NOT NULL CHECK(requested_role IN ('teacher','manager','technician')),
 department text NOT NULL DEFAULT '' CHECK(length(department)<=120),
 job_title text NOT NULL DEFAULT '' CHECK(length(job_title)<=120),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(batch_id,institution_id) REFERENCES public.organization_user_import_batches(id,institution_id)
);
CREATE UNIQUE INDEX organization_user_requests_pending ON public.organization_user_requests(institution_id,email) WHERE status='pending';
CREATE INDEX organization_user_requests_scope ON public.organization_user_requests(institution_id,created_at DESC);
ALTER TABLE public.organization_user_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_user_requests ENABLE ROW LEVEL SECURITY;
COMMIT;
