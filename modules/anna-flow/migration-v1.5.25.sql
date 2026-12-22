BEGIN;
CREATE TABLE IF NOT EXISTS flow_experience_policies (
 unit_id bigint PRIMARY KEY REFERENCES flow_client_units(id),
 alerts boolean NOT NULL DEFAULT false,
 estimates boolean NOT NULL DEFAULT false,
 survey boolean NOT NULL DEFAULT false,
 companion boolean NOT NULL DEFAULT false,
 cancel_waiting boolean NOT NULL DEFAULT false,
 more_time boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS flow_experience_companions (
 journey_id uuid PRIMARY KEY REFERENCES flow_digital_tickets(journey_id),
 owner_hash char(64) NOT NULL CHECK(owner_hash ~ '^[a-f0-9]{64}$'),
 token_hash char(64) NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(expires_at>created_at),
 CHECK(token_hash<>owner_hash)
);
CREATE TABLE IF NOT EXISTS flow_experience_actions (
 journey_id uuid NOT NULL REFERENCES flow_digital_tickets(journey_id),
 unit_id bigint NOT NULL REFERENCES flow_client_units(id),
 kind varchar(20) NOT NULL CHECK(kind IN ('cancel','more_time','survey')),
 rating smallint,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(journey_id,kind),
 FOREIGN KEY(journey_id,unit_id) REFERENCES flow_digital_tickets(journey_id,origin_unit_id),
 CHECK((kind='survey' AND rating IS NOT NULL AND rating BETWEEN 1 AND 5) OR (kind<>'survey' AND rating IS NULL))
);
CREATE INDEX IF NOT EXISTS flow_experience_actions_unit ON flow_experience_actions(unit_id,created_at DESC);
CREATE INDEX IF NOT EXISTS flow_journey_events_unit_service_recent ON flow_journey_events(unit_id,service_id,occurred_at DESC);
ALTER TABLE flow_journey_events DROP CONSTRAINT IF EXISTS flow_journey_events_kind_check, ADD CONSTRAINT flow_journey_events_kind_check CHECK(kind IN ('issue','call','recall','no_show','return_queue','transfer','finish','cancel'));
COMMIT;
