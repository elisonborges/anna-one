-- FOOD-02 private, single-use fictional guest link. No public release.
CREATE TABLE anna_food.pilot_guest_links(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,
 token_hash text NOT NULL CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+interval '30 minutes'),
 revoked_at timestamptz CHECK(revoked_at IS NULL OR revoked_at>=created_at),
 PRIMARY KEY(organization_id,unit_id,id),UNIQUE(organization_id,token_hash),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_food.units(organization_id,id));
CREATE INDEX pilot_guest_links_unit ON anna_food.pilot_guest_links(organization_id,unit_id,created_at DESC);
ALTER TABLE anna_food.pilot_guest_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_guest_links FORCE ROW LEVEL SECURITY;
CREATE POLICY pilot_guest_links_tenant ON anna_food.pilot_guest_links USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON anna_food.pilot_guest_links FROM PUBLIC;
