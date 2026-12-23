-- Physical inventory independent of assets: snapshot, append-only observations, closure.
BEGIN;
CREATE TABLE inventory.physical_checks(
 organization_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 3 AND 160),
 location_id uuid,scope_label text NOT NULL,state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','closed')),
 expected_count integer NOT NULL DEFAULT 0 CHECK(expected_count BETWEEN 0 AND 10000),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),closed_by uuid,closed_at timestamptz,close_note text,
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,location_id) REFERENCES inventory.locations(organization_id,id),
 CHECK((state='open' AND closed_at IS NULL AND closed_by IS NULL AND close_note IS NULL) OR (state='closed' AND closed_at IS NOT NULL AND closed_by IS NOT NULL AND close_note IS NOT NULL AND length(btrim(close_note)) BETWEEN 3 AND 500))
);
CREATE UNIQUE INDEX one_open_physical_check ON inventory.physical_checks(organization_id) WHERE state='open';
CREATE TABLE inventory.physical_snapshot(
 organization_id uuid NOT NULL,check_id uuid NOT NULL,asset_id uuid NOT NULL,code text NOT NULL,
 asset_name text NOT NULL,patrimony text NOT NULL,expected_location_id uuid,expected_label text NOT NULL,asset_status text NOT NULL,asset_revision bigint NOT NULL,
 PRIMARY KEY(organization_id,check_id,asset_id),UNIQUE(organization_id,check_id,code),
 FOREIGN KEY(organization_id,check_id) REFERENCES inventory.physical_checks(organization_id,id),
 FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id),
 FOREIGN KEY(organization_id,expected_location_id) REFERENCES inventory.locations(organization_id,id)
);
CREATE TABLE inventory.physical_observations(
 organization_id uuid NOT NULL,check_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),
 code text NOT NULL CHECK(code ~ '^INV-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$'),
 asset_id uuid,asset_name text,patrimony text,expected_location_id uuid,expected_label text,asset_status text,
 observed_location_id uuid,observed_label text NOT NULL,
 finding text NOT NULL CHECK(finding IN ('confirmed','location_mismatch','location_unknown','unexpected_asset','unrecognized')),
 condition text NOT NULL CHECK(condition IN ('ok','damaged','needs_maintenance','not_assessed')),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=500),revision integer NOT NULL CHECK(revision>=1),
 correction_reason text,actor_id uuid NOT NULL,actor_role text NOT NULL CHECK(actor_role IN ('master','institution_admin','operator')),observed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,check_id,id),UNIQUE(organization_id,check_id,code,revision),
 FOREIGN KEY(organization_id,check_id) REFERENCES inventory.physical_checks(organization_id,id),
 FOREIGN KEY(organization_id,asset_id) REFERENCES inventory.assets(organization_id,id),
 FOREIGN KEY(organization_id,observed_location_id) REFERENCES inventory.locations(organization_id,id),
 CHECK((revision=1 AND correction_reason IS NULL) OR (revision>1 AND correction_reason IS NOT NULL AND length(btrim(correction_reason)) BETWEEN 3 AND 500))
);
CREATE INDEX physical_obs_latest_idx ON inventory.physical_observations(organization_id,check_id,code,revision DESC);
ALTER TABLE inventory.physical_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.physical_checks FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.physical_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.physical_snapshot FORCE ROW LEVEL SECURITY;
ALTER TABLE inventory.physical_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.physical_observations FORCE ROW LEVEL SECURITY;
CREATE POLICY physical_check_tenant ON inventory.physical_checks USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY physical_snapshot_tenant ON inventory.physical_snapshot USING(organization_id::text=current_setting('inventory.organization_id',true));
CREATE POLICY physical_observation_tenant ON inventory.physical_observations USING(organization_id::text=current_setting('inventory.organization_id',true));
REVOKE ALL ON inventory.physical_checks,inventory.physical_snapshot,inventory.physical_observations FROM PUBLIC,inventory_app;
GRANT SELECT ON inventory.physical_checks,inventory.physical_snapshot,inventory.physical_observations TO inventory_app;

CREATE FUNCTION inventory.create_physical_check_v1(p_org uuid,p_title text,p_location uuid)
RETURNS inventory.physical_checks LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE a uuid; loc inventory.locations%ROWTYPE; c inventory.physical_checks%ROWTYPE; scope_name text:='Toda a organização'; n integer;
BEGIN
 a:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);p_title:=btrim(p_title);
 IF p_title IS NULL OR length(p_title) NOT BETWEEN 3 AND 160 THEN RAISE EXCEPTION 'invalid_check' USING ERRCODE='22023';END IF;
 IF p_location IS NOT NULL THEN SELECT * INTO loc FROM inventory.locations WHERE organization_id=p_org AND id=p_location AND active;IF NOT FOUND THEN RAISE EXCEPTION 'invalid_location' USING ERRCODE='P0002';END IF;scope_name:=loc.path;END IF;
 INSERT INTO inventory.physical_checks(organization_id,title,location_id,scope_label,created_by) VALUES(p_org,p_title,p_location,scope_name,a) RETURNING * INTO c;
 WITH RECURSIVE locs AS (
  SELECT id FROM inventory.locations WHERE organization_id=p_org AND id=p_location
  UNION ALL SELECT l.id FROM inventory.locations l JOIN locs t ON l.parent_id=t.id WHERE l.organization_id=p_org
 )
 INSERT INTO inventory.physical_snapshot(organization_id,check_id,asset_id,code,asset_name,patrimony,expected_location_id,expected_label,asset_status,asset_revision)
 SELECT p_org,c.id,x.id,l.code,x.name,x.patrimony,x.location_id,x.location,x.status,x.revision
 FROM inventory.assets x LEFT JOIN inventory.asset_labels l ON l.organization_id=x.organization_id AND l.asset_id=x.id
 WHERE x.organization_id=p_org AND x.status<>'retired' AND (p_location IS NULL OR x.location_id IN(SELECT id FROM locs));
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n>10000 THEN RAISE EXCEPTION 'check_too_large' USING ERRCODE='P0001';END IF;
 UPDATE inventory.physical_checks SET expected_count=n WHERE organization_id=p_org AND id=c.id RETURNING * INTO c;
 RETURN c;
END
$fn$;

CREATE FUNCTION inventory.record_physical_observation_v1(p_org uuid,p_check uuid,p_code text,p_location uuid,p_condition text,p_note text,p_previous integer,p_correction text)
RETURNS inventory.physical_observations LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE a uuid;r text;c inventory.physical_checks%ROWTYPE;old inventory.physical_observations%ROWTYPE;s inventory.physical_snapshot%ROWTYPE;l inventory.locations%ROWTYPE;x inventory.assets%ROWTYPE;o inventory.physical_observations%ROWTYPE;
 aid uuid;nm text;pat text;eloc uuid;elabel text;ast text;finding_code text;actual text:='Não informado';next_revision integer:=1;
BEGIN
 a:=inventory.location_actor(p_org,ARRAY['master','institution_admin','operator']);r:=current_setting('inventory.actor_role',true);
 IF p_code IS NULL OR p_code !~ '^INV-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$' OR p_condition IS NULL OR p_condition NOT IN ('ok','damaged','needs_maintenance','not_assessed') OR length(coalesce(p_note,''))>500 THEN RAISE EXCEPTION 'invalid_observation' USING ERRCODE='22023';END IF;
 SELECT * INTO c FROM inventory.physical_checks WHERE organization_id=p_org AND id=p_check FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'check_not_found' USING ERRCODE='P0002';END IF;
 IF c.state<>'open' THEN RAISE EXCEPTION 'check_closed' USING ERRCODE='P0001';END IF;
 SELECT * INTO old FROM inventory.physical_observations WHERE organization_id=p_org AND check_id=p_check AND code=p_code ORDER BY revision DESC LIMIT 1;
 IF FOUND THEN
  IF p_previous IS NULL THEN RAISE EXCEPTION 'duplicate_scan' USING ERRCODE='P0001';END IF;
  IF r NOT IN ('master','institution_admin') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
  IF p_previous<>old.revision THEN RAISE EXCEPTION 'stale_observation' USING ERRCODE='P0001';END IF;
  IF p_correction IS NULL OR length(btrim(p_correction)) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'invalid_correction' USING ERRCODE='22023';END IF;
  next_revision:=old.revision+1;
 ELSE
  IF p_previous IS NOT NULL OR p_correction IS NOT NULL THEN RAISE EXCEPTION 'invalid_correction' USING ERRCODE='22023';END IF;
 END IF;
 IF p_location IS NOT NULL THEN SELECT * INTO l FROM inventory.locations WHERE organization_id=p_org AND id=p_location AND active;IF NOT FOUND THEN RAISE EXCEPTION 'invalid_location' USING ERRCODE='P0002';END IF;actual:=l.path;END IF;
 SELECT * INTO s FROM inventory.physical_snapshot WHERE organization_id=p_org AND check_id=p_check AND code=p_code;
 IF FOUND THEN
  aid:=s.asset_id;nm:=s.asset_name;pat:=s.patrimony;eloc:=s.expected_location_id;elabel:=s.expected_label;ast:=s.asset_status;
  finding_code:=CASE WHEN eloc IS NULL OR p_location IS NULL THEN 'location_unknown' WHEN eloc=p_location THEN 'confirmed' ELSE 'location_mismatch' END;
 ELSE
  SELECT b.* INTO x FROM inventory.asset_labels al JOIN inventory.assets b ON b.organization_id=al.organization_id AND b.id=al.asset_id WHERE al.organization_id=p_org AND al.code=p_code;
  IF FOUND THEN aid:=x.id;nm:=x.name;pat:=x.patrimony;eloc:=x.location_id;elabel:=x.location;ast:=x.status;finding_code:='unexpected_asset';
  ELSE finding_code:='unrecognized';END IF;
 END IF;
 INSERT INTO inventory.physical_observations(organization_id,check_id,code,asset_id,asset_name,patrimony,expected_location_id,expected_label,asset_status,observed_location_id,observed_label,finding,condition,note,revision,correction_reason,actor_id,actor_role)
 VALUES(p_org,p_check,p_code,aid,nm,pat,eloc,elabel,ast,p_location,actual,finding_code,p_condition,coalesce(btrim(p_note),''),next_revision,CASE WHEN next_revision>1 THEN btrim(p_correction) ELSE NULL END,a,r) RETURNING * INTO o;
 RETURN o;
END
$fn$;

CREATE FUNCTION inventory.close_physical_check_v1(p_org uuid,p_check uuid,p_note text)
RETURNS inventory.physical_checks LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE a uuid;c inventory.physical_checks%ROWTYPE;
BEGIN
 a:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 IF p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'invalid_close_note' USING ERRCODE='22023';END IF;
 SELECT * INTO c FROM inventory.physical_checks WHERE organization_id=p_org AND id=p_check FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'check_not_found' USING ERRCODE='P0002';END IF;
 IF c.state<>'open' THEN RAISE EXCEPTION 'check_closed' USING ERRCODE='P0001';END IF;
 UPDATE inventory.physical_checks SET state='closed',closed_by=a,closed_at=now(),close_note=btrim(p_note) WHERE organization_id=p_org AND id=p_check RETURNING * INTO c;
 RETURN c;
END
$fn$;

-- Read-only, RLS-scoped snapshot plus latest observation; original versions remain available.
CREATE FUNCTION inventory.physical_report_v1(p_org uuid,p_check uuid)
RETURNS TABLE(code text,asset_id uuid,asset_name text,patrimony text,expected_location_id uuid,expected_label text,asset_status text,
 observed_location_id uuid,observed_label text,finding text,condition text,note text,revision integer,actor_id uuid,actor_role text,observed_at timestamptz,expected boolean,correction_reason text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,inventory AS $fn$
 WITH s AS (SELECT * FROM inventory.physical_snapshot WHERE organization_id=p_org AND check_id=p_check),
 o AS (SELECT DISTINCT ON(p.code) p.* FROM inventory.physical_observations p WHERE p.organization_id=p_org AND p.check_id=p_check ORDER BY p.code,p.revision DESC)
 SELECT coalesce(s.code,o.code),coalesce(s.asset_id,o.asset_id),coalesce(s.asset_name,o.asset_name),coalesce(s.patrimony,o.patrimony),
 coalesce(s.expected_location_id,o.expected_location_id),coalesce(s.expected_label,o.expected_label),coalesce(s.asset_status,o.asset_status),
 o.observed_location_id,o.observed_label,coalesce(o.finding,CASE WHEN c.state='closed' THEN 'not_found' ELSE 'pending' END),
 o.condition,o.note,o.revision,o.actor_id,o.actor_role,o.observed_at,s.code IS NOT NULL,o.correction_reason
 FROM s FULL JOIN o ON s.code=o.code
 JOIN inventory.physical_checks c ON c.organization_id=p_org AND c.id=p_check
$fn$;
REVOKE ALL ON FUNCTION inventory.create_physical_check_v1(uuid,text,uuid),inventory.record_physical_observation_v1(uuid,uuid,text,uuid,text,text,integer,text),inventory.close_physical_check_v1(uuid,uuid,text),inventory.physical_report_v1(uuid,uuid) FROM PUBLIC,inventory_app;
GRANT EXECUTE ON FUNCTION inventory.create_physical_check_v1(uuid,text,uuid),inventory.record_physical_observation_v1(uuid,uuid,text,uuid,text,text,integer,text),inventory.close_physical_check_v1(uuid,uuid,text),inventory.physical_report_v1(uuid,uuid) TO inventory_app;
COMMIT;
