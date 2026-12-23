-- Additive custody ledger; no change to assets or central grants.
BEGIN;
CREATE TABLE inventory.custody_settings(organization_id uuid PRIMARY KEY,enabled boolean NOT NULL DEFAULT false,updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE inventory.asset_custodies(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),asset_id uuid NOT NULL,
 recipient_id uuid NOT NULL,recipient_name text NOT NULL CHECK(length(btrim(recipient_name)) BETWEEN 1 AND 160),
 asset_name text NOT NULL,asset_patrimony text,asset_code text,
 delivered_by uuid NOT NULL,delivered_at timestamptz NOT NULL DEFAULT now(),expected_return date,
 condition_out text NOT NULL CHECK(length(btrim(condition_out)) BETWEEN 3 AND 500),
 purpose text NOT NULL CHECK(length(btrim(purpose)) BETWEEN 3 AND 500),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','returned','cancelled')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),accepted_at timestamptz,
 closed_by uuid,closed_at timestamptz,close_note text,
 PRIMARY KEY(organization_id,id),FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id),
 CHECK((state IN ('returned','cancelled'))=(closed_at IS NOT NULL AND closed_by IS NOT NULL AND close_note IS NOT NULL)),
 CHECK((state IN ('accepted','returned'))=(accepted_at IS NOT NULL))
);
CREATE UNIQUE INDEX custody_one_open ON inventory.asset_custodies(organization_id,asset_id) WHERE state IN ('pending','accepted');
CREATE INDEX custody_by_recipient ON inventory.asset_custodies(organization_id,recipient_id,delivered_at DESC);
CREATE INDEX custody_by_org ON inventory.asset_custodies(organization_id,delivered_at DESC,id);
CREATE TABLE inventory.custody_audit(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),custody_id uuid,
 kind text NOT NULL CHECK(kind IN ('enabled','disabled','delivered','accepted','returned','cancelled')),
 actor_id uuid NOT NULL,actor_role text NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),FOREIGN KEY(organization_id,custody_id) REFERENCES inventory.asset_custodies(organization_id,id)
);
ALTER TABLE inventory.custody_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.custody_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_custodies ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.asset_custodies FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.custody_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.custody_audit FORCE ROW LEVEL SECURITY;
CREATE POLICY custody_settings_scope ON inventory.custody_settings USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY custody_scope ON inventory.asset_custodies USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY custody_audit_scope ON inventory.custody_audit USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.custody_settings,inventory.asset_custodies,inventory.custody_audit FROM PUBLIC,inventory_app;
CREATE FUNCTION inventory.custody_config_v1(p_org uuid,p_enabled boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;old_enabled boolean;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_enabled IS NULL THEN RAISE EXCEPTION 'invalid_custody' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('custody:'||p_org::text,0));
 SELECT enabled INTO old_enabled FROM inventory.custody_settings WHERE organization_id=p_org;
 IF coalesce(old_enabled,false) IS DISTINCT FROM p_enabled THEN
 INSERT INTO inventory.custody_settings VALUES(p_org,p_enabled,actor,now()) ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled,updated_by=actor,updated_at=now();
 INSERT INTO inventory.custody_audit(organization_id,kind,actor_id,actor_role) VALUES(p_org,CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END,actor,current_setting('inventory.actor_role'));
 END IF;RETURN jsonb_build_object('enabled',p_enabled);
END $fn$;
CREATE FUNCTION inventory.custody_open_v1(p_org uuid,p_asset uuid,p_recipient uuid,p_name text,p_due date,p_condition text,p_purpose text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;a inventory.assets%ROWTYPE;c inventory.asset_custodies%ROWTYPE;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 PERFORM pg_advisory_xact_lock(hashtextextended('custody:'||p_org::text,0));
 IF NOT EXISTS(SELECT 1 FROM inventory.custody_settings WHERE organization_id=p_org AND enabled) THEN RAISE EXCEPTION 'custody_disabled' USING ERRCODE='22023';END IF;
 IF p_recipient IS NULL OR p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 160 OR p_name~'[[:cntrl:]]' OR p_condition IS NULL OR length(btrim(p_condition)) NOT BETWEEN 3 AND 500 OR p_condition~'[[:cntrl:]]' OR p_purpose IS NULL OR length(btrim(p_purpose)) NOT BETWEEN 3 AND 500 OR p_purpose~'[[:cntrl:]]' OR p_due<(now() AT TIME ZONE 'America/Fortaleza')::date OR p_due>DATE '2200-12-31' THEN RAISE EXCEPTION 'invalid_custody' USING ERRCODE='22023';END IF;
 SELECT * INTO a FROM inventory.assets WHERE organization_id=p_org AND id=p_asset FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;
 IF a.status='retired' THEN RAISE EXCEPTION 'retired_asset' USING ERRCODE='22023';END IF;
 INSERT INTO inventory.asset_custodies(organization_id,asset_id,recipient_id,recipient_name,asset_name,asset_patrimony,asset_code,delivered_by,expected_return,condition_out,purpose)
 VALUES(p_org,p_asset,p_recipient,btrim(p_name),a.name,a.patrimony,(SELECT code FROM inventory.asset_labels WHERE organization_id=p_org AND asset_id=p_asset),actor,p_due,btrim(p_condition),btrim(p_purpose)) RETURNING * INTO c;
 INSERT INTO inventory.custody_audit(organization_id,custody_id,kind,actor_id,actor_role) VALUES(p_org,c.id,'delivered',actor,current_setting('inventory.actor_role'));
 RETURN jsonb_build_object('id',c.id,'state',c.state,'revision',c.revision);
END $fn$;
CREATE FUNCTION inventory.custody_transition_v1(p_org uuid,p_id uuid,p_revision int,p_action text,p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;c inventory.asset_custodies%ROWTYPE;next_state text;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin','operator','viewer']);
 IF p_action IS NULL OR p_action NOT IN ('accept','return','cancel') THEN RAISE EXCEPTION 'invalid_custody' USING ERRCODE='22023';END IF;
 IF p_action<>'accept' THEN PERFORM inventory.location_actor(p_org,ARRAY['master','institution_admin']);END IF;
 SELECT * INTO c FROM inventory.asset_custodies WHERE organization_id=p_org AND id=p_id FOR UPDATE;
 IF NOT FOUND OR (p_action='accept' AND c.recipient_id<>actor) THEN RAISE EXCEPTION 'custody_not_found' USING ERRCODE='22023';END IF;
 IF c.revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'stale_revision' USING ERRCODE='22023';END IF;
 IF p_action='accept' AND c.state='pending' AND p_note='' THEN
  UPDATE inventory.asset_custodies SET state='accepted',accepted_at=now(),revision=revision+1 WHERE organization_id=p_org AND id=p_id;next_state:='accepted';
 ELSIF ((p_action='return' AND c.state='accepted') OR (p_action='cancel' AND c.state='pending')) AND length(btrim(p_note)) BETWEEN 3 AND 500 AND p_note !~ '[[:cntrl:]]' THEN
  next_state:=CASE WHEN p_action='return' THEN 'returned' ELSE 'cancelled' END;
  UPDATE inventory.asset_custodies SET state=next_state,closed_by=actor,closed_at=now(),close_note=btrim(p_note),revision=revision+1 WHERE organization_id=p_org AND id=p_id;
 ELSE RAISE EXCEPTION 'custody_transition_invalid' USING ERRCODE='22023';END IF;
 INSERT INTO inventory.custody_audit(organization_id,custody_id,kind,actor_id,actor_role) VALUES(p_org,p_id,next_state,actor,current_setting('inventory.actor_role'));
 RETURN jsonb_build_object('id',p_id,'state',next_state,'revision',c.revision+1);
END $fn$;
CREATE FUNCTION inventory.custody_list_v1(p_org uuid,p_asset uuid,p_filter text,p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;admin boolean;result jsonb;today date:=(now() AT TIME ZONE 'America/Fortaleza')::date;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin','operator','viewer']);admin:=current_setting('inventory.actor_role') IN ('master','institution_admin');
 IF p_filter IS NULL OR p_filter NOT IN ('all','pending','accepted','overdue','returned','cancelled') OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'invalid_custody' USING ERRCODE='22023';END IF;
 WITH visible AS (SELECT * FROM inventory.asset_custodies c WHERE c.organization_id=p_org AND (admin OR c.recipient_id=actor) AND (p_asset IS NULL OR c.asset_id=p_asset)),
 page AS (SELECT * FROM visible WHERE p_filter='all' OR state=p_filter OR (p_filter='overdue' AND state IN ('pending','accepted') AND expected_return<today) ORDER BY delivered_at DESC,id LIMIT 21 OFFSET p_offset)
 SELECT jsonb_build_object('enabled',coalesce((SELECT enabled FROM inventory.custody_settings WHERE organization_id=p_org),false),'summary',jsonb_build_object('pending',count(*) FILTER(WHERE state='pending'),'accepted',count(*) FILTER(WHERE state='accepted'),'overdue',count(*) FILTER(WHERE state IN ('pending','accepted') AND expected_return<today),'returned',count(*) FILTER(WHERE state='returned')),'items',coalesce((SELECT jsonb_agg((to_jsonb(p)-'organization_id'-'recipient_id'-'delivered_by'-'closed_by')||jsonb_build_object('mine',p.recipient_id=actor) ORDER BY p.delivered_at DESC,p.id) FROM page p),'[]'::jsonb)) INTO result FROM visible;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION inventory.custody_config_v1(uuid,boolean),inventory.custody_open_v1(uuid,uuid,uuid,text,date,text,text),inventory.custody_transition_v1(uuid,uuid,int,text,text),inventory.custody_list_v1(uuid,uuid,text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory.custody_config_v1(uuid,boolean),inventory.custody_open_v1(uuid,uuid,uuid,text,date,text,text),inventory.custody_transition_v1(uuid,uuid,int,text,text),inventory.custody_list_v1(uuid,uuid,text,int) TO inventory_app;
CREATE FUNCTION inventory.custody_retirement_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
BEGIN
 IF NEW.status='retired' AND OLD.status IS DISTINCT FROM NEW.status AND EXISTS(SELECT 1 FROM inventory.asset_custodies WHERE organization_id=OLD.organization_id AND asset_id=OLD.id AND state IN ('pending','accepted')) THEN
 RAISE EXCEPTION 'custody_open' USING ERRCODE='23514';
 END IF;RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION inventory.custody_retirement_guard_v1() FROM PUBLIC,inventory_app;
CREATE TRIGGER custody_retirement_guard BEFORE UPDATE OF status ON inventory.assets FOR EACH ROW EXECUTE FUNCTION inventory.custody_retirement_guard_v1();
-- Ensure successive closes in the same transaction have chronological timestamps.
CREATE OR REPLACE FUNCTION inventory.close_physical_check_v1(p_org uuid,p_check uuid,p_note text)
RETURNS inventory.physical_checks LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE a uuid;c inventory.physical_checks%ROWTYPE;
BEGIN
 a:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'invalid_close_note' USING ERRCODE='22023';END IF;
 SELECT * INTO c FROM inventory.physical_checks WHERE organization_id=p_org AND id=p_check FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'check_not_found' USING ERRCODE='P0002';END IF;
 IF c.state<>'open' THEN RAISE EXCEPTION 'check_closed' USING ERRCODE='P0001';END IF;
 UPDATE inventory.physical_checks SET state='closed',closed_by=a,closed_at=clock_timestamp(),close_note=btrim(p_note) WHERE organization_id=p_org AND id=p_check RETURNING * INTO c;
 RETURN c;
END
$fn$;

COMMIT;
