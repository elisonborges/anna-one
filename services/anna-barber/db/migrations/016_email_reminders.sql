-- Optional verified email channel. Disabled for every existing unit by default.
ALTER TABLE anna_barber.units ADD COLUMN reminder_email boolean NOT NULL DEFAULT false;
ALTER TABLE anna_barber.automatic_reminders ADD COLUMN channel text NOT NULL DEFAULT 'whatsapp' CHECK(channel IN ('whatsapp','email'));
CREATE TABLE anna_barber.email_reminder_contacts(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,booking_id uuid NOT NULL,
 email text NOT NULL CHECK(length(email) BETWEEN 3 AND 254),
 verify_hash text NOT NULL UNIQUE CHECK(verify_hash ~ '^[0-9a-f]{64}$'),
 unsubscribe_hash text UNIQUE CHECK(unsubscribe_hash ~ '^[0-9a-f]{64}$'),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),verified_at timestamptz,revoked_at timestamptz,
 PRIMARY KEY(organization_id,unit_id,booking_id),
 FOREIGN KEY(organization_id,unit_id,booking_id) REFERENCES anna_barber.bookings(organization_id,unit_id,id));
ALTER TABLE anna_barber.email_reminder_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_barber.email_reminder_contacts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON anna_barber.email_reminder_contacts USING(organization_id::text=current_setting('anna_barber.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_barber.organization_id',true));
REVOKE ALL ON anna_barber.email_reminder_contacts FROM PUBLIC;
CREATE INDEX barber_email_contacts_budget ON anna_barber.email_reminder_contacts(organization_id,unit_id,requested_at);
CREATE OR REPLACE FUNCTION anna_barber.email_budget(p_org uuid,p_unit uuid,p_daily integer,p_monthly integer) RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $f$
 SELECT COALESCE(p_daily BETWEEN 1 AND 25 AND p_monthly BETWEEN p_daily AND 500 AND
 (SELECT count(*) FROM (SELECT requested_at AS t FROM anna_barber.email_reminder_contacts WHERE organization_id=p_org AND unit_id=p_unit UNION ALL SELECT claimed_at FROM anna_barber.automatic_reminders WHERE organization_id=p_org AND unit_id=p_unit AND channel='email') x WHERE t>=date_trunc('day',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')<p_daily AND
 (SELECT count(*) FROM (SELECT requested_at AS t FROM anna_barber.email_reminder_contacts WHERE organization_id=p_org AND unit_id=p_unit UNION ALL SELECT claimed_at FROM anna_barber.automatic_reminders WHERE organization_id=p_org AND unit_id=p_unit AND channel='email') x WHERE t>=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')<p_monthly,false)
$f$;
CREATE FUNCTION anna_barber.enroll_email(p_org uuid,p_unit uuid,p_code text,p_token text,p_email text,p_hash text,p_daily integer,p_monthly integer) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $f$
DECLARE u anna_barber.units%ROWTYPE; b anna_barber.bookings%ROWTYPE;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RETURN NULL; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 IF NOT FOUND OR NOT u.active OR NOT u.public_enabled OR NOT u.reminder_email OR u.reminder_minutes=0 OR NOT anna_barber.email_budget(p_org,p_unit,p_daily,p_monthly) THEN RETURN NULL; END IF;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND code=p_code AND token_hash=p_token FOR UPDATE;
 IF NOT FOUND OR b.status NOT IN ('confirmed','pending') OR (b.status='pending' AND b.expires_at<=clock_timestamp()) OR (b.day::timestamp+make_interval(mins=>b.start_minute)) AT TIME ZONE u.timezone<=clock_timestamp() THEN RETURN NULL; END IF;
 INSERT INTO anna_barber.email_reminder_contacts(organization_id,unit_id,booking_id,email,verify_hash) VALUES(p_org,p_unit,b.id,p_email,p_hash) ON CONFLICT(organization_id,unit_id,booking_id) DO NOTHING;
 IF NOT FOUND THEN RETURN NULL; END IF; RETURN b.id;
END $f$;
CREATE FUNCTION anna_barber.claim_email(p_org uuid,p_unit uuid,p_claim uuid,p_daily integer,p_monthly integer) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $f$
DECLARE u anna_barber.units%ROWTYPE; b anna_barber.bookings%ROWTYPE; ts timestamptz;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RETURN NULL; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE SKIP LOCKED;
 IF NOT FOUND OR NOT u.active OR NOT u.public_enabled OR NOT u.reminder_email OR u.reminder_minutes=0 OR NOT anna_barber.email_budget(p_org,p_unit,p_daily,p_monthly) THEN RETURN NULL; END IF;
 ts:=clock_timestamp();
 SELECT q.* INTO b FROM anna_barber.bookings q JOIN anna_barber.email_reminder_contacts c ON c.organization_id=q.organization_id AND c.unit_id=q.unit_id AND c.booking_id=q.id WHERE q.organization_id=p_org AND q.unit_id=p_unit AND q.status='confirmed' AND c.verified_at IS NOT NULL AND c.revoked_at IS NULL AND (NOT q.reminder_consent OR NOT u.reminder_auto)
 AND (q.day::timestamp+make_interval(mins=>q.start_minute)) AT TIME ZONE u.timezone > ts AND (q.day::timestamp+make_interval(mins=>q.start_minute)) AT TIME ZONE u.timezone <= ts+make_interval(mins=>u.reminder_minutes)
 AND NOT EXISTS(SELECT 1 FROM anna_barber.queue_entries e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=q.id AND e.state IN ('waiting','called','in_service','completed','no_show'))
 AND NOT EXISTS(SELECT 1 FROM anna_barber.reminder_events e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=q.id)
 AND NOT EXISTS(SELECT 1 FROM anna_barber.automatic_reminders e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=q.id)
 ORDER BY q.day,q.start_minute,q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 INSERT INTO anna_barber.automatic_reminders(organization_id,unit_id,booking_id,claim_id,offset_minutes,state,channel) VALUES(p_org,p_unit,b.id,p_claim,u.reminder_minutes,'claimed','email');
 RETURN p_claim;
END $f$;
CREATE FUNCTION anna_barber.begin_email(p_org uuid,p_unit uuid,p_claim uuid,p_unsubscribe text) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $f$
DECLARE u anna_barber.units%ROWTYPE; a anna_barber.automatic_reminders%ROWTYPE; b anna_barber.bookings%ROWTYPE; c anna_barber.email_reminder_contacts%ROWTYPE; ts timestamptz; starts timestamptz;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RETURN NULL; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO a FROM anna_barber.automatic_reminders WHERE organization_id=p_org AND unit_id=p_unit AND claim_id=p_claim AND channel='email' FOR UPDATE;
 IF NOT FOUND OR a.state<>'claimed' THEN RETURN NULL; END IF;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND id=a.booking_id FOR UPDATE;
 SELECT * INTO c FROM anna_barber.email_reminder_contacts WHERE organization_id=p_org AND unit_id=p_unit AND booking_id=b.id FOR UPDATE;
 ts:=clock_timestamp(); starts:=(b.day::timestamp+make_interval(mins=>b.start_minute)) AT TIME ZONE u.timezone;
 IF NOT FOUND OR NOT u.active OR NOT u.public_enabled OR NOT u.reminder_email OR u.reminder_minutes<>a.offset_minutes OR c.verified_at IS NULL OR c.revoked_at IS NOT NULL OR b.status<>'confirmed' OR (b.reminder_consent AND u.reminder_auto) OR starts<=ts OR starts>ts+make_interval(mins=>u.reminder_minutes) OR a.claimed_at<ts-interval '2 minutes' OR EXISTS(SELECT 1 FROM anna_barber.queue_entries e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=b.id AND e.state IN ('waiting','called','in_service','completed','no_show')) OR EXISTS(SELECT 1 FROM anna_barber.reminder_events e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=b.id) THEN
 UPDATE anna_barber.automatic_reminders SET state='canceled',reason='eligibility_changed',updated_at=ts WHERE claim_id=p_claim;RETURN NULL; END IF;
 UPDATE anna_barber.email_reminder_contacts SET unsubscribe_hash=p_unsubscribe WHERE organization_id=p_org AND unit_id=p_unit AND booking_id=b.id;
 UPDATE anna_barber.automatic_reminders SET state='sending',updated_at=ts WHERE claim_id=p_claim;
 RETURN jsonb_build_object('email',c.email,'unit',u.display_name,'slug',u.slug,'professional',b.professional_name,'day',b.day,'start',b.start_minute);
END $f$;
REVOKE ALL ON FUNCTION anna_barber.email_budget(uuid,uuid,integer,integer),anna_barber.enroll_email(uuid,uuid,text,text,text,text,integer,integer),anna_barber.claim_email(uuid,uuid,uuid,integer,integer),anna_barber.begin_email(uuid,uuid,uuid,text) FROM PUBLIC;

-- Existing pilot runtime only; validation branch may have no runtime role.
DO $grant$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anna_barber_runtime') THEN
  GRANT SELECT,INSERT,UPDATE ON anna_barber.email_reminder_contacts TO anna_barber_runtime;
  GRANT EXECUTE ON FUNCTION anna_barber.email_budget(uuid,uuid,integer,integer),anna_barber.enroll_email(uuid,uuid,text,text,text,text,integer,integer),anna_barber.claim_email(uuid,uuid,uuid,integer,integer),anna_barber.begin_email(uuid,uuid,uuid,text) TO anna_barber_runtime;
 END IF;
END $grant$;
