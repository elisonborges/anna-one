-- Additive runtime guard; no existing assets modified.
BEGIN;
CREATE OR REPLACE FUNCTION inventory.guard_asset_actor_role() RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,inventory
AS $fn$
DECLARE actor_role text:=current_setting('inventory.actor_role',true);
BEGIN
 IF current_user='inventory_app' THEN
   IF actor_role IS NULL OR actor_role NOT IN ('master','institution_admin','operator') THEN
     RAISE EXCEPTION 'inventory_actor_role_required' USING ERRCODE='42501';
   END IF;
   IF actor_role='operator' AND (NEW.status='retired' OR (TG_OP='UPDATE' AND OLD.status='retired')) THEN
     RAISE EXCEPTION 'inventory_admin_required' USING ERRCODE='42501';
   END IF;
 END IF;
 RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION inventory.guard_asset_actor_role() FROM PUBLIC;
CREATE TRIGGER guard_inventory_actor_role BEFORE INSERT OR UPDATE ON inventory.assets
FOR EACH ROW EXECUTE FUNCTION inventory.guard_asset_actor_role();
COMMIT;
