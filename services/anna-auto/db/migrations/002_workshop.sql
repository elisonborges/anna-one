-- Append-only pilot snapshots. No customer identity or financial transaction.
CREATE TABLE anna_auto.pilot_workshop_events (
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, intake_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 50),
 id uuid NOT NULL, action text NOT NULL CHECK(action IN('quote','approve','reject','open','start','task','review','deliver')),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,intake_id,revision),
 UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,intake_id) REFERENCES anna_auto.pilot_intakes(organization_id,unit_id,id)
);
ALTER TABLE anna_auto.pilot_workshop_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_workshop_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_workshop_events USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_workshop_events FROM PUBLIC;
