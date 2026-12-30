-- Explicit opt-in per establishment. Preserve all manual reminders.
ALTER TABLE anna_barber.units ADD COLUMN reminder_auto boolean NOT NULL DEFAULT false;
CREATE TABLE anna_barber.automatic_reminders(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,booking_id uuid NOT NULL,
 claim_id uuid NOT NULL UNIQUE,offset_minutes smallint NOT NULL CHECK(offset_minutes IN (15,30,60)),
 state text NOT NULL CHECK(state IN ('claimed','sending','accepted','sent','delivered','read','failed','uncertain','canceled')),
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 provider_message_id text UNIQUE CHECK(length(provider_message_id)<=512),reason text NOT NULL DEFAULT '' CHECK(length(reason)<=80),
 PRIMARY KEY(organization_id,unit_id,booking_id),
 FOREIGN KEY(organization_id,unit_id,booking_id) REFERENCES anna_barber.bookings(organization_id,unit_id,id)
);
ALTER TABLE anna_barber.automatic_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_barber.automatic_reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON anna_barber.automatic_reminders USING(organization_id::text=current_setting('anna_barber.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_barber.organization_id',true));
REVOKE ALL ON anna_barber.automatic_reminders FROM PUBLIC;
CREATE INDEX barber_auto_reminders_budget ON anna_barber.automatic_reminders(organization_id,unit_id,claimed_at);
-- One claim is a permanently counted attempt, even if the process crashes. No automatic resend.
CREATE FUNCTION anna_barber.claim_auto_reminder(p_org uuid,p_unit uuid,p_claim uuid,p_daily integer,p_monthly integer)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE u anna_barber.units%ROWTYPE; b anna_barber.bookings%ROWTYPE; ts timestamptz; localday date; monthstart date;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR p_claim IS NULL OR p_daily NOT BETWEEN 1 AND 100 OR p_monthly NOT BETWEEN 1 AND 3000 THEN RAISE EXCEPTION 'Invalid scope or limit' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE SKIP LOCKED;
 IF NOT FOUND OR NOT u.active OR NOT u.public_enabled OR NOT u.reminder_auto OR u.reminder_minutes=0 THEN RETURN NULL; END IF;
 ts:=clock_timestamp(); localday:=(ts AT TIME ZONE u.timezone)::date; monthstart:=date_trunc('month',localday)::date;
 IF (SELECT count(*) FROM anna_barber.automatic_reminders a WHERE a.organization_id=p_org AND a.unit_id=p_unit AND a.claimed_at>=localday::timestamp AT TIME ZONE u.timezone)>=p_daily OR (SELECT count(*) FROM anna_barber.automatic_reminders a WHERE a.organization_id=p_org AND a.unit_id=p_unit AND a.claimed_at>=monthstart::timestamp AT TIME ZONE u.timezone)>=p_monthly THEN RETURN NULL; END IF;
 SELECT q.* INTO b FROM anna_barber.bookings q WHERE q.organization_id=p_org AND q.unit_id=p_unit AND q.day BETWEEN localday AND localday+1 AND q.status='confirmed' AND q.reminder_consent AND q.customer_phone ~ '^55[1-9][0-9]{9,10}$'
 AND (q.day::timestamp+make_interval(mins=>q.start_minute)) AT TIME ZONE u.timezone > ts
 AND (q.day::timestamp+make_interval(mins=>q.start_minute)) AT TIME ZONE u.timezone <= ts+make_interval(mins=>u.reminder_minutes)
 AND NOT EXISTS(SELECT 1 FROM anna_barber.queue_entries e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=q.id AND e.state IN ('waiting','called','in_service','completed','no_show'))
 AND NOT EXISTS(SELECT 1 FROM anna_barber.reminder_events e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=q.id)
 AND NOT EXISTS(SELECT 1 FROM anna_barber.automatic_reminders e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=q.id)
 ORDER BY q.day,q.start_minute,q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 INSERT INTO anna_barber.automatic_reminders(organization_id,unit_id,booking_id,claim_id,offset_minutes,state) VALUES(p_org,p_unit,b.id,p_claim,u.reminder_minutes,'claimed');
 RETURN p_claim;
END $$;
REVOKE ALL ON FUNCTION anna_barber.claim_auto_reminder(uuid,uuid,uuid,integer,integer) FROM PUBLIC;
-- Recheck consent and arrival immediately before starting the external request. A claim
-- never becomes eligible again; an interrupted attempt is shown as uncertain to the manager.
CREATE FUNCTION anna_barber.begin_auto_reminder(p_org uuid,p_unit uuid,p_claim uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE u anna_barber.units%ROWTYPE; b anna_barber.bookings%ROWTYPE; a anna_barber.automatic_reminders%ROWTYPE; ts timestamptz; starts timestamptz;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO a FROM anna_barber.automatic_reminders WHERE organization_id=p_org AND unit_id=p_unit AND claim_id=p_claim FOR UPDATE;
 IF NOT FOUND OR a.state<>'claimed' THEN RETURN NULL; END IF;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND id=a.booking_id FOR UPDATE;
 ts:=clock_timestamp();starts:=(b.day::timestamp+make_interval(mins=>b.start_minute)) AT TIME ZONE u.timezone;
 IF NOT FOUND OR NOT u.active OR NOT u.public_enabled OR NOT u.reminder_auto OR u.reminder_minutes<>a.offset_minutes OR NOT b.reminder_consent OR b.status<>'confirmed' OR starts<=ts OR starts>ts+make_interval(mins=>u.reminder_minutes) OR a.claimed_at<ts-interval '2 minutes' OR b.customer_phone !~ '^55[1-9][0-9]{9,10}$' OR EXISTS(SELECT 1 FROM anna_barber.queue_entries e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=b.id AND e.state IN ('waiting','called','in_service','completed','no_show')) OR EXISTS(SELECT 1 FROM anna_barber.reminder_events e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.booking_id=b.id) THEN
 UPDATE anna_barber.automatic_reminders SET state='canceled',reason='eligibility_changed',updated_at=ts WHERE claim_id=p_claim;RETURN NULL;
 END IF;
 UPDATE anna_barber.automatic_reminders SET state='sending',updated_at=ts WHERE claim_id=p_claim;
 RETURN jsonb_build_object('phone',b.customer_phone,'unit',u.display_name,'professional',b.professional_name,'day',b.day,'start',b.start_minute);
END $$;
REVOKE ALL ON FUNCTION anna_barber.begin_auto_reminder(uuid,uuid,uuid) FROM PUBLIC;
CREATE OR REPLACE FUNCTION anna_barber.manual_reminder(p_org uuid,p_unit uuid,p_booking uuid,p_actor uuid,p_action text,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE u anna_barber.units%ROWTYPE; b anna_barber.bookings%ROWTYPE; r anna_barber.reminder_events%ROWTYPE; starts timestamptz; now_ts timestamptz; off smallint;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR p_actor IS NULL THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unit not found' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND id=p_booking FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM anna_barber.reminder_events WHERE organization_id=p_org AND unit_id=p_unit AND booking_id=p_booking ORDER BY revision DESC LIMIT 1;
 IF EXISTS(SELECT 1 FROM anna_barber.automatic_reminders a WHERE a.organization_id=p_org AND a.unit_id=p_unit AND a.booking_id=p_booking) OR (p_action='prepare' AND u.reminder_auto) THEN RAISE EXCEPTION 'Automatic reminder selected' USING ERRCODE='40001'; END IF;
 IF COALESCE(r.revision,0)<>p_revision THEN RAISE EXCEPTION 'Reminder changed' USING ERRCODE='40001'; END IF;
 now_ts:=clock_timestamp();starts:=(b.day::timestamp+make_interval(mins=>b.start_minute)) AT TIME ZONE u.timezone;
 IF p_action='prepare' AND p_revision=0 THEN
  IF NOT u.active OR u.reminder_minutes=0 OR b.status<>'confirmed' OR NOT b.reminder_consent OR starts<=now_ts OR starts>now_ts+make_interval(mins=>u.reminder_minutes) OR EXISTS(SELECT 1 FROM anna_barber.queue_entries q WHERE q.organization_id=p_org AND q.unit_id=p_unit AND q.booking_id=p_booking AND q.state IN ('waiting','called','in_service','completed','no_show')) THEN RAISE EXCEPTION 'Reminder not eligible' USING ERRCODE='40001'; END IF;
  off:=u.reminder_minutes;
  INSERT INTO anna_barber.reminder_events(organization_id,unit_id,booking_id,revision,event,offset_minutes,actor_id) VALUES(p_org,p_unit,p_booking,1,'prepared',off,p_actor);
 ELSIF p_revision=1 AND p_action IN ('reported_sent','skipped') THEN
  -- Recording what actually happened is independent of later cancellation or opt-out.
  INSERT INTO anna_barber.reminder_events(organization_id,unit_id,booking_id,revision,event,offset_minutes,actor_id) VALUES(p_org,p_unit,p_booking,2,p_action,r.offset_minutes,p_actor);
 ELSE RAISE EXCEPTION 'Invalid transition' USING ERRCODE='40001'; END IF;
 RETURN jsonb_build_object('saved',true,'revision',p_revision+1);
END $$;
