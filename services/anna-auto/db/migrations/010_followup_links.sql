-- Pilot read-only private capability; no raw token, identity or payment data.
CREATE TABLE anna_auto.pilot_followup_links (
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, intake_id uuid NOT NULL,
 id uuid NOT NULL, token_hash text NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 unit_version integer NOT NULL CHECK(unit_version>0),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '72 hours'),
 revoked_at timestamptz, revoked_by uuid,
 PRIMARY KEY(organization_id,unit_id,id),
 UNIQUE(organization_id,token_hash),
 FOREIGN KEY(organization_id,unit_id,intake_id) REFERENCES anna_auto.pilot_intakes(organization_id,unit_id,id),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '73 hours'),
 CHECK((revoked_at IS NULL)=(revoked_by IS NULL))
);
ALTER TABLE anna_auto.pilot_followup_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_followup_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_followup_links USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_followup_links FROM PUBLIC;
