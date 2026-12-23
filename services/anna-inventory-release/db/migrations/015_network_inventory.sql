-- Restricted, read-only network observations; no automatic discovery or device modification.
BEGIN;
CREATE TABLE inventory.network_settings(
 organization_id uuid PRIMARY KEY,enabled boolean NOT NULL,snmp_enabled boolean NOT NULL,stale_days integer NOT NULL CHECK(stale_days BETWEEN 1 AND 365),
 low_supply integer NOT NULL CHECK(low_supply BETWEEN 0 AND 100),updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),CHECK(enabled OR NOT snmp_enabled)
);
CREATE TABLE inventory.network_profiles(
 organization_id uuid NOT NULL,asset_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('printer','switch','router','access_point','firewall','other')),
 target_ip inet,expected_oid text NOT NULL DEFAULT '',active boolean NOT NULL DEFAULT true,snmp_allowed boolean NOT NULL DEFAULT false,revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,asset_id),
 FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id),CHECK(NOT snmp_allowed OR (active AND target_ip IS NOT NULL)),
 CHECK(target_ip IS NULL OR (family(target_ip)=4 AND masklen(target_ip)=32 AND host(target_ip)!~'\.(0|255)$' AND (target_ip<<='10.0.0.0/8'::inet OR target_ip<<='172.16.0.0/12'::inet OR target_ip<<='192.168.0.0/16'::inet))),
 CHECK(expected_oid='' OR expected_oid~'^[0-9]+(\.[0-9]+){1,30}$')
);
CREATE UNIQUE INDEX network_one_active_target ON inventory.network_profiles(organization_id,target_ip) WHERE active AND target_ip IS NOT NULL;
CREATE TABLE inventory.network_reports(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),asset_id uuid NOT NULL,profile_revision integer NOT NULL,
 kind text NOT NULL,source text NOT NULL CHECK(source IN ('manual','snmpv3')),target_ip inet,observed_at timestamptz NOT NULL,received_at timestamptz NOT NULL DEFAULT now(),
 data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND octet_length(data::text)<=2500),actor_id uuid NOT NULL,actor_role text NOT NULL CHECK(actor_role IN ('master','institution_admin','operator')),
 PRIMARY KEY(organization_id,id),FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.network_profiles(organization_id,asset_id),UNIQUE(organization_id,asset_id,source,observed_at)
);
CREATE INDEX network_latest ON inventory.network_reports(organization_id,asset_id,profile_revision,source,observed_at DESC,id);
CREATE TABLE inventory.network_audit(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),asset_id uuid,kind text NOT NULL CHECK(kind IN ('settings','profile','report')),
 actor_id uuid NOT NULL,actor_role text NOT NULL,reason text NOT NULL DEFAULT '',before_value jsonb,after_value jsonb NOT NULL,occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,id),FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id)
);
ALTER TABLE inventory.network_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.network_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.network_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.network_profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.network_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.network_reports FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.network_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.network_audit FORCE ROW LEVEL SECURITY;
CREATE POLICY network_settings_scope ON inventory.network_settings USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY network_profiles_scope ON inventory.network_profiles USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY network_reports_scope ON inventory.network_reports USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY network_audit_scope ON inventory.network_audit USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.network_settings,inventory.network_profiles,inventory.network_reports,inventory.network_audit FROM PUBLIC,inventory_app;
CREATE FUNCTION inventory.network_settings_v1(p_org uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
 SELECT coalesce((SELECT jsonb_build_object('enabled',enabled,'snmp_enabled',snmp_enabled,'stale_days',stale_days,'low_supply',low_supply) FROM inventory.network_settings WHERE organization_id=p_org),'{"enabled":false,"snmp_enabled":false,"stale_days":30,"low_supply":20}'::jsonb)
$fn$;
CREATE FUNCTION inventory.network_config_v1(p_org uuid,p_enabled boolean,p_snmp boolean,p_stale int,p_supply int) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;b jsonb;a jsonb;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_enabled IS NULL OR p_snmp IS NULL OR (NOT p_enabled AND p_snmp) OR p_stale IS NULL OR p_stale NOT BETWEEN 1 AND 365 OR p_supply IS NULL OR p_supply NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'invalid_network_settings' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-network:'||p_org::text,0)); b:=inventory.network_settings_v1(p_org);
 a:=jsonb_build_object('enabled',p_enabled,'snmp_enabled',p_snmp,'stale_days',p_stale,'low_supply',p_supply);
 IF a IS DISTINCT FROM b THEN
 INSERT INTO inventory.network_settings VALUES(p_org,p_enabled,p_snmp,p_stale,p_supply,actor,now()) ON CONFLICT(organization_id) DO UPDATE SET enabled=p_enabled,snmp_enabled=p_snmp,stale_days=p_stale,low_supply=p_supply,updated_by=actor,updated_at=now();
 INSERT INTO inventory.network_audit(organization_id,kind,actor_id,actor_role,before_value,after_value) VALUES(p_org,'settings',actor,current_setting('inventory.actor_role'),b,a);
 END IF;RETURN a;
END $fn$;
CREATE FUNCTION inventory.network_profile_v1(p_org uuid,p_asset uuid,p_revision int,p_kind text,p_ip inet,p_oid text,p_active boolean,p_snmp boolean,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;old inventory.network_profiles%ROWTYPE;r inventory.network_profiles%ROWTYPE;cfg jsonb;ast text;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-network:'||p_org::text,0));
 cfg:=inventory.network_settings_v1(p_org);
 IF NOT (cfg->>'enabled')::boolean THEN RAISE EXCEPTION 'network_disabled' USING ERRCODE='22023';END IF;
 IF p_revision IS NULL OR p_revision<0 OR p_kind IS NULL OR p_kind NOT IN ('printer','switch','router','access_point','firewall','other') OR p_active IS NULL OR p_snmp IS NULL OR (p_snmp AND (NOT p_active OR p_ip IS NULL OR NOT (cfg->>'snmp_enabled')::boolean)) OR p_oid IS NULL OR length(p_oid)>128 OR (p_oid<>'' AND p_oid!~'^[0-9]+(\.[0-9]+){1,30}$') OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason~'[[:cntrl:]]' OR (p_ip IS NOT NULL AND NOT(family(p_ip)=4 AND masklen(p_ip)=32 AND host(p_ip)!~'\.(0|255)$' AND (p_ip<<='10.0.0.0/8'::inet OR p_ip<<='172.16.0.0/12'::inet OR p_ip<<='192.168.0.0/16'::inet))) THEN RAISE EXCEPTION 'invalid_network_profile' USING ERRCODE='22023';END IF;
 SELECT status INTO ast FROM inventory.assets WHERE organization_id=p_org AND id=p_asset FOR SHARE;IF NOT FOUND THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;
 IF ast='retired' AND p_active THEN RAISE EXCEPTION 'retired_asset' USING ERRCODE='22023';END IF;
 SELECT * INTO old FROM inventory.network_profiles WHERE organization_id=p_org AND asset_id=p_asset;
 IF coalesce(old.revision,0)<>p_revision THEN RAISE EXCEPTION 'stale_revision' USING ERRCODE='22023';END IF;
 IF old.revision IS NOT NULL AND ROW(old.kind,old.target_ip,old.expected_oid,old.active,old.snmp_allowed) IS NOT DISTINCT FROM ROW(p_kind,p_ip,p_oid,p_active,p_snmp) THEN RETURN to_jsonb(old)-'organization_id'-'updated_by';END IF;
 INSERT INTO inventory.network_profiles(organization_id,asset_id,kind,target_ip,expected_oid,active,snmp_allowed,updated_by)
 VALUES(p_org,p_asset,p_kind,p_ip,p_oid,p_active,p_snmp,actor)
 ON CONFLICT(organization_id,asset_id) DO UPDATE SET kind=p_kind,target_ip=p_ip,expected_oid=p_oid,active=p_active,snmp_allowed=p_snmp,revision=inventory.network_profiles.revision+1,updated_at=now(),updated_by=actor RETURNING * INTO r;
 INSERT INTO inventory.network_audit(organization_id,asset_id,kind,actor_id,actor_role,reason,before_value,after_value)
 VALUES(p_org,p_asset,'profile',actor,current_setting('inventory.actor_role'),btrim(p_reason),to_jsonb(old)-'organization_id'-'updated_by',to_jsonb(r)-'organization_id'-'updated_by');
 RETURN to_jsonb(r)-'organization_id'-'updated_by';
END $fn$;
CREATE FUNCTION inventory.network_valid_data_v1(p_source text,p_kind text,p_data jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $fn$
DECLARE k text;v jsonb;val text;n numeric;
BEGIN
 IF p_data IS NULL OR jsonb_typeof(p_data)<>'object' OR p_data='{}'::jsonb OR octet_length(p_data::text)>2500 THEN RETURN false;END IF;
 FOR k,v IN SELECT key,value FROM jsonb_each(p_data) LOOP
 IF p_source='snmpv3' AND k NOT IN ('object_id','uptime_ticks','interfaces') OR p_source='manual' AND k NOT IN ('manufacturer','model','serial','firmware','interfaces','pages','supply_pct') OR p_source NOT IN ('manual','snmpv3') THEN RETURN false;END IF;
 IF k IN ('manufacturer','model','serial','firmware','object_id') THEN
  IF jsonb_typeof(v)<>'string' THEN RETURN false;END IF;val:=v#>>'{}';
  IF length(btrim(val)) NOT BETWEEN 1 AND 128 OR val~'[[:cntrl:]]' OR (k='object_id' AND val!~'^[0-9]+(\.[0-9]+){1,30}$') THEN RETURN false;END IF;
 ELSE
  IF jsonb_typeof(v)<>'number' OR v::text!~'^[0-9]+$' THEN RETURN false;END IF;n:=(v::text)::numeric;
  IF n>(CASE k WHEN 'interfaces' THEN 100000 WHEN 'supply_pct' THEN 100 WHEN 'uptime_ticks' THEN 4294967295 WHEN 'pages' THEN 99999999999 ELSE -1 END) THEN RETURN false;END IF;
  IF k IN ('pages','supply_pct') AND p_kind<>'printer' THEN RETURN false;END IF;
 END IF; END LOOP;
 RETURN p_source<>'snmpv3' OR p_data?'object_id';
END $fn$;
CREATE FUNCTION inventory.network_record_v1(p_org uuid,p_asset uuid,p_revision int,p_source text,p_ip inet,p_time timestamptz,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;cfg jsonb;p inventory.network_profiles%ROWTYPE;a inventory.assets%ROWTYPE;r inventory.network_reports%ROWTYPE;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin','operator']);
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-network:'||p_org::text,0));cfg:=inventory.network_settings_v1(p_org);
 IF NOT (cfg->>'enabled')::boolean THEN RAISE EXCEPTION 'network_disabled' USING ERRCODE='22023';END IF;
 SELECT * INTO a FROM inventory.assets WHERE organization_id=p_org AND id=p_asset FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;IF a.status='retired' THEN RAISE EXCEPTION 'retired_asset' USING ERRCODE='22023';END IF;
 SELECT * INTO p FROM inventory.network_profiles WHERE organization_id=p_org AND asset_id=p_asset;
 IF NOT FOUND OR NOT p.active THEN RAISE EXCEPTION 'network_profile_inactive' USING ERRCODE='22023';END IF;
 IF p_revision IS DISTINCT FROM p.revision THEN RAISE EXCEPTION 'stale_revision' USING ERRCODE='22023';END IF;
 IF p_source IS NULL OR p_source NOT IN ('manual','snmpv3') OR p_time IS NULL OR p_time<now()-interval '30 days' OR p_time>now()+interval '5 minutes' OR NOT inventory.network_valid_data_v1(p_source,p.kind,p_data) THEN RAISE EXCEPTION 'invalid_network_report' USING ERRCODE='22023';END IF;
 IF p_source='snmpv3' AND (NOT (cfg->>'snmp_enabled')::boolean OR NOT p.snmp_allowed OR p_ip IS NULL OR p_ip IS DISTINCT FROM p.target_ip) THEN RAISE EXCEPTION 'network_target_denied' USING ERRCODE='22023';END IF;
 IF p_source='manual' AND p_ip IS NOT NULL THEN RAISE EXCEPTION 'invalid_network_report' USING ERRCODE='22023';END IF;
 IF p_source='snmpv3' AND p.expected_oid<>'' AND p.expected_oid IS DISTINCT FROM p_data->>'object_id' THEN RAISE EXCEPTION 'network_oid_mismatch' USING ERRCODE='22023';END IF;
 IF p_source='manual' AND p_data?'serial' AND btrim(a.serial)<>'' AND lower(btrim(a.serial))<>lower(btrim(p_data->>'serial')) THEN RAISE EXCEPTION 'serial_mismatch' USING ERRCODE='22023';END IF;
 SELECT * INTO r FROM inventory.network_reports WHERE organization_id=p_org AND asset_id=p_asset AND source=p_source AND observed_at=p_time;
 IF FOUND THEN
 IF r.data IS DISTINCT FROM p_data OR r.profile_revision<>p_revision OR r.target_ip IS DISTINCT FROM p_ip THEN RAISE EXCEPTION 'network_conflict' USING ERRCODE='22023';END IF;
 RETURN jsonb_build_object('id',r.id,'already_recorded',true);END IF;
 IF (SELECT count(*) FROM inventory.network_reports WHERE organization_id=p_org)>=50000 THEN RAISE EXCEPTION 'network_quota' USING ERRCODE='22023';END IF;
 INSERT INTO inventory.network_reports(organization_id,asset_id,profile_revision,kind,source,target_ip,observed_at,data,actor_id,actor_role)
 VALUES(p_org,p_asset,p_revision,p.kind,p_source,p_ip,p_time,p_data,actor,current_setting('inventory.actor_role')) RETURNING * INTO r;
 INSERT INTO inventory.network_audit(organization_id,asset_id,kind,actor_id,actor_role,after_value) VALUES(p_org,p_asset,'report',actor,current_setting('inventory.actor_role'),jsonb_build_object('id',r.id,'source',p_source,'profile_revision',p_revision,'observed_at',p_time));
 RETURN jsonb_build_object('id',r.id,'already_recorded',false);
END $fn$;
CREATE FUNCTION inventory.network_detail_v1(p_org uuid,p_asset uuid,p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE r jsonb;
BEGIN
 PERFORM inventory.location_actor(p_org,ARRAY['master','institution_admin','operator']);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid_network_report' USING ERRCODE='22023';END IF;
 IF NOT EXISTS(SELECT 1 FROM inventory.assets WHERE organization_id=p_org AND id=p_asset) THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;
 SELECT jsonb_build_object('settings',inventory.network_settings_v1(p_org),'profile',(SELECT to_jsonb(p)-'organization_id'-'updated_by' FROM inventory.network_profiles p WHERE organization_id=p_org AND asset_id=p_asset),
 'items',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY observed_at DESC,id) FROM (SELECT id,kind,profile_revision,source,observed_at,received_at,data,actor_role FROM inventory.network_reports WHERE organization_id=p_org AND asset_id=p_asset ORDER BY observed_at DESC,id LIMIT 21 OFFSET p_offset)x),'[]'::jsonb),
 'audit',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY occurred_at DESC,id) FROM (SELECT id,kind,actor_role,reason,before_value,after_value,occurred_at FROM inventory.network_audit WHERE organization_id=p_org AND asset_id=p_asset AND kind='profile' ORDER BY occurred_at DESC,id LIMIT 20)x),'[]'::jsonb)) INTO r;
 RETURN r;
END $fn$;
CREATE FUNCTION inventory.network_dashboard_v1(p_org uuid,p_kind text,p_filter text,p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE cfg jsonb;d int;supply int;r jsonb;
BEGIN
 PERFORM inventory.location_actor(p_org,ARRAY['master','institution_admin','operator']);
 IF p_kind IS NULL OR p_kind NOT IN ('all','printer','switch','router','access_point','firewall','other') OR p_filter IS NULL OR p_filter NOT IN ('all','missing','stale','low_supply','inactive','snmp_allowed') OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid_network_filter' USING ERRCODE='22023';END IF;
 cfg:=inventory.network_settings_v1(p_org);d:=(cfg->>'stale_days')::int;supply:=(cfg->>'low_supply')::int;
 WITH rows AS MATERIALIZED(
 SELECT p.asset_id id,a.name,a.category,l.code,p.kind,p.revision,p.active AND a.status<>'retired' active,p.snmp_allowed AND p.active AND a.status<>'retired' AND (cfg->>'snmp_enabled')::boolean AND (cfg->>'enabled')::boolean snmp_allowed,
 last.observed_at last_at,manual.observed_at manual_at,snmp.observed_at snmp_at,
 (manual.data->>'pages')::numeric pages,(manual.data->>'supply_pct')::int supply_pct,
 CASE WHEN manual.observed_at BETWEEN now()-make_interval(days=>d) AND now()+interval '5 min' THEN coalesce((manual.data->>'supply_pct')::int<=supply,false) ELSE false END low_supply,
 CASE WHEN last.observed_at IS NULL THEN 'missing' WHEN last.observed_at<now()-make_interval(days=>d) THEN 'stale' ELSE 'current' END freshness
 FROM inventory.network_profiles p JOIN inventory.assets a ON a.organization_id=p.organization_id AND a.id=p.asset_id LEFT JOIN inventory.asset_labels l ON l.organization_id=p.organization_id AND l.asset_id=p.asset_id
 LEFT JOIN LATERAL(SELECT observed_at FROM inventory.network_reports WHERE organization_id=p_org AND asset_id=p.asset_id AND profile_revision=p.revision ORDER BY observed_at DESC,id LIMIT 1)last ON true
 LEFT JOIN LATERAL(SELECT observed_at,data FROM inventory.network_reports WHERE organization_id=p_org AND asset_id=p.asset_id AND profile_revision=p.revision AND source='manual' ORDER BY observed_at DESC,id LIMIT 1)manual ON true
 LEFT JOIN LATERAL(SELECT observed_at FROM inventory.network_reports WHERE organization_id=p_org AND asset_id=p.asset_id AND profile_revision=p.revision AND source='snmpv3' ORDER BY observed_at DESC,id LIMIT 1)snmp ON true
 WHERE p.organization_id=p_org
 ), filtered AS MATERIALIZED(SELECT * FROM rows WHERE (p_kind='all' OR kind=p_kind) AND (p_filter='all' OR (p_filter='inactive' AND NOT active) OR (active AND (p_filter=freshness OR (p_filter='low_supply' AND low_supply) OR (p_filter='snmp_allowed' AND snmp_allowed))))),
 page AS(SELECT * FROM filtered ORDER BY name,id LIMIT 30 OFFSET p_offset),
 summary AS(SELECT count(*) total,count(*) FILTER(WHERE active) active,count(*) FILTER(WHERE active AND kind='printer') printers,count(*) FILTER(WHERE active AND freshness='missing') missing,count(*) FILTER(WHERE active AND freshness='stale') stale,count(*) FILTER(WHERE active AND low_supply) low_supply,count(*) FILTER(WHERE snmp_allowed) snmp_allowed FROM rows)
 SELECT jsonb_build_object('settings',cfg,'summary',to_jsonb(summary),'items',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY name,id) FROM page),'[]'::jsonb),'filtered_total',(SELECT count(*) FROM filtered)) INTO r FROM summary;
 RETURN r;
END $fn$;
REVOKE ALL ON FUNCTION inventory.network_settings_v1(uuid),inventory.network_valid_data_v1(text,text,jsonb),inventory.network_config_v1(uuid,boolean,boolean,int,int),inventory.network_profile_v1(uuid,uuid,int,text,inet,text,boolean,boolean,text),inventory.network_record_v1(uuid,uuid,int,text,inet,timestamptz,jsonb),inventory.network_detail_v1(uuid,uuid,int),inventory.network_dashboard_v1(uuid,text,text,int) FROM PUBLIC,inventory_app;
GRANT EXECUTE ON FUNCTION inventory.network_config_v1(uuid,boolean,boolean,int,int),inventory.network_profile_v1(uuid,uuid,int,text,inet,text,boolean,boolean,text),inventory.network_record_v1(uuid,uuid,int,text,inet,timestamptz,jsonb),inventory.network_detail_v1(uuid,uuid,int),inventory.network_dashboard_v1(uuid,text,text,int) TO inventory_app;
COMMIT;
