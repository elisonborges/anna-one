-- Proposed isolated PostgreSQL collector, laboratory scopes ONLY. Not applied to Neon.
-- The future HTTP service must verify Ed25519, the registered installation,
-- authenticated Portal organization for reads and signed receipts. No client gets DB credentials.
BEGIN;
CREATE SCHEMA IF NOT EXISTS anna_commerce_sync_lab;
REVOKE ALL ON SCHEMA anna_commerce_sync_lab FROM PUBLIC;
DO $roles$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anna_commerce_lab_ingest') THEN CREATE ROLE anna_commerce_lab_ingest NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anna_commerce_lab_reader') THEN CREATE ROLE anna_commerce_lab_reader NOLOGIN; END IF;
END $roles$;
CREATE TABLE IF NOT EXISTS anna_commerce_sync_lab.installations(
 organization text NOT NULL CHECK(organization ~ '^lab-[a-z0-9-]{1,40}$'),
 store text NOT NULL CHECK(store ~ '^lab-[a-z0-9-]{1,40}$'), instance uuid NOT NULL UNIQUE,
 public_key bytea NOT NULL CHECK(octet_length(public_key)=32),active boolean NOT NULL DEFAULT true,
 PRIMARY KEY(organization,store), UNIQUE(organization,store,instance));
CREATE TABLE IF NOT EXISTS anna_commerce_sync_lab.receipts(
 organization text NOT NULL,store text NOT NULL,instance uuid NOT NULL,day date NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 1000000000),digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 status text NOT NULL CHECK(status IN ('accepted','stale')),received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization,store,instance,day,revision),
 FOREIGN KEY(organization,store,instance) REFERENCES anna_commerce_sync_lab.installations(organization,store,instance));
CREATE TABLE IF NOT EXISTS anna_commerce_sync_lab.latest(
 organization text NOT NULL,store text NOT NULL,instance uuid NOT NULL,day date NOT NULL,revision integer NOT NULL,
 sales bigint NOT NULL CHECK(sales BETWEEN 0 AND 1000000000000000),gross_cents bigint NOT NULL CHECK(gross_cents BETWEEN 0 AND 1000000000000000),
 returns bigint NOT NULL CHECK(returns BETWEEN 0 AND 1000000000000000),refunded_cents bigint NOT NULL CHECK(refunded_cents BETWEEN 0 AND 1000000000000000),
 net_cents bigint NOT NULL CHECK(net_cents=gross_cents-refunded_cents),observed_at timestamptz NOT NULL,
 PRIMARY KEY(organization,store,day),FOREIGN KEY(organization,store,instance,day,revision) REFERENCES anna_commerce_sync_lab.receipts(organization,store,instance,day,revision));
CREATE INDEX IF NOT EXISTS commerce_lab_latest_org_day ON anna_commerce_sync_lab.latest(organization,day);
REVOKE ALL ON ALL TABLES IN SCHEMA anna_commerce_sync_lab FROM PUBLIC;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.ingest_verified(p_org text,p_store text,p_instance uuid,p_day date,p_revision integer,p_digest text,p_sales bigint,p_gross bigint,p_returns bigint,p_refunded bigint,p_net bigint,p_observed timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
DECLARE prior anna_commerce_sync_lab.receipts%ROWTYPE; current_revision integer; result_status text;
BEGIN
 -- Scope/registration row lock serializes synchronization per store, prevents competing projections.
 PERFORM 1 FROM anna_commerce_sync_lab.installations i WHERE i.organization=p_org AND i.store=p_store AND i.instance=p_instance AND i.active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'installation_not_authorized'; END IF;
 IF p_day IS NULL OR p_revision IS NULL OR p_digest IS NULL OR p_observed IS NULL OR p_sales IS NULL OR p_gross IS NULL OR p_returns IS NULL OR p_refunded IS NULL OR p_net IS NULL OR p_revision NOT BETWEEN 1 AND 1000000000 OR p_digest !~ '^[0-9a-f]{64}$' OR NOT (p_sales BETWEEN 0 AND 1000000000000000 AND p_gross BETWEEN 0 AND 1000000000000000 AND p_returns BETWEEN 0 AND 1000000000000000 AND p_refunded BETWEEN 0 AND 1000000000000000) OR p_net<>p_gross-p_refunded THEN RAISE EXCEPTION 'invalid_summary'; END IF;
 SELECT * INTO prior FROM anna_commerce_sync_lab.receipts r WHERE r.organization=p_org AND r.store=p_store AND r.instance=p_instance AND r.day=p_day AND r.revision=p_revision;
 IF FOUND THEN
  IF prior.digest<>p_digest THEN RAISE EXCEPTION 'revision_conflict'; END IF;
  RETURN to_jsonb(prior);
 END IF;
 SELECT l.revision INTO current_revision FROM anna_commerce_sync_lab.latest l WHERE l.organization=p_org AND l.store=p_store AND l.day=p_day;
 result_status := CASE WHEN current_revision IS NOT NULL AND current_revision>=p_revision THEN 'stale' ELSE 'accepted' END;
 INSERT INTO anna_commerce_sync_lab.receipts(organization,store,instance,day,revision,digest,status) VALUES(p_org,p_store,p_instance,p_day,p_revision,p_digest,result_status) RETURNING * INTO prior;
 IF result_status='accepted' THEN
  INSERT INTO anna_commerce_sync_lab.latest VALUES(p_org,p_store,p_instance,p_day,p_revision,p_sales,p_gross,p_returns,p_refunded,p_net,p_observed)
   ON CONFLICT(organization,store,day) DO UPDATE SET instance=excluded.instance,revision=excluded.revision,sales=excluded.sales,gross_cents=excluded.gross_cents,returns=excluded.returns,refunded_cents=excluded.refunded_cents,net_cents=excluded.net_cents,observed_at=excluded.observed_at;
 END IF;
 RETURN to_jsonb(prior);
END $fn$;
-- Only a future trusted service invokes this with an already Portal-authorized org.
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.daily_for_authorized_service(p_org text,p_day date)
RETURNS TABLE(store text,revision integer,sales bigint,gross_cents bigint,returns bigint,refunded_cents bigint,net_cents bigint,observed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
 SELECT l.store,l.revision,l.sales,l.gross_cents,l.returns,l.refunded_cents,l.net_cents,l.observed_at FROM anna_commerce_sync_lab.latest l WHERE l.organization=p_org AND l.day=p_day AND p_org ~ '^lab-[a-z0-9-]{1,40}$' ORDER BY l.store
$fn$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA anna_commerce_sync_lab FROM PUBLIC;
GRANT USAGE ON SCHEMA anna_commerce_sync_lab TO anna_commerce_lab_ingest,anna_commerce_lab_reader;
GRANT EXECUTE ON FUNCTION anna_commerce_sync_lab.ingest_verified(text,text,uuid,date,integer,text,bigint,bigint,bigint,bigint,bigint,timestamptz) TO anna_commerce_lab_ingest;
GRANT EXECUTE ON FUNCTION anna_commerce_sync_lab.daily_for_authorized_service(text,date) TO anna_commerce_lab_reader;
COMMIT;
