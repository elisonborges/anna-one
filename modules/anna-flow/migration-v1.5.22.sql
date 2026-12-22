BEGIN;
-- The feature is disabled for existing units unless their administrator opts in.
CREATE TABLE IF NOT EXISTS flow_digital_ticket_policies (
 unit_id bigint PRIMARY KEY REFERENCES flow_client_units(id),
 enabled boolean NOT NULL DEFAULT false,
 print_qr boolean NOT NULL DEFAULT false,
 validity_minutes integer NOT NULL DEFAULT 360 CHECK(validity_minutes BETWEEN 30 AND 2880),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(enabled OR NOT print_qr)
);
CREATE TABLE IF NOT EXISTS flow_digital_tickets (
 journey_id uuid PRIMARY KEY,
 client_id bigint NOT NULL REFERENCES flow_clients(id),
 origin_unit_id bigint NOT NULL,
 code varchar(64) NOT NULL,
 priority varchar(16) NOT NULL CHECK(priority IN ('normal','preferencial')),
 token_hash char(64) NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 FOREIGN KEY(origin_unit_id,client_id) REFERENCES flow_client_units(id,client_id),
 CHECK(expires_at>created_at)
);
CREATE INDEX IF NOT EXISTS flow_digital_tickets_origin ON flow_digital_tickets(origin_unit_id,expires_at DESC) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS flow_journey_events_public_lookup ON flow_journey_events(journey_id,id DESC);
COMMIT;
