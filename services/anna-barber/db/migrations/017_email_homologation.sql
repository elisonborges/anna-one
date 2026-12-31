-- One-shot synthetic email receipt, without altering appointments or public channels.
CREATE TABLE anna_barber.email_transport_tests(
 organization_id uuid NOT NULL, test_id uuid NOT NULL, actor_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('sending','accepted','failed','uncertain')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 provider_id text CHECK(length(provider_id)<=100), reason text NOT NULL DEFAULT '' CHECK(length(reason)<=80),
 PRIMARY KEY(organization_id,test_id));
ALTER TABLE anna_barber.email_transport_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_barber.email_transport_tests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON anna_barber.email_transport_tests USING(organization_id::text=current_setting('anna_barber.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_barber.organization_id',true));
REVOKE ALL ON anna_barber.email_transport_tests FROM PUBLIC;
DO $grant$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anna_barber_runtime') THEN GRANT SELECT,INSERT,UPDATE ON anna_barber.email_transport_tests TO anna_barber_runtime; END IF; END $grant$;
