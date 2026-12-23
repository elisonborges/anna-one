-- Consolidated administrative reporting, opt-in, no mutation to source data.
BEGIN;
CREATE TABLE inventory.report_settings(organization_id uuid PRIMARY KEY,enabled boolean NOT NULL DEFAULT false,updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE inventory.report_audit(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('enabled','disabled','csv','pdf')),
 actor_id uuid NOT NULL,actor_role text NOT NULL CHECK(actor_role IN ('master','institution_admin')),
 status_filter text,focus_filter text,filtered_count integer CHECK(filtered_count>=0),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(organization_id,id)
);
CREATE INDEX report_audit_latest ON inventory.report_audit(organization_id,occurred_at DESC,id);
ALTER TABLE inventory.report_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.report_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.report_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.report_audit FORCE ROW LEVEL SECURITY;
CREATE POLICY report_settings_scope ON inventory.report_settings USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY report_audit_scope ON inventory.report_audit USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.report_settings,inventory.report_audit FROM PUBLIC,inventory_app;
CREATE FUNCTION inventory.report_config_v1(p_org uuid,p_enabled boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;enabled_now boolean;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_enabled IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('inventory-reports:'||p_org::text,0));END IF;
 SELECT enabled INTO enabled_now FROM inventory.report_settings WHERE organization_id=p_org;
 enabled_now:=coalesce(enabled_now,false);
 IF p_enabled IS NOT NULL AND p_enabled IS DISTINCT FROM enabled_now THEN
 INSERT INTO inventory.report_settings VALUES(p_org,p_enabled,actor,clock_timestamp()) ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled,updated_by=actor,updated_at=clock_timestamp();
 INSERT INTO inventory.report_audit(organization_id,kind,actor_id,actor_role) VALUES(p_org,CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END,actor,current_setting('inventory.actor_role'));
 enabled_now:=p_enabled;
 END IF;
 RETURN jsonb_build_object('enabled',enabled_now,'history',coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY occurred_at DESC,id) FROM (SELECT id,kind,actor_role,occurred_at,filtered_count,status_filter,focus_filter FROM inventory.report_audit WHERE organization_id=p_org ORDER BY occurred_at DESC,id LIMIT 20) h),'[]'::jsonb));
END $fn$;
CREATE FUNCTION inventory.management_report_v1(p_org uuid,p_status text,p_category text,p_location text,p_query text,p_focus text,p_mode text,p_offset integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;today date:=(now() AT TIME ZONE 'America/Fortaleza')::date;quality jsonb;life jsonb;phys_days int;tech_days int;warranty_days int;cats text[];r jsonb;v_count int;lim int;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_status IS NULL OR p_status NOT IN ('all','available','in_use','maintenance','stored','retired') OR p_focus IS NULL OR p_focus NOT IN ('all','no_identifier','no_location','physical_attention','technical_attention','warranty_due','maintenance_overdue','custody_pending','custody_overdue') OR p_mode IS NULL OR p_mode NOT IN ('view','csv','pdf') OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR (p_mode<>'view' AND p_offset<>0) OR p_category IS NULL OR length(p_category)>100 OR p_location IS NULL OR length(p_location)>100 OR p_query IS NULL OR length(p_query)>100 OR (p_category||p_location||p_query)~'[[:cntrl:]]' THEN RAISE EXCEPTION 'invalid_report_filter' USING ERRCODE='22023';END IF;
 -- Serialize export issuance with disabling, without locking ordinary read views.
 IF p_mode<>'view' THEN PERFORM pg_advisory_xact_lock(hashtextextended('inventory-reports:'||p_org::text,0));END IF;
 IF NOT EXISTS(SELECT 1 FROM inventory.report_settings WHERE organization_id=p_org AND enabled) THEN RAISE EXCEPTION 'report_disabled' USING ERRCODE='22023';END IF;
 quality:=inventory.quality_settings_v1(p_org);life:=inventory.lifecycle_settings_v1(p_org);
 phys_days:=(quality->>'physical_days')::int;tech_days:=(quality->>'technical_days')::int;warranty_days:=(life->>'warranty_days')::int;
 SELECT coalesce(array_agg(x),ARRAY[]::text[]) INTO cats FROM jsonb_array_elements_text(quality->'technical_categories') x;
 lim:=CASE p_mode WHEN 'csv' THEN 2000 WHEN 'pdf' THEN 0 ELSE 30 END;
 WITH base AS MATERIALIZED (
 SELECT a.id,a.name,a.category,a.patrimony,a.serial,a.status,a.location_id,
 coalesce(loc.path,nullif(btrim(a.location),''),'Sem local') location,l.code,a.updated_at,
 (btrim(a.patrimony)<>'' OR btrim(a.serial)<>'') identifier_ok,
 (a.location_id IS NOT NULL AND coalesce(loc.active,false)) location_ok
 FROM inventory.assets a LEFT JOIN inventory.locations loc ON loc.organization_id=a.organization_id AND loc.id=a.location_id
 LEFT JOIN inventory.asset_labels l ON l.organization_id=a.organization_id AND l.asset_id=a.id
 WHERE a.organization_id=p_org
 AND (p_status='all' OR a.status=p_status)
 AND (p_category='' OR strpos(lower(a.category),lower(p_category))>0)
 AND (p_location='' OR strpos(lower(coalesce(loc.path,nullif(btrim(a.location),''),'Sem local')),lower(p_location))>0)
 AND (p_query='' OR strpos(lower(a.name),lower(p_query))>0 OR strpos(lower(a.patrimony),lower(p_query))>0 OR strpos(lower(a.serial),lower(p_query))>0 OR strpos(lower(coalesce(l.code,'')),lower(p_query))>0)
 ), closed_scope AS (
 SELECT s.asset_id,c.id check_id,c.closed_at FROM inventory.physical_snapshot s JOIN base b ON b.id=s.asset_id JOIN inventory.physical_checks c ON c.organization_id=s.organization_id AND c.id=s.check_id WHERE s.organization_id=p_org AND c.state='closed'
 UNION
 SELECT o.asset_id,c.id,c.closed_at FROM inventory.physical_observations o JOIN base b ON b.id=o.asset_id JOIN inventory.physical_checks c ON c.organization_id=o.organization_id AND c.id=o.check_id WHERE o.organization_id=p_org AND c.state='closed'
 ), recent AS (
 SELECT DISTINCT ON(asset_id) asset_id,check_id,closed_at FROM closed_scope ORDER BY asset_id,closed_at DESC,check_id DESC
 ), physical AS (
 SELECT s.asset_id,coalesce(o.finding,'not_found') finding,o.condition,o.observed_location_id,coalesce(o.observed_at,s.closed_at) physical_at
 FROM recent s LEFT JOIN LATERAL(SELECT finding,condition,observed_location_id,observed_at FROM inventory.physical_observations o WHERE o.organization_id=p_org AND o.check_id=s.check_id AND o.asset_id=s.asset_id ORDER BY revision DESC,observed_at DESC,id DESC LIMIT 1)o ON true
 ), technical AS (
 SELECT DISTINCT ON(t.asset_id) t.asset_id,t.observed_at technical_at,t.source technical_source
 FROM inventory.technical_reports t JOIN base b ON b.id=t.asset_id
 WHERE t.organization_id=p_org AND t.source IN ('portable-windows','infra-rc8') ORDER BY t.asset_id,t.observed_at DESC,t.id DESC
 ), plans AS (
 SELECT p.asset_id,min(p.next_due) next_due,count(*) FILTER(WHERE p.next_due<today) overdue_plans
 FROM inventory.maintenance_plans p JOIN base b ON b.id=p.asset_id WHERE p.organization_id=p_org AND p.active GROUP BY p.asset_id
 ), rows AS MATERIALIZED (
 SELECT b.id,b.name,b.category,b.patrimony,b.serial,b.code,b.status,b.location,b.updated_at,b.identifier_ok,b.location_ok,
 ph.physical_at,CASE WHEN b.status='retired' THEN 'not_applicable' WHEN ph.physical_at IS NULL THEN 'missing'
 WHEN ph.finding<>'confirmed' OR ph.observed_location_id IS NULL OR ph.observed_location_id IS DISTINCT FROM b.location_id THEN 'discrepancy'
 WHEN ph.condition IN ('damaged','needs_maintenance') THEN 'condition'
 WHEN ph.physical_at NOT BETWEEN now()-make_interval(days=>phys_days) AND now() THEN 'stale' ELSE 'current' END physical_state,
 t.technical_at,t.technical_source,CASE WHEN b.status='retired' THEN 'not_applicable'
 WHEN t.technical_at IS NOT NULL THEN CASE WHEN t.technical_at BETWEEN now()-make_interval(days=>tech_days) AND now() THEN 'current' ELSE 'stale' END
 WHEN lower(btrim(b.category))=ANY(cats) OR EXISTS(SELECT 1 FROM inventory.device_pairs p WHERE p.organization_id=p_org AND p.asset_id=b.id AND p.revoked_at IS NULL) THEN 'missing' ELSE 'not_applicable' END technical_state,
 lc.warranty_end,lc.review_on,p.next_due,coalesce(p.overdue_plans,0) overdue_plans,
 coalesce(c.state,'none') custody_state,c.expected_return,
 (b.status<>'retired' AND coalesce(lc.warranty_end<=today+warranty_days,false)) warranty_due,
 coalesce(c.expected_return<today,false) custody_overdue
 FROM base b LEFT JOIN physical ph ON ph.asset_id=b.id LEFT JOIN technical t ON t.asset_id=b.id
 LEFT JOIN inventory.asset_lifecycle lc ON lc.organization_id=p_org AND lc.asset_id=b.id LEFT JOIN plans p ON p.asset_id=b.id
 LEFT JOIN inventory.asset_custodies c ON c.organization_id=p_org AND c.asset_id=b.id AND c.state IN ('pending','accepted')
 ), filtered AS MATERIALIZED (
 SELECT * FROM rows WHERE p_focus='all'
 OR (status<>'retired' AND ((p_focus='no_identifier' AND NOT identifier_ok) OR (p_focus='no_location' AND NOT location_ok)
 OR (p_focus='physical_attention' AND physical_state NOT IN ('current','not_applicable'))
 OR (p_focus='technical_attention' AND technical_state IN ('missing','stale'))
 OR (p_focus='warranty_due' AND warranty_due) OR (p_focus='maintenance_overdue' AND overdue_plans>0)))
 OR (p_focus='custody_pending' AND custody_state='pending') OR (p_focus='custody_overdue' AND custody_overdue)
 ), summary AS (
 SELECT count(*)::int total,count(*) FILTER(WHERE status<>'retired') active,count(*) FILTER(WHERE status='retired') retired,
 count(*) FILTER(WHERE status='available') available,count(*) FILTER(WHERE status='in_use') in_use,count(*) FILTER(WHERE status='maintenance') maintenance,count(*) FILTER(WHERE status='stored') stored,
 count(*) FILTER(WHERE status<>'retired' AND NOT identifier_ok) no_identifier,count(*) FILTER(WHERE status<>'retired' AND NOT location_ok) no_location,
 count(*) FILTER(WHERE physical_state NOT IN ('current','not_applicable')) physical_attention,count(*) FILTER(WHERE technical_state IN ('missing','stale')) technical_attention,
 count(*) FILTER(WHERE warranty_due) warranty_due,count(*) FILTER(WHERE status<>'retired' AND overdue_plans>0) maintenance_overdue,
 count(*) FILTER(WHERE custody_state='pending') custody_pending,count(*) FILTER(WHERE custody_state='accepted') custody_accepted,count(*) FILTER(WHERE custody_overdue) custody_overdue
 FROM filtered
 ), by_category AS (
 SELECT category label,count(*) n FROM filtered GROUP BY category ORDER BY n DESC,label LIMIT 12
 ), by_location AS (
 SELECT location label,count(*) n FROM filtered GROUP BY location ORDER BY n DESC,label LIMIT 12
 ), page AS (
 SELECT * FROM filtered ORDER BY lower(name),id LIMIT lim OFFSET p_offset
 )
 SELECT jsonb_build_object('as_of',now(),'today',today,'summary',to_jsonb(summary),'categories',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY n DESC,label) FROM by_category x),'[]'::jsonb),'locations',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY n DESC,label) FROM by_location x),'[]'::jsonb),
 'items',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY lower(name),id) FROM page),'[]'::jsonb),'offset',p_offset,'limit',lim,'thresholds',jsonb_build_object('physical_days',phys_days,'technical_days',tech_days,'warranty_days',warranty_days)) INTO r FROM summary;
 v_count:=(r->'summary'->>'total')::int;
 IF p_mode='csv' AND v_count>2000 THEN RAISE EXCEPTION 'report_too_large' USING ERRCODE='22023';END IF;
 IF p_mode<>'view' THEN
 INSERT INTO inventory.report_audit(organization_id,kind,actor_id,actor_role,status_filter,focus_filter,filtered_count)
 VALUES(p_org,p_mode,actor,current_setting('inventory.actor_role'),p_status,p_focus,v_count);
 END IF;
 RETURN r;
END $fn$;
REVOKE ALL ON FUNCTION inventory.report_config_v1(uuid,boolean),inventory.management_report_v1(uuid,text,text,text,text,text,text,integer) FROM PUBLIC,inventory_app;
GRANT EXECUTE ON FUNCTION inventory.report_config_v1(uuid,boolean),inventory.management_report_v1(uuid,text,text,text,text,text,text,integer) TO inventory_app;
COMMIT;
