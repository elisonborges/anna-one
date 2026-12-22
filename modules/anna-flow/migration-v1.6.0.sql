BEGIN;
-- Ordinary issuance idempotency. No raw token, name, document or input payload.
CREATE TABLE IF NOT EXISTS flow_issue_requests (
 unit_id bigint NOT NULL REFERENCES flow_client_units(id),
 request_id uuid NOT NULL,
 actor_ref varchar(150) NOT NULL,
 request_hash char(64),
 status varchar(12) NOT NULL CHECK(status IN ('issued','abandoned')),
 journey_id uuid UNIQUE,
 receipt jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(unit_id,request_id),
 CHECK((status='issued' AND journey_id IS NOT NULL AND receipt IS NOT NULL AND request_hash IS NOT NULL) OR
       (status='abandoned' AND journey_id IS NULL AND receipt IS NULL AND request_hash IS NULL))
);
CREATE INDEX IF NOT EXISTS flow_issue_requests_unit_recent ON flow_issue_requests(unit_id,created_at DESC);
COMMIT;
