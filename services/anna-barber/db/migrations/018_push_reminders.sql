-- Optional device notifications; no unit enabled automatically, no loss of historical records.
ALTER TABLE anna_barber.units ADD COLUMN reminder_push boolean NOT NULL DEFAULT false;
ALTER TABLE anna_barber.automatic_reminders DROP CONSTRAINT automatic_reminders_channel_check;
ALTER TABLE anna_barber.automatic_reminders ADD CONSTRAINT automatic_reminders_channel_check CHECK(channel IN ('whatsapp','email','push'));
CREATE TABLE anna_barber.push_reminder_subscriptions(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,booking_id uuid NOT NULL,
 endpoint text CHECK(length(endpoint) BETWEEN 12 AND 2048),p256dh text CHECK(p256dh ~ '^[A-Za-z0-9_-]{87}$'),auth text CHECK(auth ~ '^[A-Za-z0-9_-]{22}$'),
 enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp(),revoked_at timestamptz,finished_at timestamptz,
 PRIMARY KEY(organization_id,unit_id,booking_id),
 FOREIGN KEY(organization_id,unit_id,booking_id) REFERENCES anna_barber.bookings(organization_id,unit_id,id),
 CHECK ((endpoint IS NOT NULL AND p256dh IS NOT NULL AND auth IS NOT NULL AND revoked_at IS NULL AND finished_at IS NULL) OR (endpoint IS NULL AND p256dh IS NULL AND auth IS NULL AND (revoked_at IS NOT NULL OR finished_at IS NOT NULL))));
ALTER TABLE anna_barber.push_reminder_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_barber.push_reminder_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON anna_barber.push_reminder_subscriptions USING(organization_id::text=current_setting('anna_barber.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_barber.organization_id',true));
REVOKE ALL ON anna_barber.push_reminder_subscriptions FROM PUBLIC;
CREATE FUNCTION anna_barber.enroll_push(p_org uuid,p_unit uuid,p_code text,p_token text,p_endpoint text,p_key text,p_auth text) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $f$
DECLARE u anna_barber.units%ROWTYPE; b anna_barber.bookings%ROWTYPE;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RETURN NULL; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 IF NOT FOUND OR NOT u.active OR NOT u.public_enabled OR NOT u.reminder_push OR u.reminder_minutes=0 THEN RETURN NULL; END IF;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND code=p_code AND token_hash=p_token FOR UPDATE;
 IF NOT FOUND OR b.status<>'confirmed' OR (b.day::timestamp+make_interval(mins=>b.start_minute)) AT TIME ZONE u.timezone<=clock_timestamp() OR EXISTS(SELECT 1 FROM anna_barber.automatic_reminders a WHERE a.organization_id=p_org AND a.unit_id=p_unit AND a.booking_id=b.id) OR EXISTS(SELECT 1 FROM anna_barber.reminder_events a WHERE a.organization_id=p_org AND a.unit_id=p_unit AND a.booking_id=b.id) THEN RETURN NULL; END IF;
 INSERT INTO anna_barber.push_reminder_subscriptions(organization_id,unit_id,booking_id,endpoint,p256dh,auth) VALUES(p_org,p_unit,b.id,p_endpoint,p_key,p_auth)
 ON CONFLICT(organization_id,unit_id,booking_id) DO UPDATE SET endpoint=EXCLUDED.endpoint,p256dh=EXCLUDED.p256dh,auth=EXCLUDED.auth,enrolled_at=clock_timestamp(),revoked_at=NULL,finished_at=NULL WHERE anna_barber.push_reminder_subscriptions.revoked_at IS NOT NULL AND anna_barber.push_reminder_subscriptions.finished_at IS NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;RETURN b.id;
END $f$;
CREATE FUNCTION anna_barber.claim_push(p_org uuid,p_unit uuid,p_claim uuid,p_daily int,p_monthly int) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $f$
DECLARE u anna_barber.units%ROWTYPE; b anna_barber.bookings%ROWTYPE; ts timestamptz;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR p_daily NOT BETWEEN 1 AND 25 OR p_monthly NOT BETWEEN p_daily AND 500 THEN RETURN NULL;END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE SKIP LOCKED;
 IF NOT FOUND OR NOT u.active OR NOT u.public_enabled OR NOT u.reminder_push OR u.reminder_minutes=0 THEN RETURN NULL;END IF;
 ts:=clock_timestamp();
 IF (SELECT count(*) FROM anna_barber.automatic_reminders WHERE organization_id=p_org AND unit_id=p_unit AND channel='push' AND claimed_at>=date_trunc('day',ts AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')>=p_daily OR (SELECT count(*) FROM anna_barber.automatic_reminders WHERE organization_id=p_org AND unit_id=p_unit AND channel='push' AND claimed_at>=date_trunc('month',ts AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')>=p_monthly THEN RETURN NULL;END IF;
 SELECT q.* INTO b FROM anna_barber.bookings q JOIN anna_barber.push_reminder_subscriptions c ON c.organization_id=q.organization_id AND c.unit_id=q.unit_id AND c.booking_id=q.id WHERE q.organization_id=p_org AND q.unit_id=p_unit AND q.status='confirmed' AND c.revoked_at IS NULL AND c.finished_at IS NULL AND c.endpoint IS NOT NULL
 AND (q.day::timestamp+make_interval(mins=>q.start_minute)) AT TIME ZONE u.timezone > ts AND (q.day::timestamp+make_interval(mins=>q.start_minute)) AT TIME ZONE u.timezone <= ts+make_interval(mins=>u.reminder_minutes)
 AND NOT EXISTS(SELECT 1 FROM anna_barber.queue_entries e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=q.id AND e.state IN ('waiting','called','in_service','completed','no_show'))
 AND NOT EXISTS(SELECT 1 FROM anna_barber.reminder_events e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=q.id)
 AND NOT EXISTS(SELECT 1 FROM anna_barber.automatic_reminders e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=q.id)
 ORDER BY q.day,q.start_minute,q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL;END IF;
 INSERT INTO anna_barber.automatic_reminders(organization_id,unit_id,booking_id,claim_id,offset_minutes,state,channel) VALUES(p_org,p_unit,b.id,p_claim,u.reminder_minutes,'claimed','push');RETURN p_claim;
END $f$;
CREATE FUNCTION anna_barber.begin_push(p_org uuid,p_unit uuid,p_claim uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $f$
DECLARE u anna_barber.units%ROWTYPE;a anna_barber.automatic_reminders%ROWTYPE;b anna_barber.bookings%ROWTYPE;c anna_barber.push_reminder_subscriptions%ROWTYPE;ts timestamptz;starts timestamptz;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RETURN NULL;END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO a FROM anna_barber.automatic_reminders WHERE organization_id=p_org AND unit_id=p_unit AND claim_id=p_claim AND channel='push' FOR UPDATE;IF NOT FOUND OR a.state<>'claimed' THEN RETURN NULL;END IF;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND id=a.booking_id FOR UPDATE;
 SELECT * INTO c FROM anna_barber.push_reminder_subscriptions WHERE organization_id=p_org AND unit_id=p_unit AND booking_id=b.id FOR UPDATE;
 ts:=clock_timestamp();starts:=(b.day::timestamp+make_interval(mins=>b.start_minute)) AT TIME ZONE u.timezone;
 IF NOT FOUND OR NOT u.active OR NOT u.public_enabled OR NOT u.reminder_push OR u.reminder_minutes<>a.offset_minutes OR c.endpoint IS NULL OR c.revoked_at IS NOT NULL OR c.finished_at IS NOT NULL OR b.status<>'confirmed' OR starts<=ts OR starts>ts+make_interval(mins=>u.reminder_minutes) OR a.claimed_at<ts-interval '2 minutes' OR EXISTS(SELECT 1 FROM anna_barber.queue_entries e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=b.id AND e.state IN ('waiting','called','in_service','completed','no_show')) OR EXISTS(SELECT 1 FROM anna_barber.reminder_events e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=b.id) THEN
 UPDATE anna_barber.automatic_reminders SET state='canceled',reason='eligibility_changed',updated_at=ts WHERE claim_id=p_claim;RETURN NULL;END IF;
 UPDATE anna_barber.automatic_reminders SET state='sending',updated_at=ts WHERE claim_id=p_claim;
 -- Consume the device credential before the outbound call. It cannot be reused or disclosed in admin responses.
 UPDATE anna_barber.push_reminder_subscriptions SET endpoint=NULL,p256dh=NULL,auth=NULL,finished_at=ts WHERE organization_id=p_org AND unit_id=p_unit AND booking_id=b.id;
 RETURN jsonb_build_object('endpoint',c.endpoint,'p256dh',c.p256dh,'auth',c.auth,'ttl',GREATEST(0,LEAST(600,floor(extract(epoch FROM starts-ts))::int)));
END $f$;
REVOKE ALL ON FUNCTION anna_barber.enroll_push(uuid,uuid,text,text,text,text,text),anna_barber.claim_push(uuid,uuid,uuid,int,int),anna_barber.begin_push(uuid,uuid,uuid) FROM PUBLIC;
DO $grant$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anna_barber_runtime') THEN
 GRANT SELECT,INSERT,UPDATE ON anna_barber.push_reminder_subscriptions TO anna_barber_runtime;
 GRANT EXECUTE ON FUNCTION anna_barber.enroll_push(uuid,uuid,text,text,text,text,text),anna_barber.claim_push(uuid,uuid,uuid,int,int),anna_barber.begin_push(uuid,uuid,uuid) TO anna_barber_runtime;
END IF;END $grant$;
-- Independent consent is cleared on cancellation and when a contractor disables the channel,
-- even if the Worker is offline; keep the history without the endpoint or keys.
CREATE FUNCTION anna_barber.clear_push_after_booking() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $f$
BEGIN
 IF NEW.status NOT IN ('confirmed','pending') AND OLD.status IS DISTINCT FROM NEW.status THEN
  UPDATE anna_barber.push_reminder_subscriptions SET endpoint=NULL,p256dh=NULL,auth=NULL,revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE organization_id=NEW.organization_id AND unit_id=NEW.unit_id AND booking_id=NEW.id AND endpoint IS NOT NULL;
 END IF;RETURN NEW;
END $f$;
CREATE TRIGGER barber_clear_push_after_booking AFTER UPDATE OF status ON anna_barber.bookings FOR EACH ROW EXECUTE FUNCTION anna_barber.clear_push_after_booking();
CREATE FUNCTION anna_barber.clear_push_after_unit() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $f$
BEGIN
 IF (NOT NEW.active OR NOT NEW.public_enabled OR NOT NEW.reminder_push OR NEW.reminder_minutes=0) AND (OLD.active AND OLD.public_enabled AND OLD.reminder_push AND OLD.reminder_minutes>0) THEN
  UPDATE anna_barber.push_reminder_subscriptions SET endpoint=NULL,p256dh=NULL,auth=NULL,revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE organization_id=NEW.organization_id AND unit_id=NEW.id AND endpoint IS NOT NULL;
 END IF;RETURN NEW;
END $f$;
CREATE TRIGGER barber_clear_push_after_unit AFTER UPDATE OF active,public_enabled,reminder_push,reminder_minutes ON anna_barber.units FOR EACH ROW EXECUTE FUNCTION anna_barber.clear_push_after_unit();
REVOKE ALL ON FUNCTION anna_barber.clear_push_after_booking(),anna_barber.clear_push_after_unit() FROM PUBLIC;
DO $grant$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anna_barber_runtime') THEN GRANT EXECUTE ON FUNCTION anna_barber.clear_push_after_booking(),anna_barber.clear_push_after_unit() TO anna_barber_runtime; END IF;END $grant$;
