-- Private one-use capability on one quote revision; only a digest is persisted.
CREATE TABLE anna_auto.pilot_quote_links (
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, intake_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 49),
 id uuid NOT NULL, token_hash text NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 unit_version integer NOT NULL CHECK(unit_version>0),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '30 minutes'),
 revoked_at timestamptz, consumed_at timestamptz, decision text CHECK(decision IN('approve','reject')), decision_event_id uuid,
 PRIMARY KEY(organization_id,unit_id,id),
 UNIQUE(organization_id,token_hash),
 FOREIGN KEY(organization_id,unit_id,intake_id,revision) REFERENCES anna_auto.pilot_workshop_events(organization_id,unit_id,intake_id,revision),
 FOREIGN KEY(organization_id,unit_id,decision_event_id) REFERENCES anna_auto.pilot_workshop_events(organization_id,unit_id,id),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '31 minutes'),
 CHECK((consumed_at IS NULL AND decision IS NULL AND decision_event_id IS NULL) OR (consumed_at IS NOT NULL AND decision IS NOT NULL AND decision_event_id IS NOT NULL)),
 CHECK(revoked_at IS NULL OR consumed_at IS NULL)
);
ALTER TABLE anna_auto.pilot_quote_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_quote_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_quote_links USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_quote_links FROM PUBLIC;
