-- BAR-02 approvals and atomic rescheduling. All original booking rows remain.
ALTER TABLE anna_barber.units ADD COLUMN booking_mode text NOT NULL DEFAULT 'automatic' CHECK(booking_mode IN ('automatic','manual')), ADD COLUMN approval_minutes integer NOT NULL DEFAULT 30 CHECK(approval_minutes BETWEEN 15 AND 240);
ALTER TABLE anna_barber.bookings DROP CONSTRAINT bookings_status_check, ADD CONSTRAINT bookings_status_check CHECK(status IN ('confirmed','pending','canceled','rejected','expired','rescheduled')),
 ADD COLUMN expires_at timestamptz, ADD COLUMN decided_at timestamptz, ADD COLUMN decided_by uuid, ADD COLUMN decision_reason text NOT NULL DEFAULT '' CHECK(length(decision_reason)<=250), ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 ADD COLUMN replaces_id uuid, ADD COLUMN replaced_by uuid,
 ADD CONSTRAINT pending_deadline CHECK(status<>'pending' OR expires_at IS NOT NULL),
 ADD CONSTRAINT booking_replaces_fk FOREIGN KEY(organization_id,unit_id,replaces_id) REFERENCES anna_barber.bookings(organization_id,unit_id,id),
 ADD CONSTRAINT booking_replaced_by_fk FOREIGN KEY(organization_id,unit_id,replaced_by) REFERENCES anna_barber.bookings(organization_id,unit_id,id);
CREATE UNIQUE INDEX barber_pending_replacement ON anna_barber.bookings(organization_id,unit_id,replaces_id) WHERE status='pending' AND replaces_id IS NOT NULL;
CREATE FUNCTION anna_barber.booking_view(b anna_barber.bookings)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
 SELECT jsonb_build_object('code',b.code,'day',b.day,'start',b.start_minute,'end',b.end_minute,'total',b.total_cents,'items',b.items,'professional',b.professional_name,'professionalId',b.professional_id,'status',CASE WHEN b.status='pending' AND b.expires_at<=clock_timestamp() THEN 'expired' ELSE b.status END,'expiresAt',b.expires_at,'replacementCode',(SELECT q.code FROM anna_barber.bookings q WHERE q.organization_id=b.organization_id AND q.unit_id=b.unit_id AND q.id=b.replaced_by),'previousCode',(SELECT q.code FROM anna_barber.bookings q WHERE q.organization_id=b.organization_id AND q.unit_id=b.unit_id AND q.id=b.replaces_id),'originalKept',EXISTS(SELECT 1 FROM anna_barber.bookings q WHERE q.organization_id=b.organization_id AND q.unit_id=b.unit_id AND q.id=b.replaces_id AND q.status='confirmed'));
$$;
REVOKE ALL ON FUNCTION anna_barber.booking_view(anna_barber.bookings) FROM PUBLIC;
CREATE FUNCTION anna_barber.expire_pending(p_org uuid,p_unit uuid) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE n integer;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 WITH expired AS (UPDATE anna_barber.bookings SET status='expired',decided_at=clock_timestamp(),revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND status='pending' AND expires_at<=clock_timestamp() RETURNING id)
 UPDATE anna_barber.booking_slots s SET active=false FROM expired e WHERE s.organization_id=p_org AND s.unit_id=p_unit AND s.booking_id=e.id AND s.active;
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $$;
REVOKE ALL ON FUNCTION anna_barber.expire_pending(uuid,uuid) FROM PUBLIC;
CREATE FUNCTION anna_barber.reserve_guest_v2(p_org uuid,p_unit uuid,p_pro uuid,p_day date,p_start smallint,p_services uuid[],p_expected_total integer,p_expected_duration integer,p_name text,p_phone text,p_reminder boolean,p_id uuid,p_request uuid,p_hash text,p_code text,p_token text,p_replaces uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE u anna_barber.units%ROWTYPE; pro anna_barber.professionals%ROWTYPE; b anna_barber.bookings%ROWTYPE; w anna_barber.working_hours%ROWTYPE; ex anna_barber.date_exceptions%ROWTYPE; ts timestamp; open_min integer; close_min integer; bs integer; be integer; total integer; duration integer; n integer; item_list jsonb; finish integer; blocked integer; mode text; deadline timestamptz;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR cardinality(p_services) NOT BETWEEN 1 AND 10 OR (SELECT count(DISTINCT x) FROM unnest(p_services) x)<>cardinality(p_services) THEN RAISE EXCEPTION 'Invalid input' USING ERRCODE='23514'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit AND active AND public_enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unit closed' USING ERRCODE='42501'; END IF;
 PERFORM anna_barber.expire_pending(p_org,p_unit);
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND request_id=p_request;
 IF FOUND THEN IF b.request_hash<>p_hash OR b.token_hash<>p_token THEN RAISE EXCEPTION 'Request mismatch' USING ERRCODE='40001'; END IF;
  RETURN anna_barber.booking_view(b); END IF;
 ts:=clock_timestamp() AT TIME ZONE u.timezone;
 IF p_day<ts::date OR p_day>ts::date+6 OR (p_day=ts::date AND p_start<=extract(hour FROM ts)*60+extract(minute FROM ts)) THEN RAISE EXCEPTION 'Outside booking window' USING ERRCODE='40001'; END IF;
 IF (SELECT count(*) FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND day>=ts::date AND status IN ('confirmed','pending') AND (p_replaces IS NULL OR id<>p_replaces) AND customer_phone=p_phone)>=3 OR (SELECT count(*) FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND day=p_day AND status IN ('confirmed','pending') AND (p_replaces IS NULL OR id<>p_replaces))>=80 THEN RAISE EXCEPTION 'Pilot limit' USING ERRCODE='40001'; END IF;
 SELECT * INTO pro FROM anna_barber.professionals WHERE organization_id=p_org AND unit_id=p_unit AND id=p_pro AND active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid professional' USING ERRCODE='40001'; END IF;
 -- Lock matching price/service records while calculating the authoritative quote.
 PERFORM 1 FROM anna_barber.services s JOIN anna_barber.professional_services a ON a.organization_id=s.organization_id AND a.unit_id=s.unit_id AND a.service_id=s.id WHERE s.organization_id=p_org AND s.unit_id=p_unit AND a.professional_id=p_pro AND s.id=ANY(p_services) AND s.active AND a.active FOR SHARE OF s,a;
 SELECT count(*),sum(COALESCE(a.price_override_cents,s.price_cents)),sum(COALESCE(a.duration_override_minutes,s.duration_minutes)),jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'price',COALESCE(a.price_override_cents,s.price_cents),'duration',COALESCE(a.duration_override_minutes,s.duration_minutes)) ORDER BY s.id)
 INTO n,total,duration,item_list FROM anna_barber.services s JOIN anna_barber.professional_services a ON a.organization_id=s.organization_id AND a.unit_id=s.unit_id AND a.service_id=s.id WHERE s.organization_id=p_org AND s.unit_id=p_unit AND a.professional_id=p_pro AND s.id=ANY(p_services) AND s.active AND a.active;
 IF n<>cardinality(p_services) OR duration NOT BETWEEN 1 AND 480 OR total NOT BETWEEN 0 AND 100000000 OR total<>p_expected_total OR duration<>p_expected_duration THEN RAISE EXCEPTION 'Quote changed' USING ERRCODE='40001'; END IF;
 SELECT * INTO ex FROM anna_barber.date_exceptions WHERE organization_id=p_org AND unit_id=p_unit AND professional_id=p_pro AND day=p_day FOR SHARE;
 IF FOUND AND ex.mode='closed' THEN RAISE EXCEPTION 'Closed' USING ERRCODE='40001';
 ELSIF FOUND AND ex.mode='working' THEN open_min:=ex.start_minute;close_min:=ex.end_minute;bs:=ex.break_start_minute;be:=ex.break_end_minute;
 ELSE
  SELECT * INTO w FROM anna_barber.working_hours WHERE organization_id=p_org AND unit_id=p_unit AND professional_id=p_pro AND weekday=extract(dow FROM p_day)::smallint AND active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Closed' USING ERRCODE='40001'; END IF;
  open_min:=w.start_minute;close_min:=w.end_minute;bs:=w.break_start_minute;be:=w.break_end_minute;
 END IF;
 finish:=p_start+duration;blocked:=finish+5;
 IF p_start<open_min OR blocked>close_min OR (p_start-open_min)%15<>0 OR (bs IS NOT NULL AND p_start<be AND blocked>bs) THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='40001'; END IF;
 mode:=CASE WHEN u.booking_mode='manual' THEN 'pending' ELSE 'confirmed' END;
 IF mode='pending' THEN deadline:=LEAST(clock_timestamp()+make_interval(mins=>u.approval_minutes),(p_day+p_start*interval '1 minute') AT TIME ZONE u.timezone); END IF;
 INSERT INTO anna_barber.bookings(organization_id,unit_id,professional_id,id,request_id,request_hash,code,token_hash,day,start_minute,end_minute,blocked_end,total_cents,items,professional_name,customer_name,customer_phone,reminder_consent,status,expires_at,replaces_id)
 VALUES(p_org,p_unit,p_pro,p_id,p_request,p_hash,p_code,p_token,p_day,p_start,finish,blocked,total,item_list,pro.display_name,p_name,p_phone,p_reminder,mode,deadline,p_replaces) RETURNING * INTO b;
 INSERT INTO anna_barber.booking_slots(organization_id,unit_id,professional_id,day,minute,booking_id)
 SELECT p_org,p_unit,p_pro,p_day,m,p_id FROM generate_series(p_start,blocked-1) m;
 RETURN anna_barber.booking_view(b);
END $$;
REVOKE ALL ON FUNCTION anna_barber.reserve_guest_v2(uuid,uuid,uuid,date,smallint,uuid[],integer,integer,text,text,boolean,uuid,uuid,text,text,text,uuid) FROM PUBLIC;
CREATE FUNCTION anna_barber.reschedule_guest(p_org uuid,p_unit uuid,p_old_code text,p_token text,p_day date,p_start smallint,p_total integer,p_duration integer,p_id uuid,p_request uuid,p_hash text,p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE u anna_barber.units%ROWTYPE; old anna_barber.bookings%ROWTYPE; replacement anna_barber.bookings%ROWTYPE; services uuid[]; result jsonb; keep_old boolean; now_local timestamp;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit AND active AND public_enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unit closed' USING ERRCODE='42501'; END IF;
 PERFORM anna_barber.expire_pending(p_org,p_unit);
 SELECT * INTO old FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND code=p_old_code AND token_hash=p_token FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO replacement FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND request_id=p_request;
 IF FOUND THEN IF replacement.replaces_id IS DISTINCT FROM old.id OR replacement.request_hash<>p_hash OR replacement.token_hash<>p_token THEN RAISE EXCEPTION 'Request mismatch' USING ERRCODE='40001'; END IF;RETURN anna_barber.booking_view(replacement); END IF;
 now_local:=clock_timestamp() AT TIME ZONE u.timezone;
 IF old.status NOT IN ('confirmed','pending') OR (old.day+old.start_minute*interval '1 minute')<=now_local OR (old.day=p_day AND old.start_minute=p_start) OR EXISTS(SELECT 1 FROM anna_barber.bookings x WHERE x.organization_id=p_org AND x.unit_id=p_unit AND x.replaces_id=old.id AND x.status='pending') OR (old.status='pending' AND old.replaces_id IS NOT NULL) THEN RAISE EXCEPTION 'Reschedule not allowed' USING ERRCODE='40001'; END IF;
 SELECT array_agg((i->>'id')::uuid) INTO services FROM jsonb_array_elements(old.items) i;
 keep_old:=u.booking_mode='manual' AND old.status='confirmed';
 IF NOT keep_old THEN
  UPDATE anna_barber.bookings SET status='rescheduled',decided_at=clock_timestamp(),revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND id=old.id;
  UPDATE anna_barber.booking_slots SET active=false WHERE organization_id=p_org AND unit_id=p_unit AND booking_id=old.id AND active;
 END IF;
 result:=anna_barber.reserve_guest_v2(p_org,p_unit,old.professional_id,p_day,p_start,services,p_total,p_duration,old.customer_name,old.customer_phone,old.reminder_consent,p_id,p_request,p_hash,p_code,p_token,old.id);
 IF NOT keep_old THEN UPDATE anna_barber.bookings SET replaced_by=p_id WHERE organization_id=p_org AND unit_id=p_unit AND id=old.id; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION anna_barber.reschedule_guest(uuid,uuid,text,text,date,smallint,integer,integer,uuid,uuid,text,text) FROM PUBLIC;
CREATE OR REPLACE FUNCTION anna_barber.manage_guest(p_org uuid,p_unit uuid,p_code text,p_token text,p_cancel boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE b anna_barber.bookings%ROWTYPE; z text; now_local timestamp;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 SELECT timezone INTO z FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM anna_barber.expire_pending(p_org,p_unit);
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND code=p_code AND token_hash=p_token FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_cancel AND b.status IN ('confirmed','pending') THEN
  now_local:=clock_timestamp() AT TIME ZONE z;
  IF (b.day+b.start_minute*interval '1 minute')<=now_local THEN RAISE EXCEPTION 'Past appointment' USING ERRCODE='40001'; END IF;
  UPDATE anna_barber.bookings SET status='canceled',canceled_at=clock_timestamp(),revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND id=b.id RETURNING * INTO b;
  WITH children AS (UPDATE anna_barber.bookings SET status='canceled',canceled_at=clock_timestamp(),revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND replaces_id=b.id AND status='pending' RETURNING id)
  UPDATE anna_barber.booking_slots s SET active=false WHERE s.organization_id=p_org AND s.unit_id=p_unit AND s.active AND (s.booking_id=b.id OR s.booking_id IN (SELECT id FROM children));
 END IF;
 RETURN anna_barber.booking_view(b);
END $$;
REVOKE ALL ON FUNCTION anna_barber.manage_guest(uuid,uuid,text,text,boolean) FROM PUBLIC;
CREATE FUNCTION anna_barber.decide_booking(p_org uuid,p_unit uuid,p_id uuid,p_actor uuid,p_revision integer,p_approve boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE b anna_barber.bookings%ROWTYPE; old anna_barber.bookings%ROWTYPE; z text; now_local timestamp;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 SELECT timezone INTO z FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unit missing' USING ERRCODE='42501'; END IF;
 PERFORM anna_barber.expire_pending(p_org,p_unit);
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND id=p_id FOR UPDATE;
 IF NOT FOUND OR b.status<>'pending' OR b.revision<>p_revision THEN RAISE EXCEPTION 'Request no longer pending' USING ERRCODE='40001'; END IF;
 now_local:=clock_timestamp() AT TIME ZONE z;
 IF p_approve THEN
  IF (b.day+b.start_minute*interval '1 minute')<=now_local OR b.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Expired' USING ERRCODE='40001'; END IF;
  IF b.replaces_id IS NOT NULL THEN
   SELECT * INTO old FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND id=b.replaces_id FOR UPDATE;
   IF NOT FOUND OR NOT (old.status='confirmed' AND (old.day+old.start_minute*interval '1 minute')>now_local OR old.status='rescheduled' AND old.replaced_by=b.id) THEN RAISE EXCEPTION 'Original no longer available' USING ERRCODE='40001'; END IF;
   IF old.status='confirmed' THEN UPDATE anna_barber.bookings SET status='rescheduled',replaced_by=b.id,decided_at=clock_timestamp(),revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND id=old.id;
    UPDATE anna_barber.booking_slots SET active=false WHERE organization_id=p_org AND unit_id=p_unit AND booking_id=old.id AND active; END IF;
  END IF;
  UPDATE anna_barber.bookings SET status='confirmed',decided_at=clock_timestamp(),decided_by=p_actor,decision_reason=p_reason,revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND id=b.id RETURNING * INTO b;
 ELSE
  UPDATE anna_barber.bookings SET status='rejected',decided_at=clock_timestamp(),decided_by=p_actor,decision_reason=p_reason,revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND id=b.id RETURNING * INTO b;
  UPDATE anna_barber.booking_slots SET active=false WHERE organization_id=p_org AND unit_id=p_unit AND booking_id=b.id AND active;
 END IF;
 RETURN anna_barber.booking_view(b);
END $$;
REVOKE ALL ON FUNCTION anna_barber.decide_booking(uuid,uuid,uuid,uuid,integer,boolean,text) FROM PUBLIC;
