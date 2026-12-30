-- Manual, explicitly consented WhatsApp reminders. No outbound transport or automatic jobs.
ALTER TABLE anna_barber.units ADD COLUMN reminder_minutes smallint NOT NULL DEFAULT 0 CHECK(reminder_minutes IN (0,15,30,60));
CREATE TABLE anna_barber.reminder_events(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,booking_id uuid NOT NULL,revision smallint NOT NULL CHECK(revision IN (1,2)),
 event text NOT NULL CHECK(event IN ('prepared','reported_sent','skipped')),offset_minutes smallint NOT NULL CHECK(offset_minutes IN (15,30,60)),
 actor_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,booking_id,revision),
 FOREIGN KEY(organization_id,unit_id,booking_id) REFERENCES anna_barber.bookings(organization_id,unit_id,id),
 CHECK((revision=1 AND event='prepared') OR (revision=2 AND event IN ('reported_sent','skipped')))
);
ALTER TABLE anna_barber.reminder_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_barber.reminder_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON anna_barber.reminder_events USING(organization_id::text=current_setting('anna_barber.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_barber.organization_id',true));
REVOKE ALL ON anna_barber.reminder_events FROM PUBLIC;
CREATE FUNCTION anna_barber.manual_reminder(p_org uuid,p_unit uuid,p_booking uuid,p_actor uuid,p_action text,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE u anna_barber.units%ROWTYPE; b anna_barber.bookings%ROWTYPE; r anna_barber.reminder_events%ROWTYPE; starts timestamptz; now_ts timestamptz; off smallint;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR p_actor IS NULL THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unit not found' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND id=p_booking FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM anna_barber.reminder_events WHERE organization_id=p_org AND unit_id=p_unit AND booking_id=p_booking ORDER BY revision DESC LIMIT 1;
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
REVOKE ALL ON FUNCTION anna_barber.manual_reminder(uuid,uuid,uuid,uuid,text,integer) FROM PUBLIC;
CREATE OR REPLACE FUNCTION anna_barber.booking_view(b anna_barber.bookings)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
 SELECT jsonb_build_object('code',b.code,'day',b.day,'start',b.start_minute,'end',b.end_minute,'total',b.total_cents,'items',b.items,'professional',b.professional_name,'professionalId',b.professional_id,'reminderConsent',b.reminder_consent,'status',CASE WHEN b.status='pending' AND b.expires_at<=clock_timestamp() THEN 'expired' ELSE b.status END,'expiresAt',b.expires_at,'replacementCode',(SELECT q.code FROM anna_barber.bookings q WHERE q.organization_id=b.organization_id AND q.unit_id=b.unit_id AND q.id=b.replaced_by),'previousCode',(SELECT q.code FROM anna_barber.bookings q WHERE q.organization_id=b.organization_id AND q.unit_id=b.unit_id AND q.id=b.replaces_id),'originalKept',EXISTS(SELECT 1 FROM anna_barber.bookings q WHERE q.organization_id=b.organization_id AND q.unit_id=b.unit_id AND q.id=b.replaces_id AND q.status='confirmed'));
$$;
REVOKE ALL ON FUNCTION anna_barber.booking_view(anna_barber.bookings) FROM PUBLIC;
CREATE FUNCTION anna_barber.revoke_reminder(p_org uuid,p_unit uuid,p_code text,p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE b anna_barber.bookings%ROWTYPE;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND code=p_code AND token_hash=p_token_hash FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Same private token follows the reservation/rebooking chain. Stop future reminders on all linked rows.
 UPDATE anna_barber.bookings SET reminder_consent=false,revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND token_hash=p_token_hash AND reminder_consent;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND id=b.id;
 RETURN anna_barber.booking_view(b);
END $$;
REVOKE ALL ON FUNCTION anna_barber.revoke_reminder(uuid,uuid,text,text) FROM PUBLIC;
