BEGIN;
-- Existing legacy rows and identity tables are not migrated or deleted.
ALTER TABLE public.health_client_monitors
 ADD COLUMN IF NOT EXISTS central_institution_id uuid,
 ADD COLUMN IF NOT EXISTS archived_at timestamptz,
 ADD COLUMN IF NOT EXISTS changed_by uuid;
ALTER TABLE public.health_client_monitors ALTER COLUMN institution_id DROP NOT NULL;
ALTER TABLE public.health_client_monitors ADD CONSTRAINT hm_central_or_legacy_scope CHECK ((institution_id IS NULL) <> (central_institution_id IS NULL));
CREATE INDEX IF NOT EXISTS hm_central_registry_scope ON public.health_client_monitors(central_institution_id,archived_at,created_at DESC);
ALTER TABLE public.health_client_monitors ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON public.health_client_monitors TO service_role;
COMMIT;
