-- Additive LAB branch only; no production tables/roles changed.
BEGIN;
DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anna_commerce_lab_control') THEN CREATE ROLE anna_commerce_lab_control NOLOGIN; END IF; END $roles$;
CREATE TABLE IF NOT EXISTS anna_commerce_sync_lab.controls(
 portal_org uuid NOT NULL UNIQUE,lab_org text PRIMARY KEY CHECK(lab_org ~ '^lab-[a-z0-9-]{1,40}$'),enabled boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>=1),changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),changed_by uuid);
CREATE TABLE IF NOT EXISTS anna_commerce_sync_lab.control_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,lab_org text NOT NULL REFERENCES anna_commerce_sync_lab.controls(lab_org),actor uuid NOT NULL,
 revision integer NOT NULL,enabled boolean NOT NULL,reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 240),at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(lab_org,revision));
REVOKE ALL ON anna_commerce_sync_lab.controls,anna_commerce_sync_lab.control_events FROM PUBLIC;
INSERT INTO anna_commerce_sync_lab.controls(portal_org,lab_org,enabled) VALUES('2a17b944-5d32-426a-b73d-8ae2a870db86','lab-anna-one',false) ON CONFLICT(lab_org) DO NOTHING;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.control_context(p_portal uuid,p_lab text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
 SELECT to_jsonb(c) FROM anna_commerce_sync_lab.controls c WHERE c.portal_org=p_portal AND c.lab_org=p_lab
$fn$;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.set_control(p_portal uuid,p_lab text,p_actor uuid,p_revision integer,p_enabled boolean,p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
DECLARE r anna_commerce_sync_lab.controls%ROWTYPE;
BEGIN
 IF p_actor IS NULL OR p_enabled IS NULL OR p_revision IS NULL OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 240 THEN RAISE EXCEPTION 'invalid_control'; END IF;
 SELECT * INTO r FROM anna_commerce_sync_lab.controls c WHERE c.portal_org=p_portal AND c.lab_org=p_lab FOR UPDATE;
 IF NOT FOUND OR r.revision<>p_revision THEN RAISE EXCEPTION 'control_conflict'; END IF;
 IF r.enabled=p_enabled THEN RETURN to_jsonb(r); END IF;
 UPDATE anna_commerce_sync_lab.controls c SET enabled=p_enabled,revision=c.revision+1,changed_at=clock_timestamp(),changed_by=p_actor WHERE c.portal_org=p_portal AND c.lab_org=p_lab RETURNING * INTO r;
 INSERT INTO anna_commerce_sync_lab.control_events(lab_org,actor,revision,enabled,reason) VALUES(r.lab_org,p_actor,r.revision,r.enabled,trim(p_reason));
 RETURN to_jsonb(r);
END $fn$;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.key_for_enabled_pilot(p_org text,p_store text,p_instance uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
 SELECT anna_commerce_sync_lab.key_for_verified_service(p_org,p_store,p_instance) WHERE EXISTS(SELECT 1 FROM anna_commerce_sync_lab.controls c WHERE c.lab_org=p_org AND c.enabled)
$fn$;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.ingest_if_enabled(p_org text,p_store text,p_instance uuid,p_day date,p_revision integer,p_digest text,p_sales bigint,p_gross bigint,p_returns bigint,p_refunded bigint,p_net bigint,p_observed timestamptz) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
BEGIN
 PERFORM 1 FROM anna_commerce_sync_lab.controls c WHERE c.lab_org=p_org AND c.enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'pilot_paused'; END IF;
 RETURN anna_commerce_sync_lab.ingest_verified(p_org,p_store,p_instance,p_day,p_revision,p_digest,p_sales,p_gross,p_returns,p_refunded,p_net,p_observed);
END $fn$;
REVOKE ALL ON FUNCTION anna_commerce_sync_lab.control_context(uuid,text),anna_commerce_sync_lab.set_control(uuid,text,uuid,integer,boolean,text),anna_commerce_sync_lab.key_for_enabled_pilot(text,text,uuid),anna_commerce_sync_lab.ingest_if_enabled(text,text,uuid,date,integer,text,bigint,bigint,bigint,bigint,bigint,timestamptz) FROM PUBLIC;
GRANT USAGE ON SCHEMA anna_commerce_sync_lab TO anna_commerce_lab_control;
GRANT EXECUTE ON FUNCTION anna_commerce_sync_lab.control_context(uuid,text),anna_commerce_sync_lab.set_control(uuid,text,uuid,integer,boolean,text),anna_commerce_sync_lab.daily_for_authorized_service(text,date) TO anna_commerce_lab_control;
GRANT EXECUTE ON FUNCTION anna_commerce_sync_lab.key_for_enabled_pilot(text,text,uuid),anna_commerce_sync_lab.ingest_if_enabled(text,text,uuid,date,integer,text,bigint,bigint,bigint,bigint,bigint,timestamptz) TO anna_commerce_lab_ingest;
-- Legacy lab exercise role remains NOLOGIN; future public receiver gets a separate
-- role with only the guarded functions, not the unguarded laboratory functions.
DO $roles$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anna_commerce_lab_guarded_ingest') THEN CREATE ROLE anna_commerce_lab_guarded_ingest NOLOGIN; END IF; END $roles$;
GRANT USAGE ON SCHEMA anna_commerce_sync_lab TO anna_commerce_lab_guarded_ingest;
GRANT EXECUTE ON FUNCTION anna_commerce_sync_lab.key_for_enabled_pilot(text,text,uuid),anna_commerce_sync_lab.ingest_if_enabled(text,text,uuid,date,integer,text,bigint,bigint,bigint,bigint,bigint,timestamptz) TO anna_commerce_lab_guarded_ingest;
COMMIT;
