-- Explicit, versioned unit grants. Real staff access remains disabled by deployment policy.
CREATE TABLE anna_auto.pilot_staff_grants(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, grant_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 2), id uuid NOT NULL,
 subject_id uuid NOT NULL, role text NOT NULL CHECK(role IN('owner','reception','mechanic','cashier')),
 professional_id uuid, active boolean NOT NULL,
 actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,grant_id,revision), UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_auto.units(organization_id,id),
 CHECK((role='mechanic' AND professional_id IS NOT NULL) OR (role<>'mechanic' AND professional_id IS NULL)),
 CHECK((revision=1 AND active) OR (revision=2 AND NOT active))
);
CREATE INDEX auto_staff_subject ON anna_auto.pilot_staff_grants(organization_id,subject_id,grant_id,revision DESC);
ALTER TABLE anna_auto.pilot_staff_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_staff_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_staff_grants USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_staff_grants FROM PUBLIC;
