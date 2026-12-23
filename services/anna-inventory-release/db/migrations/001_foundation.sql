BEGIN;
CREATE SCHEMA IF NOT EXISTS inventory;
CREATE TABLE inventory.assets (
 organization_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
 category text NOT NULL,
 status text NOT NULL DEFAULT 'available' CHECK(status IN ('available','in_use','maintenance','stored','retired')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE inventory.asset_identifiers (
 organization_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 asset_id uuid NOT NULL,
 kind text NOT NULL,
 value text NOT NULL CHECK(length(trim(value))>0),
 verified boolean NOT NULL DEFAULT false,
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id)
);
CREATE UNIQUE INDEX asset_verified_patent_unique ON inventory.asset_identifiers(organization_id,lower(trim(value))) WHERE kind='patrimony' AND verified;
CREATE TABLE inventory.asset_observations (
 organization_id uuid NOT NULL,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 asset_id uuid NOT NULL,
 field text NOT NULL,
 value jsonb NOT NULL,
 source text NOT NULL,
 observed_at timestamptz NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id)
);
ALTER TABLE inventory.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.assets FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_identifiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_identifiers FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_observations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_assets ON inventory.assets USING (organization_id::text = current_setting('inventory.organization_id',true)) WITH CHECK (organization_id::text = current_setting('inventory.organization_id',true));
CREATE POLICY tenant_identifiers ON inventory.asset_identifiers USING (organization_id::text = current_setting('inventory.organization_id',true)) WITH CHECK (organization_id::text = current_setting('inventory.organization_id',true));
CREATE POLICY tenant_observations ON inventory.asset_observations USING (organization_id::text = current_setting('inventory.organization_id',true)) WITH CHECK (organization_id::text = current_setting('inventory.organization_id',true));
COMMIT;
