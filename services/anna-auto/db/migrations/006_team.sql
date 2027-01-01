-- Versioned fictional roster and append-only item-level labor records, no payroll or employee login.
CREATE TABLE anna_auto.pilot_team_revisions(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, professional_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 99), id uuid NOT NULL,
 label text NOT NULL CHECK(label ~ '^Profissional fictício [0-9]{1,6}$'), role text NOT NULL CHECK(role IN('mechanic','assistant','electrical','tires','advisor','other')),
 hourly_cents integer NOT NULL CHECK(hourly_cents BETWEEN 0 AND 1000000), active boolean NOT NULL,
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'), actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,professional_id,revision), UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_auto.units(organization_id,id)
);
CREATE TABLE anna_auto.pilot_labor_events(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, assignment_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 50), id uuid NOT NULL,
 intake_id uuid NOT NULL, item_index integer NOT NULL CHECK(item_index BETWEEN 0 AND 7),
 professional_id uuid NOT NULL, professional_revision integer NOT NULL CHECK(professional_revision BETWEEN 1 AND 99),
 workshop_revision integer NOT NULL CHECK(workshop_revision BETWEEN 1 AND 50),
 action text NOT NULL CHECK(action IN('assign','start','pause','resume','complete','cancel')),
 status text NOT NULL CHECK(status IN('assigned','working','paused','completed','cancelled')),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'), snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
 actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,assignment_id,revision), UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,professional_id,professional_revision) REFERENCES anna_auto.pilot_team_revisions(organization_id,unit_id,professional_id,revision),
 FOREIGN KEY(organization_id,unit_id,intake_id,workshop_revision) REFERENCES anna_auto.pilot_workshop_events(organization_id,unit_id,intake_id,revision)
);
CREATE INDEX auto_labor_item ON anna_auto.pilot_labor_events(organization_id,unit_id,intake_id,item_index,assignment_id,revision DESC);
CREATE INDEX auto_labor_person ON anna_auto.pilot_labor_events(organization_id,unit_id,professional_id,assignment_id,revision DESC);
ALTER TABLE anna_auto.pilot_team_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_team_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_team_revisions USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.pilot_labor_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_labor_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_labor_events USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_team_revisions,anna_auto.pilot_labor_events FROM PUBLIC;
