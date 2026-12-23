BEGIN;
ALTER TABLE inventory.assets ADD COLUMN IF NOT EXISTS location text NOT NULL DEFAULT '';
ALTER TABLE inventory.assets ADD COLUMN IF NOT EXISTS serial text NOT NULL DEFAULT '';
ALTER TABLE inventory.assets ADD COLUMN IF NOT EXISTS patrimony text NOT NULL DEFAULT '';
ALTER TABLE inventory.assets ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX assets_patrimony_unique ON inventory.assets(organization_id,lower(btrim(patrimony))) WHERE btrim(patrimony)<>'';
CREATE TABLE inventory.asset_audit (
 organization_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
 asset_id uuid NOT NULL, actor_id uuid NOT NULL, operation text NOT NULL,
 before_data jsonb, after_data jsonb NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id)
);
ALTER TABLE inventory.asset_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_audit FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_audit ON inventory.asset_audit USING (organization_id::text=current_setting('inventory.organization_id',true)) WITH CHECK (organization_id::text=current_setting('inventory.organization_id',true));
CREATE FUNCTION inventory.record_asset_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO inventory.asset_audit(organization_id,asset_id,actor_id,operation,before_data,after_data)
 VALUES(NEW.organization_id,NEW.id,current_setting('inventory.actor_id')::uuid,TG_OP,
 CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE NULL END,to_jsonb(NEW));
 RETURN NEW;
END $$;
CREATE TRIGGER asset_change AFTER INSERT OR UPDATE ON inventory.assets FOR EACH ROW EXECUTE FUNCTION inventory.record_asset_change();
COMMIT;
