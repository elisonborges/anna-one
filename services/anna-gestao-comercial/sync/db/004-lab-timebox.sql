-- Pilot only: enforce a 30-minute activation window and scope at the database boundary.
BEGIN;
ALTER TABLE anna_commerce_sync_lab.controls ADD COLUMN IF NOT EXISTS expires_at timestamptz;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.control_context(p_portal uuid,p_lab text) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
 SELECT to_jsonb(c)||jsonb_build_object('enabled',c.enabled AND coalesce(c.expires_at>clock_timestamp(),false))
 FROM anna_commerce_sync_lab.controls c WHERE c.portal_org=p_portal AND c.lab_org=p_lab
 AND p_portal='2a17b944-5d32-426a-b73d-8ae2a870db86' AND p_lab='lab-anna-one'
$fn$;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.set_control(p_portal uuid,p_lab text,p_actor uuid,p_revision integer,p_enabled boolean,p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
DECLARE r anna_commerce_sync_lab.controls%ROWTYPE; current_enabled boolean; stamp timestamptz;
BEGIN
 IF p_portal IS DISTINCT FROM '2a17b944-5d32-426a-b73d-8ae2a870db86'::uuid OR p_lab IS DISTINCT FROM 'lab-anna-one' THEN RAISE EXCEPTION 'invalid_control_scope'; END IF;
 IF p_actor IS NULL OR p_enabled IS NULL OR p_revision IS NULL OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 240 THEN RAISE EXCEPTION 'invalid_control'; END IF;
 SELECT * INTO r FROM anna_commerce_sync_lab.controls c WHERE c.portal_org=p_portal AND c.lab_org=p_lab FOR UPDATE;
 IF NOT FOUND OR r.revision<>p_revision THEN RAISE EXCEPTION 'control_conflict'; END IF;
 stamp:=clock_timestamp();
 current_enabled:=r.enabled AND coalesce(r.expires_at>stamp,false);
 IF current_enabled=p_enabled THEN RETURN to_jsonb(r)||jsonb_build_object('enabled',current_enabled); END IF;
 UPDATE anna_commerce_sync_lab.controls c SET enabled=p_enabled,revision=c.revision+1,changed_at=stamp,changed_by=p_actor,expires_at=CASE WHEN p_enabled THEN stamp+interval '30 minutes' ELSE NULL END WHERE c.portal_org=p_portal AND c.lab_org=p_lab RETURNING * INTO r;
 INSERT INTO anna_commerce_sync_lab.control_events(lab_org,actor,revision,enabled,reason) VALUES(r.lab_org,p_actor,r.revision,r.enabled,trim(p_reason));
 RETURN to_jsonb(r);
END $fn$;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.key_for_enabled_pilot(p_org text,p_store text,p_instance uuid) RETURNS text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
 SELECT anna_commerce_sync_lab.key_for_verified_service(p_org,p_store,p_instance) WHERE p_org='lab-anna-one' AND EXISTS(SELECT 1 FROM anna_commerce_sync_lab.controls c WHERE c.lab_org=p_org AND c.enabled AND c.expires_at>clock_timestamp())
$fn$;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.ingest_if_enabled(p_org text,p_store text,p_instance uuid,p_day date,p_revision integer,p_digest text,p_sales bigint,p_gross bigint,p_returns bigint,p_refunded bigint,p_net bigint,p_observed timestamptz) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
DECLARE expires timestamptz;
BEGIN
 IF p_org IS DISTINCT FROM 'lab-anna-one' THEN RAISE EXCEPTION 'pilot_scope_denied'; END IF;
 SELECT c.expires_at INTO expires FROM anna_commerce_sync_lab.controls c WHERE c.lab_org=p_org AND c.enabled FOR SHARE;
 IF NOT FOUND OR expires IS NULL OR expires<=clock_timestamp() THEN RAISE EXCEPTION 'pilot_paused'; END IF;
 -- Wait for this installation before rechecking the clock; no new write after expiration.
 PERFORM 1 FROM anna_commerce_sync_lab.installations i WHERE i.organization=p_org AND i.store=p_store AND i.instance=p_instance AND i.active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'installation_not_authorized'; END IF;
 IF expires<=clock_timestamp() THEN RAISE EXCEPTION 'pilot_paused'; END IF;
 RETURN anna_commerce_sync_lab.ingest_verified(p_org,p_store,p_instance,p_day,p_revision,p_digest,p_sales,p_gross,p_returns,p_refunded,p_net,p_observed);
END $fn$;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.daily_for_master_pilot(p_day date)
RETURNS TABLE(store text,revision integer,sales bigint,gross_cents bigint,returns bigint,refunded_cents bigint,net_cents bigint,observed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
 SELECT * FROM anna_commerce_sync_lab.daily_for_authorized_service('lab-anna-one',p_day)
$fn$;
REVOKE ALL ON FUNCTION anna_commerce_sync_lab.daily_for_master_pilot(date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION anna_commerce_sync_lab.daily_for_authorized_service(text,date) FROM anna_commerce_lab_control;
GRANT EXECUTE ON FUNCTION anna_commerce_sync_lab.daily_for_master_pilot(date) TO anna_commerce_lab_control;
COMMIT;
