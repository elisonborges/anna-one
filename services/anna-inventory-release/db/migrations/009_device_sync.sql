BEGIN;
CREATE TABLE inventory.device_sync_settings(
 organization_id uuid PRIMARY KEY,enabled boolean NOT NULL DEFAULT false,updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE inventory.device_sync_events(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),actor_id uuid NOT NULL,enabled boolean NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,id)
);
CREATE TABLE inventory.device_pairs(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),asset_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('portable-windows','infra-rc8')),token_hash text NOT NULL UNIQUE CHECK(token_hash~'^[0-9a-f]{64}$'),
 created_by uuid NOT NULL,created_role text NOT NULL CHECK(created_role IN ('master','institution_admin')),created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,revoked_at timestamptz,revoked_by uuid,last_seen timestamptz,
 PRIMARY KEY(organization_id,id),FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id),
 CHECK((revoked_at IS NULL)=(revoked_by IS NULL))
);
CREATE UNIQUE INDEX one_live_device_pair ON inventory.device_pairs(organization_id,asset_id,source) WHERE revoked_at IS NULL;
ALTER TABLE inventory.technical_reports ADD COLUMN device_pair_id uuid;
ALTER TABLE inventory.technical_reports ADD CONSTRAINT technical_report_pair_fk FOREIGN KEY(organization_id,device_pair_id) REFERENCES inventory.device_pairs(organization_id,id);
ALTER TABLE inventory.device_sync_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.device_sync_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.device_sync_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.device_sync_events FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.device_pairs ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.device_pairs FORCE ROW LEVEL SECURITY;
CREATE POLICY device_sync_settings_tenant ON inventory.device_sync_settings USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY device_sync_events_tenant ON inventory.device_sync_events USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY device_pairs_tenant ON inventory.device_pairs USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.device_sync_settings,inventory.device_sync_events,inventory.device_pairs FROM PUBLIC,inventory_app;
GRANT SELECT ON inventory.device_sync_settings,inventory.device_sync_events TO inventory_app;

CREATE FUNCTION inventory.device_sync_config_v1(p_org uuid,p_enabled boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid; previous boolean;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_enabled IS NULL THEN RAISE EXCEPTION 'invalid_settings' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-technical:'||p_org::text,0));
 SELECT enabled INTO previous FROM inventory.device_sync_settings WHERE organization_id=p_org;
 IF coalesce(previous,false) IS DISTINCT FROM p_enabled THEN
 INSERT INTO inventory.device_sync_settings(organization_id,enabled,updated_by) VALUES(p_org,p_enabled,actor)
 ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled,updated_by=excluded.updated_by,updated_at=now();
 INSERT INTO inventory.device_sync_events(organization_id,actor_id,enabled) VALUES(p_org,actor,p_enabled);
 END IF;
 RETURN p_enabled;
END
$fn$;
CREATE FUNCTION inventory.device_source_enabled_v1(p_org uuid,p_source text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
 SELECT EXISTS(SELECT 1 FROM inventory.device_sync_settings d JOIN inventory.technical_settings t USING(organization_id)
 WHERE d.organization_id=p_org AND d.enabled AND ((p_source='portable-windows' AND t.portable_enabled) OR (p_source='infra-rc8' AND t.infra_enabled)))
$fn$;
CREATE FUNCTION inventory.device_pair_list_v1(p_org uuid,p_asset uuid)
RETURNS TABLE(id uuid,source text,created_at timestamptz,expires_at timestamptz,revoked_at timestamptz,last_seen timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
BEGIN
 PERFORM inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF NOT EXISTS(SELECT 1 FROM inventory.assets WHERE organization_id=p_org AND inventory.assets.id=p_asset) THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;
 RETURN QUERY SELECT p.id,p.source,p.created_at,p.expires_at,p.revoked_at,p.last_seen FROM inventory.device_pairs p WHERE p.organization_id=p_org AND p.asset_id=p_asset ORDER BY p.created_at DESC,p.id LIMIT 100;
END
$fn$;
CREATE FUNCTION inventory.device_pair_create_v1(p_org uuid,p_asset uuid,p_source text,p_hash text,p_days integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;target inventory.assets%ROWTYPE;pid uuid;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_source NOT IN ('portable-windows','infra-rc8') OR p_source IS NULL OR p_hash IS NULL OR p_hash!~'^[0-9a-f]{64}$' OR p_days IS NULL OR p_days NOT IN (7,30,90) THEN RAISE EXCEPTION 'invalid_pair' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-technical:'||p_org::text,0));
 IF NOT inventory.device_source_enabled_v1(p_org,p_source) THEN RAISE EXCEPTION 'sync_disabled' USING ERRCODE='22023';END IF;
 SELECT * INTO target FROM inventory.assets WHERE organization_id=p_org AND id=p_asset FOR SHARE;
 IF target.id IS NULL THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;
 IF target.status='retired' THEN RAISE EXCEPTION 'retired_asset' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM inventory.device_pairs WHERE organization_id=p_org AND asset_id=p_asset AND source=p_source AND revoked_at IS NULL) THEN RAISE EXCEPTION 'pair_exists' USING ERRCODE='22023';END IF;
 IF (SELECT count(*) FROM inventory.device_pairs WHERE organization_id=p_org AND revoked_at IS NULL)>=5000 THEN RAISE EXCEPTION 'pair_quota' USING ERRCODE='22023';END IF;
 INSERT INTO inventory.device_pairs(organization_id,asset_id,source,token_hash,created_by,created_role,expires_at) VALUES(p_org,p_asset,p_source,p_hash,actor,current_setting('inventory.actor_role'),now()+make_interval(days=>p_days)) RETURNING id INTO pid;
 RETURN pid;
END
$fn$;
CREATE FUNCTION inventory.device_pair_revoke_v1(p_org uuid,p_asset uuid,p_pair uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-technical:'||p_org::text,0));
 UPDATE inventory.device_pairs SET revoked_at=now(),revoked_by=actor WHERE organization_id=p_org AND asset_id=p_asset AND id=p_pair AND revoked_at IS NULL;
 IF FOUND THEN RETURN true;END IF;
 IF EXISTS(SELECT 1 FROM inventory.device_pairs WHERE organization_id=p_org AND asset_id=p_asset AND id=p_pair AND revoked_at IS NOT NULL) THEN RETURN true;END IF;
 RAISE EXCEPTION 'pair_not_found' USING ERRCODE='22023';
END
$fn$;
-- Restricted lookup used only after the device presents its opaque credential.
CREATE FUNCTION inventory.device_pair_probe_v1(p_hash text)
RETURNS TABLE(organization_id uuid,source text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
 SELECT p.organization_id,p.source FROM inventory.device_pairs p JOIN inventory.assets a ON a.organization_id=p.organization_id AND a.id=p.asset_id
 WHERE p.token_hash=p_hash AND p.revoked_at IS NULL AND p.expires_at>now() AND a.status<>'retired' AND inventory.device_source_enabled_v1(p.organization_id,p.source)
$fn$;
CREATE FUNCTION inventory.device_report_v1(p_hash text,p_source text,p_observed timestamptz,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE p inventory.device_pairs%ROWTYPE;target inventory.assets%ROWTYPE;existing inventory.technical_reports%ROWTYPE;org uuid;
BEGIN
 SELECT organization_id INTO org FROM inventory.device_pairs WHERE token_hash=p_hash;
 IF org IS NULL THEN RAISE EXCEPTION 'device_denied' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-technical:'||org::text,0));
 SELECT * INTO p FROM inventory.device_pairs WHERE token_hash=p_hash FOR UPDATE;
 IF p.id IS NULL OR p.revoked_at IS NOT NULL OR p.expires_at<=now() OR p.source IS DISTINCT FROM p_source OR NOT inventory.device_source_enabled_v1(p.organization_id,p.source) THEN RAISE EXCEPTION 'device_denied' USING ERRCODE='42501';END IF;
 IF NOT inventory.valid_technical_data_v1(p_source,p_data) OR p_observed IS NULL OR p_observed<now()-interval '30 days' OR p_observed>now()+interval '5 minutes' THEN RAISE EXCEPTION 'invalid_technical_report' USING ERRCODE='22023';END IF;
 SELECT * INTO target FROM inventory.assets WHERE organization_id=p.organization_id AND id=p.asset_id FOR SHARE;
 IF target.id IS NULL OR target.status='retired' THEN RAISE EXCEPTION 'device_denied' USING ERRCODE='42501';END IF;
 IF p_source='portable-windows' AND btrim(target.serial)<>'' AND coalesce(upper(btrim(p_data->>'serial')),'')<>upper(btrim(target.serial)) THEN RAISE EXCEPTION 'serial_mismatch' USING ERRCODE='22023';END IF;
 SELECT * INTO existing FROM inventory.technical_reports WHERE organization_id=p.organization_id AND asset_id=p.asset_id AND source=p_source AND observed_at=p_observed;
 IF existing.id IS NOT NULL THEN
  IF existing.data<>p_data THEN RAISE EXCEPTION 'technical_conflict' USING ERRCODE='22023';END IF;
  RETURN jsonb_build_object('status','already_recorded','received_at',existing.received_at);
 END IF;
 IF p.last_seen IS NOT NULL AND p.last_seen>now()-interval '15 minutes' THEN RAISE EXCEPTION 'sync_rate_limit' USING ERRCODE='22023';END IF;
 IF (SELECT count(*) FROM inventory.technical_reports WHERE organization_id=p.organization_id)>=50000 THEN RAISE EXCEPTION 'collection_quota' USING ERRCODE='22023';END IF;
 INSERT INTO inventory.technical_reports(organization_id,asset_id,source,observed_at,actor_id,actor_role,data,device_pair_id)
 VALUES(p.organization_id,p.asset_id,p_source,p_observed,p.created_by,p.created_role,p_data,p.id) RETURNING * INTO existing;
 UPDATE inventory.device_pairs SET last_seen=now() WHERE organization_id=p.organization_id AND id=p.id;
 RETURN jsonb_build_object('status','recorded','received_at',existing.received_at);
END
$fn$;
REVOKE ALL ON FUNCTION inventory.device_sync_config_v1(uuid,boolean),inventory.device_source_enabled_v1(uuid,text),inventory.device_pair_list_v1(uuid,uuid),inventory.device_pair_create_v1(uuid,uuid,text,text,integer),inventory.device_pair_revoke_v1(uuid,uuid,uuid),inventory.device_pair_probe_v1(text),inventory.device_report_v1(text,text,timestamptz,jsonb) FROM PUBLIC,inventory_app;
GRANT EXECUTE ON FUNCTION inventory.device_sync_config_v1(uuid,boolean),inventory.device_pair_list_v1(uuid,uuid),inventory.device_pair_create_v1(uuid,uuid,text,text,integer),inventory.device_pair_revoke_v1(uuid,uuid,uuid),inventory.device_pair_probe_v1(text),inventory.device_report_v1(text,text,timestamptz,jsonb) TO inventory_app;
COMMIT;
