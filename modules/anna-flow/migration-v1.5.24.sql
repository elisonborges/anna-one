BEGIN;
CREATE TABLE IF NOT EXISTS flow_journey_protocols (
 journey_id uuid PRIMARY KEY REFERENCES flow_digital_tickets(journey_id),
 protocol_code varchar(23) NOT NULL UNIQUE CHECK(protocol_code ~ '^FL-[A-F0-9]{20}$'),
 completed_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
-- Preserve all existing events; assign protocols only to completed digital journeys.
INSERT INTO flow_journey_protocols(journey_id,protocol_code,completed_at)
SELECT DISTINCT ON(t.journey_id) t.journey_id,'FL-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,20)),e.occurred_at
FROM flow_digital_tickets t JOIN flow_journey_events e ON e.journey_id=t.journey_id AND e.kind='finish'
ORDER BY t.journey_id,e.id DESC ON CONFLICT(journey_id) DO NOTHING;
CREATE TABLE IF NOT EXISTS flow_journey_report_policies (
 unit_id bigint PRIMARY KEY REFERENCES flow_client_units(id),
 enabled boolean NOT NULL DEFAULT false,
 request_hours integer NOT NULL DEFAULT 24 CHECK(request_hours BETWEEN 1 AND 168),
 link_minutes integer NOT NULL DEFAULT 30 CHECK(link_minutes BETWEEN 5 AND 60),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS flow_journey_report_requests (
 id uuid PRIMARY KEY,
 journey_id uuid NOT NULL REFERENCES flow_journey_protocols(journey_id),
 email_hash char(64) NOT NULL CHECK(email_hash ~ '^[a-f0-9]{64}$'),
 verification_hash char(64) NOT NULL CHECK(verification_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 verification_expires_at timestamptz NOT NULL,
 verification_sent_at timestamptz,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 verified_at timestamptz,
 download_hash char(64) UNIQUE CHECK(download_hash ~ '^[a-f0-9]{64}$'),
 download_expires_at timestamptz,
 report_sent_at timestamptz,
 revoked_at timestamptz,
 CHECK(verification_expires_at>created_at),
 CHECK((verified_at IS NULL AND download_hash IS NULL AND download_expires_at IS NULL) OR (verified_at IS NOT NULL AND download_hash IS NOT NULL AND download_expires_at>verified_at)),
 CHECK(report_sent_at IS NULL OR verified_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS flow_journey_report_requests_journey ON flow_journey_report_requests(journey_id,created_at DESC);
CREATE INDEX IF NOT EXISTS flow_journey_report_requests_email ON flow_journey_report_requests(email_hash,created_at DESC);
CREATE INDEX IF NOT EXISTS flow_journey_report_requests_created ON flow_journey_report_requests(created_at);
COMMIT;
