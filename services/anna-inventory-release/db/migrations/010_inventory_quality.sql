-- Read-only quality projection and configurable thresholds; no asset updates.
BEGIN;
CREATE TABLE inventory.quality_settings(
 organization_id uuid PRIMARY KEY,
 technical_days integer NOT NULL CHECK(technical_days BETWEEN 1 AND 365),
 physical_days integer NOT NULL CHECK(physical_days BETWEEN 1 AND 730),
 low_ram_gib integer NOT NULL CHECK(low_ram_gib BETWEEN 1 AND 128),
 low_disk_gib integer NOT NULL CHECK(low_disk_gib BETWEEN 1 AND 2048),
 technical_categories text[] NOT NULL CHECK(cardinality(technical_categories)<=30),
 updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE inventory.quality_settings_events(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),actor_id uuid NOT NULL,
 before_value jsonb NOT NULL,after_value jsonb NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,id)
);
ALTER TABLE inventory.quality_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.quality_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.quality_settings_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.quality_settings_events FORCE ROW LEVEL SECURITY;
CREATE POLICY quality_settings_tenant ON inventory.quality_settings USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY quality_settings_events_tenant ON inventory.quality_settings_events USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.quality_settings,inventory.quality_settings_events FROM PUBLIC,inventory_app;
GRANT SELECT ON inventory.quality_settings,inventory.quality_settings_events TO inventory_app;
CREATE INDEX IF NOT EXISTS quality_snapshot_asset ON inventory.physical_snapshot(organization_id,asset_id,check_id);
CREATE INDEX IF NOT EXISTS quality_observation_asset ON inventory.physical_observations(organization_id,asset_id,check_id,revision DESC) WHERE asset_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS quality_technical_source ON inventory.technical_reports(organization_id,source,asset_id,observed_at DESC,id);
CREATE FUNCTION inventory.quality_settings_v1(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
 SELECT coalesce((SELECT jsonb_build_object('technical_days',technical_days,'physical_days',physical_days,'low_ram_gib',low_ram_gib,'low_disk_gib',low_disk_gib,'technical_categories',technical_categories)
 FROM inventory.quality_settings WHERE organization_id=p_org),'{"technical_days":7,"physical_days":90,"low_ram_gib":8,"low_disk_gib":20,"technical_categories":[]}'::jsonb)
$fn$;
CREATE FUNCTION inventory.save_quality_settings_v1(p_org uuid,p_technical integer,p_physical integer,p_ram integer,p_disk integer,p_categories text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;before_value jsonb;after_value jsonb;cats text[];
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_technical IS NULL OR p_technical NOT BETWEEN 1 AND 365 OR p_physical IS NULL OR p_physical NOT BETWEEN 1 AND 730 OR p_ram IS NULL OR p_ram NOT BETWEEN 1 AND 128 OR p_disk IS NULL OR p_disk NOT BETWEEN 1 AND 2048 OR p_categories IS NULL OR cardinality(p_categories)>30 OR EXISTS(SELECT 1 FROM unnest(p_categories) c WHERE c IS NULL OR length(btrim(c)) NOT BETWEEN 1 AND 100 OR c~'[[:cntrl:]]') THEN
  RAISE EXCEPTION 'invalid_quality_settings' USING ERRCODE='22023';
 END IF;
 SELECT coalesce(array_agg(DISTINCT lower(btrim(c)) ORDER BY lower(btrim(c))),ARRAY[]::text[]) INTO cats FROM unnest(p_categories) c;
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-quality:'||p_org::text,0));
 before_value:=inventory.quality_settings_v1(p_org);
 after_value:=jsonb_build_object('technical_days',p_technical,'physical_days',p_physical,'low_ram_gib',p_ram,'low_disk_gib',p_disk,'technical_categories',cats);
 IF before_value IS DISTINCT FROM after_value THEN
  INSERT INTO inventory.quality_settings(organization_id,technical_days,physical_days,low_ram_gib,low_disk_gib,technical_categories,updated_by)
  VALUES(p_org,p_technical,p_physical,p_ram,p_disk,cats,actor)
  ON CONFLICT(organization_id) DO UPDATE SET technical_days=excluded.technical_days,physical_days=excluded.physical_days,low_ram_gib=excluded.low_ram_gib,low_disk_gib=excluded.low_disk_gib,technical_categories=excluded.technical_categories,updated_by=excluded.updated_by,updated_at=now();
  INSERT INTO inventory.quality_settings_events(organization_id,actor_id,before_value,after_value) VALUES(p_org,actor,before_value,after_value);
 END IF;
 RETURN after_value;
END
$fn$;
CREATE FUNCTION inventory.quality_dashboard_v1(p_org uuid,p_filter text DEFAULT 'all',p_query text DEFAULT '',p_limit integer DEFAULT 30,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE settings jsonb; result jsonb; tech_days integer;phys_days integer;ram_threshold integer;disk_threshold integer;cats text[];
BEGIN
 PERFORM inventory.location_actor(p_org,ARRAY['master','institution_admin','operator','viewer']);
 IF p_filter IS NULL OR p_filter NOT IN ('all','attention','complete','no_identifier','no_location','physical_missing','physical_stale','physical_discrepancy','physical_condition','technical_missing','technical_stale','low_ram','low_disk','pair_expired','pair_waiting','pair_stale','sync_suspended') OR p_query IS NULL OR length(p_query)>100 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid_quality_filter' USING ERRCODE='22023';END IF;
 settings:=inventory.quality_settings_v1(p_org);
 tech_days:=(settings->>'technical_days')::integer;phys_days:=(settings->>'physical_days')::integer;ram_threshold:=(settings->>'low_ram_gib')::integer;disk_threshold:=(settings->>'low_disk_gib')::integer;
 SELECT coalesce(array_agg(x),ARRAY[]::text[]) INTO cats FROM jsonb_array_elements_text(settings->'technical_categories') x;
 WITH active_assets AS MATERIALIZED (
  SELECT a.id,a.name,a.category,a.status,a.patrimony,a.serial,a.location_id,a.location,l.code,loc.active AS location_active
  FROM inventory.assets a LEFT JOIN inventory.asset_labels l ON l.organization_id=a.organization_id AND l.asset_id=a.id
  LEFT JOIN inventory.locations loc ON loc.organization_id=a.organization_id AND loc.id=a.location_id
  WHERE a.organization_id=p_org AND a.status<>'retired'
 ), closed_scope AS (
  SELECT s.asset_id,c.id AS check_id,c.closed_at FROM inventory.physical_snapshot s JOIN inventory.physical_checks c ON c.organization_id=s.organization_id AND c.id=s.check_id
  WHERE s.organization_id=p_org AND c.state='closed'
  UNION
  SELECT o.asset_id,c.id,c.closed_at FROM inventory.physical_observations o JOIN inventory.physical_checks c ON c.organization_id=o.organization_id AND c.id=o.check_id
  WHERE o.organization_id=p_org AND o.asset_id IS NOT NULL AND c.state='closed'
 ), recent_scope AS (
  SELECT DISTINCT ON(asset_id) asset_id,check_id,closed_at FROM closed_scope ORDER BY asset_id,closed_at DESC,check_id DESC
 ), physical AS (
  SELECT s.asset_id,coalesce(o.finding,'not_found') finding,o.condition,o.observed_location_id,coalesce(o.observed_at,s.closed_at) physical_at
  FROM recent_scope s LEFT JOIN LATERAL (
   SELECT o.finding,o.condition,o.observed_location_id,o.observed_at FROM inventory.physical_observations o WHERE o.organization_id=p_org AND o.check_id=s.check_id AND o.asset_id=s.asset_id ORDER BY o.revision DESC,o.observed_at DESC,o.id DESC LIMIT 1
  ) o ON true
 ), technical AS (
  SELECT DISTINCT ON(asset_id) asset_id,observed_at technical_at,source FROM inventory.technical_reports
  WHERE organization_id=p_org AND source IN ('portable-windows','infra-rc8') ORDER BY asset_id,observed_at DESC,id DESC
 ), ram AS (
  SELECT DISTINCT ON(asset_id) asset_id,observed_at,(data->>'ramGiB')::numeric ram_gib FROM inventory.technical_reports WHERE organization_id=p_org AND source='portable-windows' AND data?'ramGiB' ORDER BY asset_id,observed_at DESC,id DESC
 ), disk AS (
  SELECT DISTINCT ON(asset_id) asset_id,observed_at,(data->>'freeDiskGiB')::numeric free_disk_gib FROM inventory.technical_reports WHERE organization_id=p_org AND source='infra-rc8' AND data?'freeDiskGiB' ORDER BY asset_id,observed_at DESC,id DESC
 ), pair_availability AS MATERIALIZED (
  SELECT inventory.device_source_enabled_v1(p_org,'portable-windows') portable,inventory.device_source_enabled_v1(p_org,'infra-rc8') infra
 ), pair_records AS (
  SELECT p.asset_id,p.expires_at,p.last_seen,CASE p.source WHEN 'portable-windows' THEN a.portable ELSE a.infra END enabled
  FROM inventory.device_pairs p CROSS JOIN pair_availability a WHERE p.organization_id=p_org AND p.revoked_at IS NULL
 ), pair_flags AS (
  SELECT p.asset_id, bool_or(p.expires_at<=now()) expired,
   bool_or(p.expires_at>now() AND p.enabled AND p.last_seen IS NULL) waiting,
   bool_or(p.expires_at>now() AND p.enabled AND p.last_seen<now()-make_interval(days=>tech_days)) stale,
   bool_or(p.expires_at>now() AND NOT p.enabled) suspended
  FROM pair_records p GROUP BY p.asset_id
 ), flags AS (
 SELECT a.id,a.name,a.category,a.status,a.patrimony,a.code,a.location,
  (btrim(a.patrimony)<>'' OR btrim(a.serial)<>'') AS identity_ok,(a.location_id IS NOT NULL AND coalesce(a.location_active,false)) AS location_ok,
  ph.physical_at,coalesce(ph.finding,'missing') physical_finding,ph.condition,
  coalesce(ph.finding='confirmed' AND ph.observed_location_id IS NOT NULL AND ph.observed_location_id=a.location_id AND ph.physical_at BETWEEN now()-make_interval(days=>phys_days) AND now(),false) physical_ok,
  coalesce(ph.finding='confirmed' AND ph.observed_location_id IS DISTINCT FROM a.location_id,false) location_changed,
  t.technical_at,t.source technical_source,(lower(btrim(a.category))=ANY(cats) OR t.asset_id IS NOT NULL OR pf.asset_id IS NOT NULL) technical_required,
  coalesce(t.technical_at BETWEEN now()-make_interval(days=>tech_days) AND now(),false) technical_ok,
  CASE WHEN r.observed_at BETWEEN now()-make_interval(days=>tech_days) AND now() THEN r.ram_gib END ram_gib,
  CASE WHEN d.observed_at BETWEEN now()-make_interval(days=>tech_days) AND now() THEN d.free_disk_gib END free_disk_gib,
  coalesce(pf.expired,false) pair_expired,coalesce(pf.waiting,false) pair_waiting,coalesce(pf.stale,false) pair_stale,coalesce(pf.suspended,false) sync_suspended
 FROM active_assets a LEFT JOIN physical ph ON ph.asset_id=a.id LEFT JOIN technical t ON t.asset_id=a.id
 LEFT JOIN ram r ON r.asset_id=a.id LEFT JOIN disk d ON d.asset_id=a.id LEFT JOIN pair_flags pf ON pf.asset_id=a.id
 ), scored AS MATERIALIZED (
 SELECT f.*,
  round(100.0*((CASE WHEN identity_ok THEN 30 ELSE 0 END)+(CASE WHEN location_ok THEN 20 ELSE 0 END)+(CASE WHEN physical_ok THEN 20 ELSE 0 END)+(CASE WHEN technical_required AND technical_ok THEN 20 ELSE 0 END))/(70+CASE WHEN technical_required THEN 20 ELSE 0 END))::integer score,
  array_remove(ARRAY[
   CASE WHEN NOT identity_ok THEN 'no_identifier' END,
   CASE WHEN NOT location_ok THEN 'no_location' END,
   CASE WHEN physical_at IS NULL THEN 'physical_missing' END,
   CASE WHEN physical_at IS NOT NULL AND physical_at<now()-make_interval(days=>phys_days) THEN 'physical_stale' END,
   CASE WHEN physical_at IS NOT NULL AND (physical_finding<>'confirmed' OR location_changed) THEN 'physical_discrepancy' END,
   CASE WHEN condition IN ('damaged','needs_maintenance') THEN 'physical_condition' END,
   CASE WHEN technical_required AND technical_at IS NULL THEN 'technical_missing' END,
   CASE WHEN technical_required AND technical_at IS NOT NULL AND NOT technical_ok THEN 'technical_stale' END,
   CASE WHEN ram_gib IS NOT NULL AND ram_gib<ram_threshold THEN 'low_ram' END,
   CASE WHEN free_disk_gib IS NOT NULL AND free_disk_gib<disk_threshold THEN 'low_disk' END,
   CASE WHEN pair_expired THEN 'pair_expired' END,CASE WHEN pair_waiting THEN 'pair_waiting' END,CASE WHEN pair_stale THEN 'pair_stale' END,CASE WHEN sync_suspended THEN 'sync_suspended' END
  ],NULL) alerts
 FROM flags f
 ), filtered AS MATERIALIZED (
 SELECT id,name,category,status,patrimony,code,location,score,physical_at,physical_finding,technical_at,technical_source,technical_required,ram_gib,free_disk_gib,alerts FROM scored
 WHERE (p_filter='all' OR (p_filter='attention' AND cardinality(alerts)>0) OR (p_filter='complete' AND score=100 AND cardinality(alerts)=0) OR p_filter=ANY(alerts))
 AND (p_query='' OR strpos(lower(name),lower(p_query))>0 OR strpos(lower(category),lower(p_query))>0 OR strpos(lower(patrimony),lower(p_query))>0 OR strpos(lower(coalesce(code,'')),lower(p_query))>0)
 ), page AS (
 SELECT * FROM filtered ORDER BY score,name,id LIMIT p_limit OFFSET p_offset
 ), summary AS (
 SELECT count(*) total,round(avg(score))::integer average_score,count(*) FILTER(WHERE cardinality(alerts)>0) attention,count(*) FILTER(WHERE score=100 AND cardinality(alerts)=0) complete,
 count(*) FILTER(WHERE technical_required) technical_expected,count(*) FILTER(WHERE technical_required AND technical_ok) technical_current,count(*) FILTER(WHERE physical_ok) physical_current
 FROM scored
 ), counts AS (
 SELECT coalesce(jsonb_object_agg(alert,n),'{}'::jsonb) data FROM (SELECT alert,count(*) n FROM scored CROSS JOIN LATERAL unnest(alerts) alert GROUP BY alert) x
 ), categories AS (
 SELECT coalesce(jsonb_agg(category ORDER BY category),'[]'::jsonb) data FROM (SELECT DISTINCT category FROM active_assets ORDER BY category LIMIT 100)c
 )
 SELECT jsonb_build_object('settings',settings,'summary',to_jsonb(summary)||jsonb_build_object('retired',(SELECT count(*) FROM inventory.assets WHERE organization_id=p_org AND status='retired')),'alerts',counts.data,'categories',categories.data,'filtered_total',(SELECT count(*) FROM filtered),
 'items',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY score,name,id) FROM page),'[]'::jsonb),'limit',p_limit,'offset',p_offset,'as_of',now()) INTO result FROM summary,counts,categories;
 RETURN result;
END
$fn$;
REVOKE ALL ON FUNCTION inventory.quality_settings_v1(uuid),inventory.save_quality_settings_v1(uuid,integer,integer,integer,integer,text[]),inventory.quality_dashboard_v1(uuid,text,text,integer,integer) FROM PUBLIC,inventory_app;
GRANT EXECUTE ON FUNCTION inventory.save_quality_settings_v1(uuid,integer,integer,integer,integer,text[]),inventory.quality_dashboard_v1(uuid,text,text,integer,integer) TO inventory_app;
COMMIT;
