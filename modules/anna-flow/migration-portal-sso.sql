BEGIN;
-- Local projections of verified Portal identities, never local credential accounts.
CREATE TABLE IF NOT EXISTS flow_portal_user_links (
 portal_user_id uuid NOT NULL,
 client_id bigint NOT NULL REFERENCES flow_clients(id),
 flow_user_id bigint NOT NULL REFERENCES flow_users(id),
 linked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(portal_user_id,client_id),
 UNIQUE(client_id,flow_user_id)
);
INSERT INTO flow_portal_user_links(portal_user_id,client_id,flow_user_id,linked_at)
 SELECT l.portal_user_id,l.client_id,l.flow_user_id,l.linked_at FROM flow_portal_admin_links l JOIN flow_users u ON u.id=l.flow_user_id AND u.client_id=l.client_id
 ON CONFLICT DO NOTHING;
DO $link$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='flow_portal_user_scope_fk') THEN
  ALTER TABLE flow_portal_user_links ADD CONSTRAINT flow_portal_user_scope_fk FOREIGN KEY(flow_user_id,client_id) REFERENCES flow_users(id,client_id);
 END IF;
END; $link$;
CREATE TABLE IF NOT EXISTS flow_portal_session_claims (
 session_id uuid PRIMARY KEY,
 session_type varchar(8) NOT NULL CHECK(session_type IN ('master','user')),
 portal_user_id uuid NOT NULL,
 portal_institution_id uuid,
 role varchar(16) NOT NULL CHECK(role IN ('master','admin','atendente')),
 token_hash char(64) NOT NULL,
 verified_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 CHECK((session_type='master' AND role='master' AND portal_institution_id IS NULL)
 OR (session_type='user' AND role IN ('admin','atendente') AND portal_institution_id IS NOT NULL))
);
COMMIT;
