-- Additive asset lifecycle, warranty and recurring maintenance.
BEGIN;
CREATE TABLE inventory.lifecycle_settings(
 organization_id uuid PRIMARY KEY,enabled boolean NOT NULL DEFAULT false,warranty_days integer NOT NULL CHECK(warranty_days BETWEEN 1 AND 365),
 maintenance_days integer NOT NULL CHECK(maintenance_days BETWEEN 1 AND 365),updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE inventory.asset_lifecycle(
 organization_id uuid NOT NULL,asset_id uuid NOT NULL,acquired_on date,in_service_on date,warranty_start date,warranty_end date,review_on date,
 provider text NOT NULL DEFAULT '' CHECK(length(provider)<=120),warranty_ref text NOT NULL DEFAULT '' CHECK(length(warranty_ref)<=120),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,asset_id),FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id),
 CHECK(acquired_on IS NULL OR in_service_on IS NULL OR acquired_on<=in_service_on),CHECK(warranty_start IS NULL OR warranty_end IS NULL OR warranty_start<=warranty_end)
);
CREATE TABLE inventory.maintenance_plans(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),asset_id uuid NOT NULL,title text NOT NULL CHECK(length(btrim(title)) BETWEEN 3 AND 160),
 cadence_days integer NOT NULL CHECK(cadence_days BETWEEN 1 AND 3650),next_due date NOT NULL,active boolean NOT NULL DEFAULT true,
 last_completed_on date,revision integer NOT NULL DEFAULT 1 CHECK(revision>0),created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id)
);
CREATE UNIQUE INDEX maintenance_plan_active_title ON inventory.maintenance_plans(organization_id,asset_id,lower(btrim(title))) WHERE active;
CREATE INDEX maintenance_plan_due ON inventory.maintenance_plans(organization_id,next_due,asset_id) WHERE active;
CREATE TABLE inventory.maintenance_runs(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),plan_id uuid NOT NULL,asset_id uuid NOT NULL,request_id uuid NOT NULL,
 revision_before integer NOT NULL,due_on date NOT NULL,completed_on date NOT NULL,next_due date NOT NULL,outcome text NOT NULL CHECK(outcome IN ('ok','needs_followup')),
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 3 AND 1000),actor_id uuid NOT NULL,actor_role text NOT NULL CHECK(actor_role IN ('master','institution_admin','operator')),occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,plan_id,request_id),UNIQUE(organization_id,plan_id,revision_before),
 FOREIGN KEY(organization_id,plan_id) REFERENCES inventory.maintenance_plans(organization_id,id),FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id)
);
CREATE INDEX maintenance_runs_latest ON inventory.maintenance_runs(organization_id,plan_id,revision_before DESC);
CREATE TABLE inventory.lifecycle_audit(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),asset_id uuid,plan_id uuid,kind text NOT NULL CHECK(kind IN ('settings','lifecycle','plan_created','plan_edited','plan_completed')),
 actor_id uuid NOT NULL,actor_role text NOT NULL CHECK(actor_role IN ('master','institution_admin','operator')),reason text NOT NULL CHECK(length(reason)<=500),
 before_value jsonb,after_value jsonb NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id),FOREIGN KEY(organization_id,plan_id) REFERENCES inventory.maintenance_plans(organization_id,id)
);
CREATE INDEX lifecycle_audit_history ON inventory.lifecycle_audit(organization_id,asset_id,occurred_at DESC,id);
ALTER TABLE inventory.lifecycle_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.lifecycle_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_lifecycle FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.maintenance_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.maintenance_plans FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.maintenance_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.maintenance_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.lifecycle_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.lifecycle_audit FORCE ROW LEVEL SECURITY;
CREATE POLICY lifecycle_settings_tenant ON inventory.lifecycle_settings USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY asset_lifecycle_tenant ON inventory.asset_lifecycle USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY maintenance_plans_tenant ON inventory.maintenance_plans USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY maintenance_runs_tenant ON inventory.maintenance_runs USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY lifecycle_audit_tenant ON inventory.lifecycle_audit USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.lifecycle_settings,inventory.asset_lifecycle,inventory.maintenance_plans,inventory.maintenance_runs,inventory.lifecycle_audit FROM PUBLIC,inventory_app;
GRANT SELECT ON inventory.lifecycle_settings,inventory.asset_lifecycle,inventory.maintenance_plans,inventory.maintenance_runs,inventory.lifecycle_audit TO inventory_app;
CREATE FUNCTION inventory.lifecycle_settings_v1(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
 SELECT coalesce((SELECT jsonb_build_object('enabled',enabled,'warranty_days',warranty_days,'maintenance_days',maintenance_days) FROM inventory.lifecycle_settings WHERE organization_id=p_org),'{"enabled":false,"warranty_days":30,"maintenance_days":14}'::jsonb)
$fn$;
CREATE FUNCTION inventory.lifecycle_audit_v1(p_org uuid,p_asset uuid,p_plan uuid,p_kind text,p_actor uuid,p_reason text,p_before jsonb,p_after jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
 INSERT INTO inventory.lifecycle_audit(organization_id,asset_id,plan_id,kind,actor_id,actor_role,reason,before_value,after_value)
 VALUES(p_org,p_asset,p_plan,p_kind,p_actor,current_setting('inventory.actor_role'),p_reason,p_before,p_after)
$fn$;
CREATE FUNCTION inventory.save_lifecycle_settings_v1(p_org uuid,p_enabled boolean,p_warranty integer,p_maintenance integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;b jsonb;a jsonb;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_enabled IS NULL OR p_warranty IS NULL OR p_warranty NOT BETWEEN 1 AND 365 OR p_maintenance IS NULL OR p_maintenance NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'invalid_lifecycle_settings' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-lifecycle:'||p_org::text,0));
 b:=inventory.lifecycle_settings_v1(p_org);a:=jsonb_build_object('enabled',p_enabled,'warranty_days',p_warranty,'maintenance_days',p_maintenance);
 IF b IS DISTINCT FROM a THEN
 INSERT INTO inventory.lifecycle_settings(organization_id,enabled,warranty_days,maintenance_days,updated_by) VALUES(p_org,p_enabled,p_warranty,p_maintenance,actor)
 ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled,warranty_days=excluded.warranty_days,maintenance_days=excluded.maintenance_days,updated_by=excluded.updated_by,updated_at=now();
 PERFORM inventory.lifecycle_audit_v1(p_org,NULL,NULL,'settings',actor,'Configuração institucional',b,a);
 END IF;RETURN a;
END
$fn$;
CREATE FUNCTION inventory.lifecycle_enabled_v1(p_org uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-lifecycle:'||p_org::text,0));
 IF NOT EXISTS(SELECT 1 FROM inventory.lifecycle_settings WHERE organization_id=p_org AND enabled) THEN RAISE EXCEPTION 'lifecycle_disabled' USING ERRCODE='22023';END IF;
END
$fn$;
CREATE FUNCTION inventory.lifecycle_valid_date_v1(p_date date)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
 SELECT p_date IS NULL OR p_date BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'
$fn$;
CREATE FUNCTION inventory.save_asset_lifecycle_v1(p_org uuid,p_asset uuid,p_revision integer,p_acquired date,p_in_service date,p_start date,p_end date,p_review date,p_provider text,p_ref text,p_reason text)
RETURNS inventory.asset_lifecycle LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;old inventory.asset_lifecycle%ROWTYPE;r inventory.asset_lifecycle%ROWTYPE;today date:=(now() AT TIME ZONE 'America/Fortaleza')::date;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);PERFORM inventory.lifecycle_enabled_v1(p_org);
 IF p_revision IS NULL OR p_revision<0 OR NOT inventory.lifecycle_valid_date_v1(p_acquired) OR NOT inventory.lifecycle_valid_date_v1(p_in_service) OR NOT inventory.lifecycle_valid_date_v1(p_start) OR NOT inventory.lifecycle_valid_date_v1(p_end) OR NOT inventory.lifecycle_valid_date_v1(p_review)
 OR p_acquired>today OR p_in_service>today OR p_acquired>p_in_service OR p_start>p_end OR p_review<p_acquired OR p_provider IS NULL OR length(p_provider)>120 OR p_provider~'[[:cntrl:]]' OR p_ref IS NULL OR length(p_ref)>120 OR p_ref~'[[:cntrl:]]' OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason~'[[:cntrl:]]' THEN RAISE EXCEPTION 'invalid_lifecycle' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM inventory.assets WHERE organization_id=p_org AND id=p_asset FOR SHARE;IF NOT FOUND THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;
 SELECT * INTO old FROM inventory.asset_lifecycle WHERE organization_id=p_org AND asset_id=p_asset;
 IF coalesce(old.revision,0)<>p_revision THEN RAISE EXCEPTION 'stale_revision' USING ERRCODE='22023';END IF;
 IF old.revision IS NOT NULL AND ROW(old.acquired_on,old.in_service_on,old.warranty_start,old.warranty_end,old.review_on,old.provider,old.warranty_ref) IS NOT DISTINCT FROM ROW(p_acquired,p_in_service,p_start,p_end,p_review,btrim(p_provider),btrim(p_ref)) THEN RETURN old;END IF;
 INSERT INTO inventory.asset_lifecycle(organization_id,asset_id,acquired_on,in_service_on,warranty_start,warranty_end,review_on,provider,warranty_ref,updated_by)
 VALUES(p_org,p_asset,p_acquired,p_in_service,p_start,p_end,p_review,btrim(p_provider),btrim(p_ref),actor)
 ON CONFLICT(organization_id,asset_id) DO UPDATE SET acquired_on=excluded.acquired_on,in_service_on=excluded.in_service_on,warranty_start=excluded.warranty_start,warranty_end=excluded.warranty_end,review_on=excluded.review_on,provider=excluded.provider,warranty_ref=excluded.warranty_ref,revision=inventory.asset_lifecycle.revision+1,updated_by=excluded.updated_by,updated_at=now() RETURNING * INTO r;
 PERFORM inventory.lifecycle_audit_v1(p_org,p_asset,NULL,'lifecycle',actor,btrim(p_reason),CASE WHEN old.revision IS NULL THEN NULL ELSE to_jsonb(old) END,to_jsonb(r));RETURN r;
END
$fn$;
CREATE FUNCTION inventory.save_maintenance_plan_v1(p_org uuid,p_asset uuid,p_plan uuid,p_revision integer,p_title text,p_cadence integer,p_due date,p_active boolean,p_reason text)
RETURNS inventory.maintenance_plans LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;asset_status text;old inventory.maintenance_plans%ROWTYPE;r inventory.maintenance_plans%ROWTYPE;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);PERFORM inventory.lifecycle_enabled_v1(p_org);
 IF p_revision IS NULL OR p_revision<0 OR p_title IS NULL OR length(btrim(p_title)) NOT BETWEEN 3 AND 160 OR p_title~'[[:cntrl:]]' OR p_cadence IS NULL OR p_cadence NOT BETWEEN 1 AND 3650 OR p_due IS NULL OR NOT inventory.lifecycle_valid_date_v1(p_due) OR p_active IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason~'[[:cntrl:]]' THEN RAISE EXCEPTION 'invalid_maintenance_plan' USING ERRCODE='22023';END IF;
 SELECT status INTO asset_status FROM inventory.assets WHERE organization_id=p_org AND id=p_asset FOR SHARE;
 IF asset_status IS NULL THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;
 IF asset_status='retired' AND (p_plan IS NULL OR p_active) THEN RAISE EXCEPTION 'retired_asset' USING ERRCODE='22023';END IF;
 IF p_plan IS NULL THEN
  IF p_revision<>0 OR NOT p_active THEN RAISE EXCEPTION 'invalid_maintenance_plan' USING ERRCODE='22023';END IF;
  IF (SELECT count(*) FROM inventory.maintenance_plans WHERE organization_id=p_org AND asset_id=p_asset)>=100 THEN RAISE EXCEPTION 'maintenance_quota' USING ERRCODE='22023';END IF;
  INSERT INTO inventory.maintenance_plans(organization_id,asset_id,title,cadence_days,next_due,created_by) VALUES(p_org,p_asset,btrim(p_title),p_cadence,p_due,actor) RETURNING * INTO r;
  PERFORM inventory.lifecycle_audit_v1(p_org,p_asset,r.id,'plan_created',actor,btrim(p_reason),NULL,to_jsonb(r));
 ELSE
  SELECT * INTO old FROM inventory.maintenance_plans WHERE organization_id=p_org AND asset_id=p_asset AND id=p_plan FOR UPDATE;
  IF old.id IS NULL THEN RAISE EXCEPTION 'plan_not_found' USING ERRCODE='22023';END IF;
  IF old.revision<>p_revision THEN RAISE EXCEPTION 'stale_revision' USING ERRCODE='22023';END IF;
  IF old.last_completed_on IS NOT NULL AND p_due<=old.last_completed_on THEN RAISE EXCEPTION 'invalid_maintenance_plan' USING ERRCODE='22023';END IF;
  IF ROW(old.title,old.cadence_days,old.next_due,old.active) IS NOT DISTINCT FROM ROW(btrim(p_title),p_cadence,p_due,p_active) THEN RETURN old;END IF;
  UPDATE inventory.maintenance_plans SET title=btrim(p_title),cadence_days=p_cadence,next_due=p_due,active=p_active,revision=revision+1,updated_at=now() WHERE organization_id=p_org AND id=p_plan RETURNING * INTO r;
  PERFORM inventory.lifecycle_audit_v1(p_org,p_asset,r.id,'plan_edited',actor,btrim(p_reason),to_jsonb(old),to_jsonb(r));
 END IF;RETURN r;
END
$fn$;
CREATE FUNCTION inventory.complete_maintenance_v1(p_org uuid,p_asset uuid,p_plan uuid,p_revision integer,p_request uuid,p_completed date,p_outcome text,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;asset_status text;old inventory.maintenance_plans%ROWTYPE;r inventory.maintenance_plans%ROWTYPE;run inventory.maintenance_runs%ROWTYPE;today date:=(now() AT TIME ZONE 'America/Fortaleza')::date;next_date date;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin','operator']);PERFORM inventory.lifecycle_enabled_v1(p_org);
 IF p_revision IS NULL OR p_revision<1 OR p_request IS NULL OR p_completed IS NULL OR NOT inventory.lifecycle_valid_date_v1(p_completed) OR p_completed>today OR p_outcome IS NULL OR p_outcome NOT IN ('ok','needs_followup') OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 3 AND 1000 OR p_note~'[[:cntrl:]]' THEN RAISE EXCEPTION 'invalid_maintenance_completion' USING ERRCODE='22023';END IF;
 SELECT status INTO asset_status FROM inventory.assets WHERE organization_id=p_org AND id=p_asset FOR SHARE;
 IF asset_status IS NULL THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;
 SELECT * INTO old FROM inventory.maintenance_plans WHERE organization_id=p_org AND asset_id=p_asset AND id=p_plan FOR UPDATE;
 IF old.id IS NULL THEN RAISE EXCEPTION 'plan_not_found' USING ERRCODE='22023';END IF;
 SELECT * INTO run FROM inventory.maintenance_runs WHERE organization_id=p_org AND plan_id=p_plan AND request_id=p_request;
 IF run.id IS NOT NULL THEN
  IF run.revision_before<>p_revision OR run.completed_on<>p_completed OR run.outcome<>p_outcome OR run.note<>btrim(p_note) THEN RAISE EXCEPTION 'maintenance_conflict' USING ERRCODE='22023';END IF;
  RETURN jsonb_build_object('status','already_recorded','run_id',run.id,'plan',to_jsonb(old));
 END IF;
 IF asset_status='retired' THEN RAISE EXCEPTION 'retired_asset' USING ERRCODE='22023';END IF;
 IF NOT old.active THEN RAISE EXCEPTION 'plan_inactive' USING ERRCODE='22023';END IF;
 IF old.revision<>p_revision THEN RAISE EXCEPTION 'stale_revision' USING ERRCODE='22023';END IF;
 IF old.last_completed_on IS NOT NULL AND p_completed<=old.last_completed_on THEN RAISE EXCEPTION 'invalid_maintenance_completion' USING ERRCODE='22023';END IF;
 next_date:=p_completed+old.cadence_days;IF NOT inventory.lifecycle_valid_date_v1(next_date) THEN RAISE EXCEPTION 'invalid_maintenance_completion' USING ERRCODE='22023';END IF;
 INSERT INTO inventory.maintenance_runs(organization_id,plan_id,asset_id,request_id,revision_before,due_on,completed_on,next_due,outcome,note,actor_id,actor_role)
 VALUES(p_org,p_plan,p_asset,p_request,p_revision,old.next_due,p_completed,next_date,p_outcome,btrim(p_note),actor,current_setting('inventory.actor_role')) RETURNING * INTO run;
 UPDATE inventory.maintenance_plans SET last_completed_on=p_completed,next_due=next_date,revision=revision+1,updated_at=now() WHERE organization_id=p_org AND id=p_plan RETURNING * INTO r;
 PERFORM inventory.lifecycle_audit_v1(p_org,p_asset,p_plan,'plan_completed',actor,'Execução preventiva',to_jsonb(old),jsonb_build_object('plan',to_jsonb(r),'run',to_jsonb(run)));
 RETURN jsonb_build_object('status','recorded','run_id',run.id,'plan',to_jsonb(r));
END
$fn$;
CREATE FUNCTION inventory.lifecycle_dashboard_v1(p_org uuid,p_filter text,p_query text,p_limit integer,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE s jsonb;today date:=(now() AT TIME ZONE 'America/Fortaleza')::date;wd integer;md integer;r jsonb;
BEGIN
 PERFORM inventory.location_actor(p_org,ARRAY['master','institution_admin','operator','viewer']);
 IF p_filter IS NULL OR p_filter NOT IN ('all','warranty_expiring','warranty_expired','maintenance_due','maintenance_overdue','review_due','review_overdue','missing_lifecycle','followup') OR p_query IS NULL OR length(p_query)>100 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid_lifecycle_filter' USING ERRCODE='22023';END IF;
 s:=inventory.lifecycle_settings_v1(p_org);wd:=(s->>'warranty_days')::integer;md:=(s->>'maintenance_days')::integer;
 WITH plan_totals AS (
 SELECT p.asset_id,count(*) AS active_plans,min(p.next_due) next_due,count(*) FILTER(WHERE p.next_due<today) overdue,count(*) FILTER(WHERE p.next_due BETWEEN today AND today+md) due,
 bool_or(coalesce(last.outcome='needs_followup',false)) followup
 FROM inventory.maintenance_plans p LEFT JOIN LATERAL(SELECT outcome FROM inventory.maintenance_runs m WHERE m.organization_id=p_org AND m.plan_id=p.id ORDER BY m.revision_before DESC LIMIT 1) last ON true
 WHERE p.organization_id=p_org AND p.active GROUP BY p.asset_id
 ), items AS MATERIALIZED (
 SELECT a.id,a.name,a.category,a.patrimony,l.code,a.status,lc.acquired_on,lc.in_service_on,lc.warranty_start,lc.warranty_end,lc.review_on,
 coalesce(p.active_plans,0) active_plans,p.next_due,coalesce(p.overdue,0) overdue,coalesce(p.due,0) due,coalesce(p.followup,false) followup,
 array_remove(ARRAY[CASE WHEN lc.warranty_end BETWEEN today AND today+wd THEN 'warranty_expiring' END,CASE WHEN lc.warranty_end<today THEN 'warranty_expired' END,
 CASE WHEN coalesce(p.due,0)>0 THEN 'maintenance_due' END,CASE WHEN coalesce(p.overdue,0)>0 THEN 'maintenance_overdue' END,
 CASE WHEN lc.review_on BETWEEN today AND today+wd THEN 'review_due' END,CASE WHEN lc.review_on<today THEN 'review_overdue' END,
 CASE WHEN lc.acquired_on IS NULL AND lc.in_service_on IS NULL AND lc.warranty_end IS NULL AND lc.review_on IS NULL THEN 'missing_lifecycle' END,
 CASE WHEN p.followup THEN 'followup' END],NULL) alerts
 FROM inventory.assets a LEFT JOIN inventory.asset_lifecycle lc ON lc.organization_id=a.organization_id AND lc.asset_id=a.id LEFT JOIN inventory.asset_labels l ON l.organization_id=a.organization_id AND l.asset_id=a.id LEFT JOIN plan_totals p ON p.asset_id=a.id
 WHERE a.organization_id=p_org AND a.status<>'retired'
 ), filtered AS MATERIALIZED (
 SELECT * FROM items WHERE (p_filter='all' OR p_filter=ANY(alerts)) AND (p_query='' OR strpos(lower(name),lower(p_query))>0 OR strpos(lower(category),lower(p_query))>0 OR strpos(lower(patrimony),lower(p_query))>0 OR strpos(lower(coalesce(code,'')),lower(p_query))>0)
 ), page AS (
 SELECT * FROM filtered ORDER BY overdue DESC,next_due NULLS LAST,warranty_end NULLS LAST,name,id LIMIT p_limit OFFSET p_offset
 ), summary AS (
 SELECT count(*) total,count(*) FILTER(WHERE 'warranty_expiring'=ANY(alerts)) warranty_expiring,count(*) FILTER(WHERE 'warranty_expired'=ANY(alerts)) warranty_expired,
 coalesce(sum(active_plans),0) active_plans,coalesce(sum(overdue),0) maintenance_overdue,coalesce(sum(due),0) maintenance_due,count(*) FILTER(WHERE followup) followup,
 count(*) FILTER(WHERE 'review_due'=ANY(alerts)) review_due,count(*) FILTER(WHERE 'review_overdue'=ANY(alerts)) review_overdue,count(*) FILTER(WHERE 'missing_lifecycle'=ANY(alerts)) missing_lifecycle FROM items
 )
 SELECT jsonb_build_object('settings',s,'summary',to_jsonb(summary),'filtered_total',(SELECT count(*) FROM filtered),'items',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY overdue DESC,next_due NULLS LAST,warranty_end NULLS LAST,name,id) FROM page),'[]'::jsonb),'offset',p_offset,'limit',p_limit,'today',today) INTO r FROM summary;RETURN r;
END
$fn$;
REVOKE ALL ON FUNCTION inventory.lifecycle_settings_v1(uuid),inventory.lifecycle_audit_v1(uuid,uuid,uuid,text,uuid,text,jsonb,jsonb),inventory.save_lifecycle_settings_v1(uuid,boolean,integer,integer),inventory.lifecycle_enabled_v1(uuid),inventory.lifecycle_valid_date_v1(date),inventory.save_asset_lifecycle_v1(uuid,uuid,integer,date,date,date,date,date,text,text,text),inventory.save_maintenance_plan_v1(uuid,uuid,uuid,integer,text,integer,date,boolean,text),inventory.complete_maintenance_v1(uuid,uuid,uuid,integer,uuid,date,text,text),inventory.lifecycle_dashboard_v1(uuid,text,text,integer,integer) FROM PUBLIC,inventory_app;
GRANT EXECUTE ON FUNCTION inventory.save_lifecycle_settings_v1(uuid,boolean,integer,integer),inventory.save_asset_lifecycle_v1(uuid,uuid,integer,date,date,date,date,date,text,text,text),inventory.save_maintenance_plan_v1(uuid,uuid,uuid,integer,text,integer,date,boolean,text),inventory.complete_maintenance_v1(uuid,uuid,uuid,integer,uuid,date,text,text),inventory.lifecycle_dashboard_v1(uuid,text,text,integer,integer) TO inventory_app;
COMMIT;
