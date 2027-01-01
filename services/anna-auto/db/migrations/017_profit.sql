-- Internal management estimates only: no stock, cash, payment or fiscal side effects.
CREATE TABLE anna_auto.pilot_profit_estimates(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, intake_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 99), id uuid NOT NULL,
 workshop_revision integer NOT NULL CHECK(workshop_revision BETWEEN 1 AND 50),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,intake_id,revision), UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,intake_id,workshop_revision) REFERENCES anna_auto.pilot_workshop_events(organization_id,unit_id,intake_id,revision)
);
ALTER TABLE anna_auto.pilot_profit_estimates ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_profit_estimates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_profit_estimates USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_profit_estimates FROM PUBLIC;
