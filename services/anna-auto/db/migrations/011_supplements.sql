-- Separate immutable service proposals. Decisions and completion are chronological and cannot erase original quote.
CREATE TABLE anna_auto.pilot_supplements (
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, intake_id uuid NOT NULL, id uuid NOT NULL,
 workshop_revision integer NOT NULL CHECK(workshop_revision BETWEEN 1 AND 49),
 code text NOT NULL CHECK(code IN('service','evaluation')),
 qty integer NOT NULL CHECK(qty BETWEEN 1 AND 100),
 unit_cents integer NOT NULL CHECK(unit_cents BETWEEN 1 AND 1000000),
 base_cents integer NOT NULL CHECK(base_cents BETWEEN 1 AND 100000000),
 token_hash text NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'), unit_version integer NOT NULL CHECK(unit_version>0),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '30 minutes'),
 decision text CHECK(decision IN('approve','reject','cancel')), decision_source text CHECK(decision_source IN('private_link','master_cancel')), decided_at timestamptz, decided_by uuid,
 completed_at timestamptz, completed_by uuid,
 PRIMARY KEY(organization_id,unit_id,id), UNIQUE(organization_id,token_hash),
 FOREIGN KEY(organization_id,unit_id,intake_id,workshop_revision) REFERENCES anna_auto.pilot_workshop_events(organization_id,unit_id,intake_id,revision),
 CHECK(base_cents+qty*unit_cents<=100000000),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '31 minutes'),
 CHECK((decision IS NULL AND decision_source IS NULL AND decided_at IS NULL AND decided_by IS NULL) OR (decision IS NOT NULL AND decision_source IS NOT NULL AND decided_at>=created_at AND decided_at IS NOT NULL AND decided_by IS NOT NULL)),
 CHECK(decision IS NULL OR (decision='cancel' AND decision_source='master_cancel') OR (decision IN('approve','reject') AND decision_source='private_link')),
 CHECK((completed_at IS NULL)=(completed_by IS NULL)),
 CHECK(completed_at IS NULL OR (decision='approve' AND completed_at>=decided_at))
);
ALTER TABLE anna_auto.pilot_supplements ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_supplements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_supplements USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_supplements FROM PUBLIC;
