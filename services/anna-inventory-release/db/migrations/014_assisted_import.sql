-- Additive assisted import. Existing assets never overwritten or merged.
BEGIN;
CREATE INDEX assets_serial_reconciliation ON inventory.assets(organization_id,lower(btrim(serial))) WHERE btrim(serial)<>'';
CREATE TABLE inventory.import_settings(organization_id uuid PRIMARY KEY,enabled boolean NOT NULL DEFAULT true,updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE inventory.import_events(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),request_id uuid,
 actor_id uuid NOT NULL,actor_role text NOT NULL CHECK(actor_role IN ('master','institution_admin')),
 kind text NOT NULL CHECK(kind IN ('enabled','disabled','imported')),
 input_hash text,selected_count integer,created_count integer,result jsonb,occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,request_id),
 CHECK((kind='imported')=(request_id IS NOT NULL AND input_hash IS NOT NULL AND selected_count IS NOT NULL AND created_count IS NOT NULL AND result IS NOT NULL))
);
CREATE INDEX import_events_recent ON inventory.import_events(organization_id,occurred_at DESC,id);
ALTER TABLE inventory.import_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.import_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.import_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.import_events FORCE ROW LEVEL SECURITY;
CREATE POLICY import_settings_scope ON inventory.import_settings USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY import_events_scope ON inventory.import_events USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.import_settings,inventory.import_events FROM PUBLIC,inventory_app;
-- Serialize only changes to asset identifiers with the import commit, per institution.
CREATE FUNCTION inventory.import_identity_lock_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,inventory AS $fn$
BEGIN
 IF TG_OP='INSERT' OR NEW.patrimony IS DISTINCT FROM OLD.patrimony OR NEW.serial IS DISTINCT FROM OLD.serial THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('inventory-import:'||NEW.organization_id::text,0));
 END IF;RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION inventory.import_identity_lock_v1() FROM PUBLIC,inventory_app;
CREATE TRIGGER inventory_import_identity_lock BEFORE INSERT OR UPDATE OF patrimony,serial ON inventory.assets FOR EACH ROW EXECUTE FUNCTION inventory.import_identity_lock_v1();
CREATE FUNCTION inventory.import_config_v1(p_org uuid,p_enabled boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;enabled_now boolean;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_enabled IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('inventory-import:'||p_org::text,0));END IF;
 SELECT enabled INTO enabled_now FROM inventory.import_settings WHERE organization_id=p_org;enabled_now:=coalesce(enabled_now,true);
 IF p_enabled IS NOT NULL AND p_enabled IS DISTINCT FROM enabled_now THEN
 INSERT INTO inventory.import_settings VALUES(p_org,p_enabled,actor,clock_timestamp()) ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled,updated_by=actor,updated_at=clock_timestamp();
 INSERT INTO inventory.import_events(organization_id,kind,actor_id,actor_role) VALUES(p_org,CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END,actor,current_setting('inventory.actor_role'));
 enabled_now:=p_enabled;
 END IF;
 RETURN jsonb_build_object('enabled',enabled_now,'history',coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY occurred_at DESC,id) FROM (SELECT id,kind,actor_role,occurred_at,selected_count,created_count FROM inventory.import_events WHERE organization_id=p_org ORDER BY occurred_at DESC,id LIMIT 20) h),'[]'::jsonb));
END $fn$;
CREATE FUNCTION inventory.import_plan_v1(p_org uuid,p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE plan jsonb;
BEGIN
 PERFORM inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_rows IS NULL OR jsonb_typeof(p_rows)<>'array' THEN RAISE EXCEPTION 'invalid_batch' USING ERRCODE='22023';END IF;
 IF jsonb_array_length(p_rows) NOT BETWEEN 1 AND 100 OR octet_length(p_rows::text)>300000 THEN RAISE EXCEPTION 'invalid_batch' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_rows) r WHERE jsonb_typeof(r)<>'object') THEN RAISE EXCEPTION 'invalid_rows' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_rows) r WHERE (SELECT count(*) FROM jsonb_object_keys(r))<>7 OR NOT (r ?& ARRAY['name','category','patrimony','serial','location','location_code','status']) OR EXISTS(SELECT 1 FROM jsonb_each(r) kv WHERE jsonb_typeof(value)<>'string' OR length(value#>>'{}')>500)) THEN RAISE EXCEPTION 'invalid_rows' USING ERRCODE='22023';END IF;
 WITH raw AS MATERIALIZED (
 SELECT ord::int row_number,btrim(r->>'name') name,btrim(r->>'category') category,btrim(r->>'patrimony') patrimony,btrim(r->>'serial') serial,btrim(r->>'location') location,upper(btrim(r->>'location_code')) location_code,btrim(r->>'status') status
 FROM jsonb_array_elements(p_rows) WITH ORDINALITY j(r,ord)
 ), marked AS (
 SELECT r.*,count(*) OVER(PARTITION BY lower(patrimony)) p_count,count(*) OVER(PARTITION BY lower(serial)) s_count FROM raw r
 ), matched AS (
 SELECT m.*,l.id location_id,l.path location_path,coalesce(hit.candidate_count,0) candidate_count,coalesce(hit.candidates,'[]'::jsonb) candidates
 FROM marked m LEFT JOIN inventory.locations l ON l.organization_id=p_org AND l.code=m.location_code AND l.active
 LEFT JOIN LATERAL(
 SELECT max(total) candidate_count,jsonb_agg(to_jsonb(x)-'total' ORDER BY x.id) candidates FROM (
 SELECT a.id,a.name,a.category,a.patrimony,a.serial,a.status,a.location,a.revision,lb.code,count(*) OVER() total
 FROM inventory.assets a LEFT JOIN inventory.asset_labels lb ON lb.organization_id=a.organization_id AND lb.asset_id=a.id
 WHERE a.organization_id=p_org AND ((m.patrimony<>'' AND lower(btrim(a.patrimony))=lower(m.patrimony)) OR (m.serial<>'' AND lower(btrim(a.serial))=lower(m.serial))) ORDER BY a.id LIMIT 5
 )x
 )hit ON true
 ), classified AS (
 SELECT row_number,name,category,patrimony,serial,location,location_code,status,location_id,location_path,candidate_count,candidates,
 CASE WHEN length(name) NOT BETWEEN 1 AND 200 OR length(category) NOT BETWEEN 1 AND 100 OR length(patrimony) NOT BETWEEN 1 AND 200 OR length(serial)>200 OR length(location)>200 OR length(location_code)>40 OR status NOT IN ('available','in_use','maintenance','stored','retired') OR (name||category||patrimony||serial||location||location_code||status)~'[[:cntrl:]]' THEN 'invalid_fields'
 WHEN location_code<>'' AND (location_id IS NULL OR location<>'' OR status='retired') THEN 'invalid_location'
 WHEN p_count>1 OR (serial<>'' AND s_count>1) THEN 'duplicate_in_file'
 WHEN candidate_count>0 THEN 'existing_match'
 ELSE 'ready' END reason FROM matched
 )
 SELECT jsonb_agg(to_jsonb(c) ORDER BY row_number) INTO plan FROM classified c;
 RETURN jsonb_build_object('items',plan,'fingerprint',md5(p_rows::text||'|'||plan::text),'ready',(SELECT count(*) FROM jsonb_array_elements(plan) x WHERE x->>'reason'='ready'),'total',jsonb_array_length(plan));
END $fn$;
CREATE FUNCTION inventory.import_assist_v1(p_org uuid,p_mode text,p_rows jsonb,p_selected integer[],p_request uuid,p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;cfg boolean;plan jsonb;selected integer[];input_hash text;prior inventory.import_events%ROWTYPE;rowdata jsonb;asset_id uuid;result jsonb:='[]'::jsonb;created bigint;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_mode IS NULL OR p_mode NOT IN ('preview','commit','legacy') THEN RAISE EXCEPTION 'invalid_batch' USING ERRCODE='22023';END IF;
 IF p_mode<>'preview' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('inventory-import:'||p_org::text,0));
  IF p_request IS NULL OR p_rows IS NULL OR jsonb_typeof(p_rows)<>'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 100 OR octet_length(p_rows::text)>300000 THEN RAISE EXCEPTION 'invalid_batch' USING ERRCODE='22023';END IF;
  IF p_mode='legacy' THEN SELECT array_agg(i) INTO selected FROM generate_series(1,jsonb_array_length(p_rows)) i;
  ELSE
   IF p_fingerprint IS NULL OR p_fingerprint!~'^[0-9a-f]{32}$' OR p_selected IS NULL OR cardinality(p_selected) NOT BETWEEN 1 AND 100 OR EXISTS(SELECT 1 FROM unnest(p_selected) n WHERE n IS NULL OR n<1 OR n>jsonb_array_length(p_rows)) OR (SELECT count(DISTINCT n) FROM unnest(p_selected) n)<>cardinality(p_selected) THEN RAISE EXCEPTION 'invalid_batch' USING ERRCODE='22023';END IF;
   SELECT array_agg(n ORDER BY n) INTO selected FROM unnest(p_selected) n;
  END IF;
  input_hash:=md5(p_rows::text||'|'||selected::text||'|'||coalesce(p_fingerprint,''));
  SELECT * INTO prior FROM inventory.import_events WHERE organization_id=p_org AND request_id=p_request;
  IF FOUND THEN
   IF prior.actor_id<>actor OR prior.input_hash<>input_hash THEN RAISE EXCEPTION 'import_replay_conflict' USING ERRCODE='22023';END IF;
   RETURN prior.result||jsonb_build_object('already_recorded',true);
  END IF;
 END IF;
 SELECT enabled INTO cfg FROM inventory.import_settings WHERE organization_id=p_org;IF NOT coalesce(cfg,true) THEN RAISE EXCEPTION 'import_disabled' USING ERRCODE='22023';END IF;
 plan:=inventory.import_plan_v1(p_org,p_rows);
 IF p_mode='preview' THEN RETURN plan;END IF;
 IF p_mode='commit' AND plan->>'fingerprint'<>p_fingerprint THEN RAISE EXCEPTION 'import_stale_preview' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(plan->'items') x WHERE (x->>'row_number')::int=ANY(selected) AND x->>'reason'<>'ready') THEN RAISE EXCEPTION 'import_conflict' USING ERRCODE='22023';END IF;
 FOR rowdata IN SELECT x FROM jsonb_array_elements(plan->'items') x WHERE (x->>'row_number')::int=ANY(selected) ORDER BY (x->>'row_number')::int LOOP
  INSERT INTO inventory.assets(organization_id,name,category,status,location,serial,patrimony)
  VALUES(p_org,rowdata->>'name',rowdata->>'category',rowdata->>'status',rowdata->>'location',rowdata->>'serial',rowdata->>'patrimony') RETURNING id INTO asset_id;
  IF rowdata->>'location_id' IS NOT NULL THEN
   PERFORM inventory.move_asset_v1(p_org,asset_id,(rowdata->>'location_id')::uuid,1,'Local inicial definido na importação assistida');
  END IF;
  result:=result||jsonb_build_array(jsonb_build_object('id',asset_id,'patrimony',rowdata->>'patrimony','row_number',(rowdata->>'row_number')::int));
 END LOOP;
 created:=jsonb_array_length(result);
 result:=jsonb_build_object('created',created,'items',result,'request_id',p_request,'already_recorded',false);
 INSERT INTO inventory.import_events(organization_id,request_id,actor_id,actor_role,kind,input_hash,selected_count,created_count,result) VALUES(p_org,p_request,actor,current_setting('inventory.actor_role'),'imported',input_hash,cardinality(selected),created,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION inventory.import_config_v1(uuid,boolean),inventory.import_plan_v1(uuid,jsonb),inventory.import_assist_v1(uuid,text,jsonb,integer[],uuid,text) FROM PUBLIC,inventory_app;
GRANT EXECUTE ON FUNCTION inventory.import_config_v1(uuid,boolean),inventory.import_assist_v1(uuid,text,jsonb,integer[],uuid,text) TO inventory_app;
COMMIT;
