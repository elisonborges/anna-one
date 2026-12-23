BEGIN;
CREATE TABLE IF NOT EXISTS public.connect_native_commands(
 operation_id uuid PRIMARY KEY, institution_id uuid NOT NULL,
 contract_code text NOT NULL CHECK(contract_code IN ('agenda-display','classroom-display','reception-flow','reception-display')),
 actor_id uuid NOT NULL, requested_enabled boolean NOT NULL, expected_enabled boolean NOT NULL,
 expected_revision text CHECK(expected_revision IS NULL OR expected_revision ~ '^[0-9]{1,16}$'),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','rejected','uncertain')),
 observed_enabled boolean, native_http integer, created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 CHECK((status='pending' AND finished_at IS NULL) OR (status<>'pending' AND finished_at IS NOT NULL)),
 CHECK(status<>'confirmed' OR observed_enabled IS NOT DISTINCT FROM requested_enabled)
);
CREATE INDEX IF NOT EXISTS connect_native_commands_scope_time ON public.connect_native_commands(institution_id,created_at DESC);
ALTER TABLE public.connect_native_commands ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.connect_native_commands FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.connect_native_commands TO service_role;
GRANT UPDATE(status,observed_enabled,native_http,finished_at) ON public.connect_native_commands TO service_role;
COMMIT;
