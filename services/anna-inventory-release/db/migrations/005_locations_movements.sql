-- Additive location hierarchy and immutable movements. Existing location text remains intact.
BEGIN;
CREATE TABLE inventory.locations(
 organization_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
 code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9._-]{0,39}$'),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 kind text NOT NULL CHECK(kind IN ('campus','building','floor','room','storage','other')),
 parent_id uuid, depth smallint NOT NULL CHECK(depth BETWEEN 1 AND 10),
 path text NOT NULL CHECK(length(path) BETWEEN 1 AND 500),
 active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL, updated_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id), UNIQUE(organization_id,code),
 FOREIGN KEY(organization_id,parent_id) REFERENCES inventory.locations(organization_id,id)
);
CREATE INDEX locations_parent_idx ON inventory.locations(organization_id,parent_id);
ALTER TABLE inventory.assets ADD COLUMN location_id uuid;
ALTER TABLE inventory.assets ADD CONSTRAINT assets_location_fk FOREIGN KEY(organization_id,location_id) REFERENCES inventory.locations(organization_id,id);
CREATE INDEX assets_location_idx ON inventory.assets(organization_id,location_id) WHERE location_id IS NOT NULL;
CREATE TABLE inventory.asset_movements(
 organization_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
 asset_id uuid NOT NULL, from_location_id uuid, to_location_id uuid NOT NULL,
 from_label text NOT NULL, to_label text NOT NULL, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 500),
 actor_id uuid NOT NULL, actor_role text NOT NULL CHECK(actor_role IN ('master','institution_admin','operator')),
 occurred_at timestamptz NOT NULL DEFAULT now(), revision_before bigint NOT NULL, revision_after bigint NOT NULL,
 PRIMARY KEY(organization_id,id), UNIQUE(organization_id,asset_id,revision_after),
 FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id),
 FOREIGN KEY(organization_id,from_location_id) REFERENCES inventory.locations(organization_id,id),
 FOREIGN KEY(organization_id,to_location_id) REFERENCES inventory.locations(organization_id,id),
 CHECK(revision_after=revision_before+1)
);
CREATE INDEX asset_movements_history_idx ON inventory.asset_movements(organization_id,asset_id,occurred_at DESC,id DESC);
ALTER TABLE inventory.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_locations ON inventory.locations USING(organization_id::text=current_setting('inventory.organization_id',true));
ALTER TABLE inventory.asset_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_movements ON inventory.asset_movements USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.locations,inventory.asset_movements FROM PUBLIC,inventory_app;
GRANT SELECT ON inventory.locations,inventory.asset_movements TO inventory_app;
-- Retain the old column grants for the preceding Worker until the new version is live.
-- Reject actual location changes made by its ordinary edit operation.
CREATE FUNCTION inventory.guard_direct_location() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,inventory AS $fn$
BEGIN
 IF current_user='inventory_app' THEN
   IF TG_OP='INSERT' AND NEW.location_id IS NOT NULL THEN
     RAISE EXCEPTION 'movement_required' USING ERRCODE='42501';
   ELSIF TG_OP='UPDATE' AND (NEW.location_id IS DISTINCT FROM OLD.location_id OR NEW.location IS DISTINCT FROM OLD.location) THEN
     RAISE EXCEPTION 'movement_required' USING ERRCODE='42501';
   END IF;
 END IF;
 RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION inventory.guard_direct_location() FROM PUBLIC;
CREATE TRIGGER guard_inventory_location BEFORE INSERT OR UPDATE ON inventory.assets FOR EACH ROW EXECUTE FUNCTION inventory.guard_direct_location();
CREATE FUNCTION inventory.location_actor(p_org uuid,p_roles text[]) RETURNS uuid LANGUAGE plpgsql STABLE SET search_path=pg_catalog,inventory AS $fn$
DECLARE a uuid; r text;
BEGIN
 r:=current_setting('inventory.actor_role',true);
 IF p_org IS NULL OR current_setting('inventory.organization_id',true) IS DISTINCT FROM p_org::text OR r IS NULL OR NOT(r=ANY(p_roles)) THEN
   RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';
 END IF;
 BEGIN a:=NULLIF(current_setting('inventory.actor_id',true),'')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END;
 IF a IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 RETURN a;
END
$fn$;
REVOKE ALL ON FUNCTION inventory.location_actor(uuid,text[]) FROM PUBLIC,inventory_app;
CREATE FUNCTION inventory.create_location_v1(p_org uuid,p_code text,p_name text,p_kind text,p_parent uuid)
RETURNS inventory.locations LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE a uuid; parent inventory.locations%ROWTYPE; result inventory.locations%ROWTYPE; label text; level smallint;
BEGIN
 a:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 p_code:=upper(btrim(p_code));p_name:=btrim(p_name);
 IF p_code IS NULL OR p_code !~ '^[A-Z0-9][A-Z0-9._-]{0,39}$' OR p_name IS NULL OR length(p_name) NOT BETWEEN 1 AND 120 OR p_kind IS NULL OR p_kind NOT IN ('campus','building','floor','room','storage','other') THEN RAISE EXCEPTION 'invalid_location' USING ERRCODE='22023';END IF;
 label:=p_name;level:=1;
 IF p_parent IS NOT NULL THEN
   SELECT * INTO parent FROM inventory.locations WHERE organization_id=p_org AND id=p_parent FOR UPDATE;
   IF NOT FOUND OR NOT parent.active THEN RAISE EXCEPTION 'invalid_parent' USING ERRCODE='P0002'; END IF;
   label:=parent.path||' / '||p_name;level:=parent.depth+1;
 END IF;
 IF level>10 OR length(label)>500 THEN RAISE EXCEPTION 'location_depth' USING ERRCODE='22023'; END IF;
 INSERT INTO inventory.locations(organization_id,code,name,kind,parent_id,path,depth,created_by,updated_by) VALUES(p_org,p_code,p_name,p_kind,p_parent,label,level,a,a) RETURNING * INTO result;
 RETURN result;
END
$fn$;
CREATE FUNCTION inventory.set_location_active_v1(p_org uuid,p_id uuid,p_active boolean)
RETURNS inventory.locations LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE a uuid; loc inventory.locations%ROWTYPE; parent inventory.locations%ROWTYPE;
BEGIN
 a:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_active IS NULL THEN RAISE EXCEPTION 'invalid_location' USING ERRCODE='22023';END IF;
 SELECT * INTO loc FROM inventory.locations WHERE organization_id=p_org AND id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'location_not_found' USING ERRCODE='P0002'; END IF;
 IF loc.active=p_active THEN RETURN loc; END IF;
 IF NOT p_active AND (EXISTS(SELECT 1 FROM inventory.locations WHERE organization_id=p_org AND parent_id=p_id AND active)
    OR EXISTS(SELECT 1 FROM inventory.assets WHERE organization_id=p_org AND location_id=p_id)) THEN
   RAISE EXCEPTION 'location_in_use' USING ERRCODE='P0001';
 END IF;
 IF p_active AND loc.parent_id IS NOT NULL THEN
   SELECT * INTO parent FROM inventory.locations WHERE organization_id=p_org AND id=loc.parent_id FOR UPDATE;
   IF NOT FOUND OR NOT parent.active THEN RAISE EXCEPTION 'invalid_parent' USING ERRCODE='P0002'; END IF;
 END IF;
 UPDATE inventory.locations SET active=p_active,updated_by=a,updated_at=now() WHERE organization_id=p_org AND id=p_id RETURNING * INTO loc;
 RETURN loc;
END
$fn$;
CREATE FUNCTION inventory.move_asset_v1(p_org uuid,p_asset uuid,p_dest uuid,p_revision bigint,p_reason text)
RETURNS inventory.asset_movements LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE a uuid; r text; dest inventory.locations%ROWTYPE; old inventory.assets%ROWTYPE; result inventory.asset_movements%ROWTYPE;
BEGIN
 a:=inventory.location_actor(p_org,ARRAY['master','institution_admin','operator']);r:=current_setting('inventory.actor_role',true);
 p_reason:=btrim(p_reason);
 IF p_reason IS NULL OR length(p_reason) NOT BETWEEN 3 AND 500 OR p_revision IS NULL OR p_revision<1 THEN RAISE EXCEPTION 'invalid_movement' USING ERRCODE='22023'; END IF;
 SELECT * INTO dest FROM inventory.locations WHERE organization_id=p_org AND id=p_dest FOR UPDATE;
 IF NOT FOUND OR NOT dest.active THEN RAISE EXCEPTION 'invalid_destination' USING ERRCODE='P0002'; END IF;
 SELECT * INTO old FROM inventory.assets WHERE organization_id=p_org AND id=p_asset FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='P0002'; END IF;
 IF old.status='retired' THEN RAISE EXCEPTION 'retired_asset' USING ERRCODE='P0001';END IF;
 IF old.revision<>p_revision THEN RAISE EXCEPTION 'stale_revision' USING ERRCODE='P0001'; END IF;
 IF old.location_id=dest.id THEN RAISE EXCEPTION 'same_destination' USING ERRCODE='P0001'; END IF;
 UPDATE inventory.assets SET location_id=dest.id,location=dest.path,revision=revision+1,updated_at=now() WHERE organization_id=p_org AND id=p_asset;
 INSERT INTO inventory.asset_movements(organization_id,asset_id,from_location_id,to_location_id,from_label,to_label,reason,actor_id,actor_role,revision_before,revision_after)
 VALUES(p_org,p_asset,old.location_id,dest.id,old.location,dest.path,p_reason,a,r,old.revision,old.revision+1) RETURNING * INTO result;
 RETURN result;
END
$fn$;
REVOKE ALL ON FUNCTION inventory.create_location_v1(uuid,text,text,text,uuid),inventory.set_location_active_v1(uuid,uuid,boolean),inventory.move_asset_v1(uuid,uuid,uuid,bigint,text) FROM PUBLIC,inventory_app;
GRANT EXECUTE ON FUNCTION inventory.create_location_v1(uuid,text,text,text,uuid),inventory.set_location_active_v1(uuid,uuid,boolean),inventory.move_asset_v1(uuid,uuid,uuid,bigint,text) TO inventory_app;
COMMIT;
