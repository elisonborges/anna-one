-- Append-only warranty and return tracking. Original delivered OS, payments and materials are untouched.
CREATE TABLE anna_auto.pilot_aftercare_events(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, intake_id uuid NOT NULL,
 delivery_revision integer NOT NULL CHECK(delivery_revision BETWEEN 1 AND 50),
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 50),
 id uuid NOT NULL, action text NOT NULL CHECK(action IN('term','return_open','assessment','return_close','followup')),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,intake_id,revision),
 UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,intake_id,delivery_revision) REFERENCES anna_auto.pilot_workshop_events(organization_id,unit_id,intake_id,revision)
);
ALTER TABLE anna_auto.pilot_aftercare_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_aftercare_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_aftercare_events USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_aftercare_events FROM PUBLIC;
