-- Independent technical snapshots; nothing overwrites asset identity.
BEGIN;
CREATE TABLE inventory.technical_settings(
 organization_id uuid PRIMARY KEY,browser_enabled boolean NOT NULL DEFAULT false,portable_enabled boolean NOT NULL DEFAULT false,infra_enabled boolean NOT NULL DEFAULT false,
 updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE inventory.technical_settings_events(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),actor_id uuid NOT NULL,
 before_value jsonb NOT NULL,after_value jsonb NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,id)
);
CREATE TABLE inventory.technical_reports(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),asset_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('browser','portable-windows','infra-rc8')),
 observed_at timestamptz NOT NULL,received_at timestamptz NOT NULL DEFAULT now(),actor_id uuid NOT NULL,
 actor_role text NOT NULL CHECK(actor_role IN ('master','institution_admin','operator')),
 data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND octet_length(data::text)<=4000),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,asset_id,source,observed_at),
 FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id)
);
CREATE INDEX technical_reports_latest ON inventory.technical_reports(organization_id,asset_id,observed_at DESC,id);
ALTER TABLE inventory.technical_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.technical_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.technical_settings_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.technical_settings_events FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.technical_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.technical_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY technical_settings_tenant ON inventory.technical_settings USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY technical_settings_events_tenant ON inventory.technical_settings_events USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY technical_reports_tenant ON inventory.technical_reports USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.technical_settings,inventory.technical_settings_events,inventory.technical_reports FROM PUBLIC,inventory_app;
GRANT SELECT ON inventory.technical_settings,inventory.technical_settings_events,inventory.technical_reports TO inventory_app;
CREATE FUNCTION inventory.save_technical_settings_v1(p_org uuid,p_browser boolean,p_portable boolean,p_infra boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid; b jsonb; a jsonb;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_browser IS NULL OR p_portable IS NULL OR p_infra IS NULL THEN RAISE EXCEPTION 'invalid_settings' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-technical:'||p_org::text,0));
 SELECT jsonb_build_object('browser_enabled',browser_enabled,'portable_enabled',portable_enabled,'infra_enabled',infra_enabled) INTO b FROM inventory.technical_settings WHERE organization_id=p_org;
 b:=coalesce(b,'{"browser_enabled":false,"portable_enabled":false,"infra_enabled":false}'::jsonb);
 a:=jsonb_build_object('browser_enabled',p_browser,'portable_enabled',p_portable,'infra_enabled',p_infra);
 IF b IS DISTINCT FROM a THEN
 INSERT INTO inventory.technical_settings(organization_id,browser_enabled,portable_enabled,infra_enabled,updated_by) VALUES(p_org,p_browser,p_portable,p_infra,actor)
 ON CONFLICT(organization_id) DO UPDATE SET browser_enabled=excluded.browser_enabled,portable_enabled=excluded.portable_enabled,infra_enabled=excluded.infra_enabled,updated_by=excluded.updated_by,updated_at=now();
 INSERT INTO inventory.technical_settings_events(organization_id,actor_id,before_value,after_value) VALUES(p_org,actor,b,a);
 END IF;
 RETURN a;
END
$fn$;
CREATE FUNCTION inventory.valid_technical_data_v1(p_source text,p_data jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,inventory AS $fn$
DECLARE k text;v jsonb;allowed text[];n numeric;maximum numeric;
BEGIN
 allowed:=CASE p_source WHEN 'browser' THEN ARRAY['platform','logicalProcessors','memoryGiB','screenWidth','screenHeight'] WHEN 'portable-windows' THEN ARRAY['manufacturer','model','serial','ramGiB','processor','cores','logicalProcessors','diskGiB','os','osVersion','architecture'] WHEN 'infra-rc8' THEN ARRAY['os','agentVersion','programCount','freeDiskGiB'] ELSE NULL END;
 IF allowed IS NULL OR p_data IS NULL OR jsonb_typeof(p_data)<>'object' OR p_data='{}'::jsonb OR octet_length(p_data::text)>4000 THEN RETURN false;END IF;
 IF p_source='infra-rc8' AND NOT (p_data?'programCount' OR p_data?'freeDiskGiB') THEN RETURN false;END IF;
 FOR k,v IN SELECT key,value FROM jsonb_each(p_data) LOOP
  IF NOT k=ANY(allowed) THEN RETURN false;END IF;
  IF k=ANY(ARRAY['platform','manufacturer','model','serial','processor','os','osVersion','architecture','agentVersion']) THEN
   IF jsonb_typeof(v)<>'string' OR length(btrim(v#>>'{}')) NOT BETWEEN 1 AND 200 OR (v#>>'{}')~'[[:cntrl:]]' THEN RETURN false;END IF;
  ELSE
   IF jsonb_typeof(v)<>'number' THEN RETURN false;END IF;
   n:=(v#>>'{}')::numeric;
   maximum:=CASE k WHEN 'logicalProcessors' THEN 4096 WHEN 'cores' THEN 4096 WHEN 'programCount' THEN 300 WHEN 'screenWidth' THEN 32768 WHEN 'screenHeight' THEN 32768 WHEN 'diskGiB' THEN 104857600 WHEN 'freeDiskGiB' THEN 104857600 ELSE 1048576 END;
   IF n<0 OR n>maximum OR (k=ANY(ARRAY['logicalProcessors','cores','programCount','screenWidth','screenHeight']) AND n<>trunc(n)) THEN RETURN false;END IF;
  END IF;
 END LOOP;
 RETURN true;
END
$fn$;
CREATE FUNCTION inventory.record_technical_report_v1(p_org uuid,p_asset uuid,p_source text,p_observed timestamptz,p_data jsonb)
RETURNS inventory.technical_reports LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;actor_role text:=current_setting('inventory.actor_role',true);asset inventory.assets%ROWTYPE;existing inventory.technical_reports%ROWTYPE;allowed boolean;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin','operator']);
 IF NOT inventory.valid_technical_data_v1(p_source,p_data) OR p_observed IS NULL OR p_observed<'2000-01-01'::timestamptz OR p_observed>now()+interval '5 minutes' THEN RAISE EXCEPTION 'invalid_technical_report' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-technical:'||p_org::text,0));
 SELECT CASE p_source WHEN 'browser' THEN browser_enabled WHEN 'portable-windows' THEN portable_enabled WHEN 'infra-rc8' THEN infra_enabled END INTO allowed FROM inventory.technical_settings WHERE organization_id=p_org;
 IF allowed IS DISTINCT FROM true THEN RAISE EXCEPTION 'collection_disabled' USING ERRCODE='22023';END IF;
 SELECT * INTO asset FROM inventory.assets WHERE organization_id=p_org AND id=p_asset FOR SHARE;
 IF asset.id IS NULL THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;
 IF asset.status='retired' THEN RAISE EXCEPTION 'retired_asset' USING ERRCODE='22023';END IF;
 IF p_source='portable-windows' AND p_data?'serial' AND btrim(asset.serial)<>'' AND upper(btrim(asset.serial))<>upper(btrim(p_data->>'serial')) THEN RAISE EXCEPTION 'serial_mismatch' USING ERRCODE='22023';END IF;
 SELECT * INTO existing FROM inventory.technical_reports WHERE organization_id=p_org AND asset_id=p_asset AND source=p_source AND observed_at=p_observed;
 IF existing.id IS NOT NULL THEN IF existing.data<>p_data THEN RAISE EXCEPTION 'technical_conflict' USING ERRCODE='22023';END IF;RETURN existing;END IF;
 IF (SELECT count(*) FROM inventory.technical_reports WHERE organization_id=p_org)>=50000 THEN RAISE EXCEPTION 'collection_quota' USING ERRCODE='22023';END IF;
 INSERT INTO inventory.technical_reports(organization_id,asset_id,source,observed_at,actor_id,actor_role,data)
 VALUES(p_org,p_asset,p_source,p_observed,actor,actor_role,p_data) RETURNING * INTO existing;
 RETURN existing;
END
$fn$;
REVOKE ALL ON FUNCTION inventory.save_technical_settings_v1(uuid,boolean,boolean,boolean),inventory.valid_technical_data_v1(text,jsonb),inventory.record_technical_report_v1(uuid,uuid,text,timestamptz,jsonb) FROM PUBLIC,inventory_app;
GRANT EXECUTE ON FUNCTION inventory.save_technical_settings_v1(uuid,boolean,boolean,boolean),inventory.record_technical_report_v1(uuid,uuid,text,timestamptz,jsonb) TO inventory_app;
COMMIT;
