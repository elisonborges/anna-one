-- FOOD-09: immutable iFood lab-only runs and inbox, never operational orders.
CREATE TABLE anna_food.pilot_ifood_lab_runs(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,
 scenario text NOT NULL CHECK(scenario IN('delivery','pickup','cancellation','contingency')),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object' AND octet_length(result::text)<=50000 AND result->>'simulationOnly'='true'),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_food.units(organization_id,id));
CREATE TABLE anna_food.pilot_ifood_lab_events(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,run_id uuid NOT NULL,
 order_id uuid NOT NULL,merchant_id uuid NOT NULL,
 code text NOT NULL CHECK(length(code) BETWEEN 2 AND 6),full_code text NOT NULL CHECK(length(full_code) BETWEEN 3 AND 40),
 provider_at timestamptz NOT NULL,payload_hash text NOT NULL CHECK(payload_hash ~ '^[a-f0-9]{64}$'),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,run_id) REFERENCES anna_food.pilot_ifood_lab_runs(organization_id,unit_id,id));
CREATE INDEX pilot_ifood_lab_run_idx ON anna_food.pilot_ifood_lab_events(organization_id,unit_id,run_id);
ALTER TABLE anna_food.pilot_ifood_lab_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_ifood_lab_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_ifood_lab_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_ifood_lab_events FORCE ROW LEVEL SECURITY;
CREATE POLICY pilot_ifood_lab_run_tenant ON anna_food.pilot_ifood_lab_runs USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
CREATE POLICY pilot_ifood_lab_event_tenant ON anna_food.pilot_ifood_lab_events USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON anna_food.pilot_ifood_lab_runs,anna_food.pilot_ifood_lab_events FROM PUBLIC;
