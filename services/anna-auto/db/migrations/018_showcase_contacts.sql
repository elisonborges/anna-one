-- Private, versioned commercial contact of inactive fictitious units. No customer data.
CREATE TABLE anna_auto.pilot_showcase_contacts (
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 1000),
 commercial_phone text NOT NULL CHECK(commercial_phone='' OR commercial_phone ~ '^(55)?[1-9][0-9][0-9]{8,9}$'),
 actor uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,revision), UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_auto.units(organization_id,id)
);
ALTER TABLE anna_auto.pilot_showcase_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_showcase_contacts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_showcase_contacts USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_showcase_contacts FROM PUBLIC;
