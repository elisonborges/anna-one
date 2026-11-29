-- 072: G4 Marketing e Campanhas, planejamento e mensuração agregada.
BEGIN;
CREATE TABLE business.marketing_campaigns(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL,company_id uuid NOT NULL,
 code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9._-]{0,39}$'),name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 150),
 objective text NOT NULL CHECK(length(btrim(objective)) BETWEEN 1 AND 500),start_on date NOT NULL,end_on date NOT NULL,
 budget numeric(16,2) NOT NULL CHECK(budget>=0),operation_id uuid NOT NULL,created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(start_on BETWEEN date '2000-01-01' AND date '2100-12-31' AND end_on BETWEEN start_on AND date '2100-12-31'),
 FOREIGN KEY(tenant_id,company_id) REFERENCES business.companies(tenant_id,party_id),
 UNIQUE(tenant_id,company_id,id),UNIQUE(tenant_id,company_id,code),UNIQUE(tenant_id,operation_id));
CREATE TABLE business.marketing_campaign_events(
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,campaign_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
 status text NOT NULL CHECK(status IN ('active','paused','completed','cancelled')),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 300),
 operation_id uuid NOT NULL,created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,campaign_id,revision),UNIQUE(tenant_id,operation_id),
 FOREIGN KEY(tenant_id,company_id,campaign_id) REFERENCES business.marketing_campaigns(tenant_id,company_id,id));
CREATE TABLE business.marketing_daily_results(
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,campaign_id uuid NOT NULL,reported_on date NOT NULL,revision integer NOT NULL CHECK(revision>0),
 impressions bigint NOT NULL CHECK(impressions BETWEEN 0 AND 1000000000000),leads bigint NOT NULL CHECK(leads BETWEEN 0 AND 1000000000000),
 conversions bigint NOT NULL CHECK(conversions BETWEEN 0 AND leads),spend numeric(16,2) NOT NULL CHECK(spend>=0),
 source_reference text NOT NULL CHECK(length(btrim(source_reference)) BETWEEN 1 AND 200),operation_id uuid NOT NULL,
 created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,campaign_id,reported_on,revision),UNIQUE(tenant_id,operation_id),
 FOREIGN KEY(tenant_id,company_id,campaign_id) REFERENCES business.marketing_campaigns(tenant_id,company_id,id));
CREATE FUNCTION business.marketing_campaign_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,business AS $fn$
DECLARE prev text;rev integer;first_day date;last_day date;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Transação serializável necessária' USING ERRCODE='40001'; END IF;
 SELECT c.start_on,c.end_on INTO first_day,last_day FROM business.marketing_campaigns c WHERE c.tenant_id=NEW.tenant_id AND c.company_id=NEW.company_id AND c.id=NEW.campaign_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Campanha indisponível' USING ERRCODE='42501'; END IF;
 SELECT e.status,e.revision INTO prev,rev FROM business.marketing_campaign_events e WHERE e.tenant_id=NEW.tenant_id AND e.campaign_id=NEW.campaign_id ORDER BY e.revision DESC LIMIT 1;
 prev:=COALESCE(prev,'draft');rev:=COALESCE(rev,0);
 IF TG_TABLE_NAME='marketing_campaign_events' THEN
  IF NEW.revision<>rev+1 OR NOT ((prev='draft' AND NEW.status IN ('active','cancelled')) OR (prev='active' AND NEW.status IN ('paused','completed','cancelled')) OR (prev='paused' AND NEW.status IN ('active','completed','cancelled'))) THEN RAISE EXCEPTION 'Transição inválida ou revisão desatualizada' USING ERRCODE='23514'; END IF;
 ELSE
  IF prev NOT IN ('active','paused','completed') OR NEW.reported_on NOT BETWEEN first_day AND last_day OR NEW.reported_on>(now() AT TIME ZONE 'America/Fortaleza')::date THEN RAISE EXCEPTION 'Dia ou campanha indisponível' USING ERRCODE='23514'; END IF;
  SELECT COALESCE(max(r.revision),0) INTO rev FROM business.marketing_daily_results r WHERE r.tenant_id=NEW.tenant_id AND r.campaign_id=NEW.campaign_id AND r.reported_on=NEW.reported_on;
  IF NEW.revision<>rev+1 THEN RAISE EXCEPTION 'Revisão desatualizada' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION business.marketing_campaign_guard() FROM PUBLIC;
CREATE TRIGGER marketing_campaign_event_guard BEFORE INSERT ON business.marketing_campaign_events FOR EACH ROW EXECUTE FUNCTION business.marketing_campaign_guard();
CREATE TRIGGER marketing_daily_result_guard BEFORE INSERT ON business.marketing_daily_results FOR EACH ROW EXECUTE FUNCTION business.marketing_campaign_guard();
ALTER TABLE business.marketing_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.marketing_campaigns FORCE ROW LEVEL SECURITY;
CREATE POLICY marketing_campaigns_read ON business.marketing_campaigns FOR SELECT USING(business.hr_admin(tenant_id));
CREATE POLICY marketing_campaigns_write ON business.marketing_campaigns FOR INSERT WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true));
REVOKE ALL ON business.marketing_campaigns FROM PUBLIC,anna_business_runtime;
GRANT SELECT,INSERT ON business.marketing_campaigns TO anna_business_runtime;
ALTER TABLE business.marketing_campaign_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.marketing_campaign_events FORCE ROW LEVEL SECURITY;
CREATE POLICY marketing_campaign_events_read ON business.marketing_campaign_events FOR SELECT USING(business.hr_admin(tenant_id));
CREATE POLICY marketing_campaign_events_write ON business.marketing_campaign_events FOR INSERT WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true));
REVOKE ALL ON business.marketing_campaign_events FROM PUBLIC,anna_business_runtime;
GRANT SELECT,INSERT ON business.marketing_campaign_events TO anna_business_runtime;
ALTER TABLE business.marketing_daily_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.marketing_daily_results FORCE ROW LEVEL SECURITY;
CREATE POLICY marketing_daily_results_read ON business.marketing_daily_results FOR SELECT USING(business.hr_admin(tenant_id));
CREATE POLICY marketing_daily_results_write ON business.marketing_daily_results FOR INSERT WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true));
REVOKE ALL ON business.marketing_daily_results FROM PUBLIC,anna_business_runtime;
GRANT SELECT,INSERT ON business.marketing_daily_results TO anna_business_runtime;
COMMIT;
