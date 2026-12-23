-- Stable opaque labels in an additive table. Original assets and audit rows are never rewritten.
BEGIN;
CREATE TABLE inventory.asset_labels(
 organization_id uuid NOT NULL, asset_id uuid NOT NULL,
 code text NOT NULL UNIQUE CHECK(code ~ '^INV-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$'),
 issued_at timestamptz NOT NULL DEFAULT now(), issued_by uuid,
 source text NOT NULL CHECK(source IN ('automatic','migration')),
 PRIMARY KEY(organization_id,asset_id),
 FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id)
);
ALTER TABLE inventory.asset_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_labels FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_labels ON inventory.asset_labels USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.asset_labels FROM PUBLIC,inventory_app;
GRANT SELECT ON inventory.asset_labels TO inventory_app;
-- Internal owner-only helper, collision-safe and idempotent.
CREATE FUNCTION inventory.ensure_asset_label_v1(p_org uuid,p_asset uuid,p_actor uuid,p_source text)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,inventory AS $fn$
DECLARE token text; issued text; i int;
BEGIN
 SELECT code INTO issued FROM inventory.asset_labels WHERE organization_id=p_org AND asset_id=p_asset;
 IF FOUND THEN RETURN issued; END IF;
 FOR i IN 1..20 LOOP
   token:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,12));
   INSERT INTO inventory.asset_labels(organization_id,asset_id,code,issued_by,source)
   VALUES(p_org,p_asset,'INV-'||substr(token,1,4)||'-'||substr(token,5,4)||'-'||substr(token,9,4),p_actor,p_source)
   ON CONFLICT DO NOTHING RETURNING code INTO issued;
   IF FOUND THEN RETURN issued; END IF;
   SELECT code INTO issued FROM inventory.asset_labels WHERE organization_id=p_org AND asset_id=p_asset;
   IF FOUND THEN RETURN issued; END IF;
 END LOOP;
 RAISE EXCEPTION 'label_generation_failed' USING ERRCODE='P0001';
END
$fn$;
REVOKE ALL ON FUNCTION inventory.ensure_asset_label_v1(uuid,uuid,uuid,text) FROM PUBLIC,inventory_app;
CREATE FUNCTION inventory.issue_asset_label() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
BEGIN
 PERFORM inventory.ensure_asset_label_v1(NEW.organization_id,NEW.id,NULLIF(current_setting('inventory.actor_id',true),'')::uuid,'automatic');
 RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION inventory.issue_asset_label() FROM PUBLIC,inventory_app;
CREATE TRIGGER issue_asset_label AFTER INSERT ON inventory.assets FOR EACH ROW EXECUTE FUNCTION inventory.issue_asset_label();
-- Only adds identifiers; no existing asset or audit data changes.
SELECT count(inventory.ensure_asset_label_v1(a.organization_id,a.id,NULL,'migration')) AS labels_checked FROM inventory.assets a;
-- SECURITY INVOKER: scans only scopes verified by the Worker, one RLS scope at a time.
-- Returns an opaque reference; asset detail has its own fresh authorization.
CREATE FUNCTION inventory.lookup_label_v1(p_code text,p_orgs uuid[])
RETURNS TABLE(organization_id uuid,asset_id uuid,code text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,inventory AS $fn$
DECLARE o uuid; previous text;
BEGIN
 IF p_code IS NULL OR p_code !~ '^INV-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$' OR coalesce(cardinality(p_orgs),0)=0 OR cardinality(p_orgs)>1000 THEN RETURN; END IF;
 previous:=current_setting('inventory.organization_id',true);
 FOREACH o IN ARRAY p_orgs LOOP
   IF o IS NULL THEN CONTINUE; END IF;
   PERFORM set_config('inventory.organization_id',o::text,true);
   RETURN QUERY SELECT l.organization_id,l.asset_id,l.code FROM inventory.asset_labels l WHERE l.organization_id=o AND l.code=p_code;
   IF FOUND THEN PERFORM set_config('inventory.organization_id',coalesce(previous,''),true);RETURN;END IF;
 END LOOP;
 PERFORM set_config('inventory.organization_id',coalesce(previous,''),true);
END
$fn$;
REVOKE ALL ON FUNCTION inventory.lookup_label_v1(text,uuid[]) FROM PUBLIC,inventory_app;
GRANT EXECUTE ON FUNCTION inventory.lookup_label_v1(text,uuid[]) TO inventory_app;
COMMIT;
