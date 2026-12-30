-- Isolated, additive commercial provisioning registry; no Portal/Business tables changed.
CREATE SCHEMA IF NOT EXISTS anna_commerce_provisioning;
REVOKE ALL ON SCHEMA anna_commerce_provisioning FROM PUBLIC;
DO $role$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anna_commerce_issuer') THEN
    CREATE ROLE anna_commerce_issuer NOLOGIN;
  END IF;
END $role$;
GRANT USAGE ON SCHEMA anna_commerce_provisioning TO anna_commerce_issuer;

-- Maintained only by schema owner; pilot scope is hard-limited independently of the Worker.
CREATE TABLE IF NOT EXISTS anna_commerce_provisioning.pilot_scopes(
  organization uuid NOT NULL, store uuid NOT NULL, active boolean NOT NULL DEFAULT true,
  PRIMARY KEY(organization,store)
);
CREATE TABLE IF NOT EXISTS anna_commerce_provisioning.installations(
  organization uuid NOT NULL, store uuid NOT NULL, instance uuid NOT NULL, responsible uuid NOT NULL,
  status text NOT NULL CHECK(status IN ('active','revoked')), revision integer NOT NULL DEFAULT 1 CHECK(revision>=1),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(organization,store,instance), UNIQUE(instance)
);
CREATE TABLE IF NOT EXISTS anna_commerce_provisioning.grants(
  organization uuid NOT NULL, store uuid NOT NULL, instance uuid NOT NULL, jti uuid PRIMARY KEY,
  responsible uuid NOT NULL, installation_revision integer NOT NULL, issued_at bigint NOT NULL, expires_at bigint NOT NULL,
  key_id text NOT NULL CHECK(key_id ~ '^[A-Za-z0-9_-]{1,32}$'),
  digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
  CHECK(issued_at>0 AND expires_at>issued_at AND expires_at-issued_at<=2592000),
  UNIQUE(organization,store,instance,issued_at),
  FOREIGN KEY(organization,store,instance) REFERENCES anna_commerce_provisioning.installations(organization,store,instance)
);
CREATE TABLE IF NOT EXISTS anna_commerce_provisioning.events(
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization uuid NOT NULL, store uuid NOT NULL,
  instance uuid NOT NULL, actor uuid NOT NULL, action text NOT NULL CHECK(action IN ('register','revoke','enable','issue')),
  revision integer NOT NULL, reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 240),
  at timestamptz NOT NULL DEFAULT clock_timestamp(), grant_id uuid,
  FOREIGN KEY(organization,store,instance) REFERENCES anna_commerce_provisioning.installations(organization,store,instance)
);
CREATE INDEX IF NOT EXISTS commerce_events_scope_time ON anna_commerce_provisioning.events(organization,store,instance,at DESC);

CREATE OR REPLACE FUNCTION anna_commerce_provisioning.register_installation(p_org uuid,p_store uuid,p_instance uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_provisioning AS $fn$
DECLARE r anna_commerce_provisioning.installations%ROWTYPE; created integer;
BEGIN
  IF p_org IS NULL OR p_store IS NULL OR p_instance IS NULL OR p_actor IS NULL THEN RAISE EXCEPTION 'invalid_scope'; END IF;
  IF NOT EXISTS(SELECT 1 FROM anna_commerce_provisioning.pilot_scopes WHERE organization=p_org AND store=p_store AND active) THEN RAISE EXCEPTION 'pilot_scope_denied'; END IF;
  INSERT INTO anna_commerce_provisioning.installations(organization,store,instance,responsible,status)
    VALUES(p_org,p_store,p_instance,p_actor,'active') ON CONFLICT(instance) DO NOTHING;
  GET DIAGNOSTICS created = ROW_COUNT;
  SELECT * INTO r FROM anna_commerce_provisioning.installations WHERE organization=p_org AND store=p_store AND instance=p_instance FOR UPDATE;
  IF NOT FOUND OR r.responsible<>p_actor THEN RAISE EXCEPTION 'installation_scope_conflict'; END IF;
  IF created=1 THEN INSERT INTO anna_commerce_provisioning.events(organization,store,instance,actor,action,revision,reason)
    VALUES(p_org,p_store,p_instance,p_actor,'register',r.revision,'Cadastro explícito do piloto'); END IF;
  RETURN to_jsonb(r);
END $fn$;

CREATE OR REPLACE FUNCTION anna_commerce_provisioning.get_installation(p_org uuid,p_store uuid,p_instance uuid,p_actor uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_provisioning AS $fn$
 SELECT to_jsonb(i) FROM anna_commerce_provisioning.installations i
 WHERE i.organization=p_org AND i.store=p_store AND i.instance=p_instance AND i.responsible=p_actor
 AND EXISTS(SELECT 1 FROM anna_commerce_provisioning.pilot_scopes a WHERE a.organization=p_org AND a.store=p_store AND a.active)
$fn$;

CREATE OR REPLACE FUNCTION anna_commerce_provisioning.set_installation_status(p_org uuid,p_store uuid,p_instance uuid,p_actor uuid,p_revision integer,p_status text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_provisioning AS $fn$
DECLARE r anna_commerce_provisioning.installations%ROWTYPE;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM anna_commerce_provisioning.pilot_scopes WHERE organization=p_org AND store=p_store AND active) THEN RAISE EXCEPTION 'pilot_scope_denied'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('active','revoked') OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 240 THEN RAISE EXCEPTION 'invalid_status_change'; END IF;
  SELECT * INTO r FROM anna_commerce_provisioning.installations WHERE organization=p_org AND store=p_store AND instance=p_instance AND responsible=p_actor FOR UPDATE;
  IF NOT FOUND OR p_revision IS NULL OR r.revision<>p_revision THEN RAISE EXCEPTION 'installation_revision_conflict'; END IF;
  IF r.status=p_status THEN RETURN to_jsonb(r); END IF;
  UPDATE anna_commerce_provisioning.installations SET status=p_status,revision=revision+1,changed_at=clock_timestamp()
    WHERE organization=p_org AND store=p_store AND instance=p_instance RETURNING * INTO r;
  INSERT INTO anna_commerce_provisioning.events(organization,store,instance,actor,action,revision,reason)
    VALUES(p_org,p_store,p_instance,p_actor,CASE WHEN p_status='revoked' THEN 'revoke' ELSE 'enable' END,r.revision,btrim(p_reason));
  RETURN to_jsonb(r);
END $fn$;

CREATE OR REPLACE FUNCTION anna_commerce_provisioning.record_grant(p_org uuid,p_store uuid,p_instance uuid,p_actor uuid,p_revision integer,p_jti uuid,p_issued bigint,p_expires bigint,p_key text,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_provisioning AS $fn$
DECLARE r anna_commerce_provisioning.installations%ROWTYPE; epoch bigint; previous bigint;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM anna_commerce_provisioning.pilot_scopes WHERE organization=p_org AND store=p_store AND active) THEN RAISE EXCEPTION 'pilot_scope_denied'; END IF;
  SELECT * INTO r FROM anna_commerce_provisioning.installations WHERE organization=p_org AND store=p_store AND instance=p_instance AND responsible=p_actor FOR UPDATE;
  IF NOT FOUND OR r.status<>'active' OR p_revision IS NULL OR p_revision<>r.revision THEN RAISE EXCEPTION 'installation_not_active'; END IF;
  epoch=extract(epoch from clock_timestamp())::bigint;
  IF p_jti IS NULL OR p_issued IS NULL OR p_expires IS NULL OR abs(p_issued-epoch)>300 OR p_expires<=p_issued OR p_expires-p_issued>2592000 THEN RAISE EXCEPTION 'invalid_grant_time'; END IF;
  SELECT max(issued_at) INTO previous FROM anna_commerce_provisioning.grants WHERE organization=p_org AND store=p_store AND instance=p_instance;
  IF previous IS NOT NULL AND p_issued<=previous THEN RAISE EXCEPTION 'grant_not_newer'; END IF;
  INSERT INTO anna_commerce_provisioning.grants(organization,store,instance,jti,responsible,installation_revision,issued_at,expires_at,key_id,digest)
    VALUES(p_org,p_store,p_instance,p_jti,p_actor,p_revision,p_issued,p_expires,p_key,p_digest);
  INSERT INTO anna_commerce_provisioning.events(organization,store,instance,actor,action,revision,reason,grant_id)
    VALUES(p_org,p_store,p_instance,p_actor,'issue',p_revision,'Concessão assinada registrada',p_jti);
  RETURN jsonb_build_object('jti',p_jti,'revision',p_revision,'issuedAt',p_issued,'expiresAt',p_expires);
END $fn$;

REVOKE ALL ON ALL TABLES IN SCHEMA anna_commerce_provisioning FROM PUBLIC,anna_commerce_issuer;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA anna_commerce_provisioning FROM PUBLIC,anna_commerce_issuer;
GRANT EXECUTE ON FUNCTION anna_commerce_provisioning.register_installation(uuid,uuid,uuid,uuid) TO anna_commerce_issuer;
GRANT EXECUTE ON FUNCTION anna_commerce_provisioning.get_installation(uuid,uuid,uuid,uuid) TO anna_commerce_issuer;
GRANT EXECUTE ON FUNCTION anna_commerce_provisioning.set_installation_status(uuid,uuid,uuid,uuid,integer,text,text) TO anna_commerce_issuer;
GRANT EXECUTE ON FUNCTION anna_commerce_provisioning.record_grant(uuid,uuid,uuid,uuid,integer,uuid,bigint,bigint,text,text) TO anna_commerce_issuer;
