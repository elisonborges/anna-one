-- Additive privilege hardening; no row updates/deletes.
-- inventory_app is only the application runtime, never the schema owner.
BEGIN;
REVOKE ALL ON ALL TABLES IN SCHEMA inventory FROM inventory_app, PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA inventory FROM inventory_app, PUBLIC;
REVOKE CREATE ON SCHEMA inventory FROM inventory_app, PUBLIC;
GRANT USAGE ON SCHEMA inventory TO inventory_app;
GRANT SELECT, INSERT, UPDATE ON inventory.assets TO inventory_app;
-- Audit records only from the trigger; runtime cannot forge, edit or delete them.
ALTER FUNCTION inventory.record_asset_change() SECURITY DEFINER;
ALTER FUNCTION inventory.record_asset_change() SET search_path TO pg_catalog, inventory;
COMMIT;
