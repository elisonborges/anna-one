-- BAR-02: persistent guest booking, no account or payment.
CREATE TABLE anna_barber.bookings(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,professional_id uuid NOT NULL,id uuid NOT NULL,request_id uuid NOT NULL,request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),
 code text NOT NULL CHECK(code ~ '^[A-F0-9]{8}$'),token_hash text NOT NULL CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 day date NOT NULL,start_minute smallint NOT NULL,end_minute smallint NOT NULL,blocked_end smallint NOT NULL,
 total_cents integer NOT NULL CHECK(total_cents BETWEEN 0 AND 100000000),items jsonb NOT NULL,professional_name text NOT NULL,
 customer_name text NOT NULL CHECK(length(trim(customer_name)) BETWEEN 2 AND 120),customer_phone text NOT NULL CHECK(customer_phone ~ '^55[1-9][0-9]{9,10}$'),
 reminder_consent boolean NOT NULL DEFAULT false,status text NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','canceled')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),canceled_at timestamptz,
 PRIMARY KEY(organization_id,unit_id,id),UNIQUE(organization_id,unit_id,request_id),UNIQUE(organization_id,unit_id,code),UNIQUE(organization_id,unit_id,id,professional_id,day),
 FOREIGN KEY(organization_id,unit_id,professional_id) REFERENCES anna_barber.professionals(organization_id,unit_id,id),
 CHECK(start_minute>=0 AND start_minute<end_minute AND end_minute<=blocked_end AND blocked_end<=1440 AND end_minute-start_minute<=480),
 CHECK((status='canceled')=(canceled_at IS NOT NULL))
);
CREATE TABLE anna_barber.booking_slots(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,professional_id uuid NOT NULL,day date NOT NULL,minute smallint NOT NULL CHECK(minute BETWEEN 0 AND 1439),
 booking_id uuid NOT NULL,active boolean NOT NULL DEFAULT true,
 PRIMARY KEY(organization_id,unit_id,booking_id,minute),
 FOREIGN KEY(organization_id,unit_id,booking_id,professional_id,day) REFERENCES anna_barber.bookings(organization_id,unit_id,id,professional_id,day)
);
CREATE UNIQUE INDEX barber_slot_unique_active ON anna_barber.booking_slots(organization_id,unit_id,professional_id,day,minute) WHERE active;
CREATE INDEX barber_bookings_day ON anna_barber.bookings(organization_id,unit_id,professional_id,day,status);
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['bookings','booking_slots'] LOOP
  EXECUTE format('ALTER TABLE anna_barber.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE anna_barber.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('CREATE POLICY tenant_scope ON anna_barber.%I USING (organization_id::text=current_setting(''anna_barber.organization_id'',true)) WITH CHECK (organization_id::text=current_setting(''anna_barber.organization_id'',true))',tbl);
  EXECUTE format('REVOKE ALL ON anna_barber.%I FROM PUBLIC',tbl);
 END LOOP;
END $$;
CREATE FUNCTION anna_barber.reserve_guest(p_org uuid,p_unit uuid,p_pro uuid,p_day date,p_start smallint,p_services uuid[],p_expected_total integer,p_expected_duration integer,p_name text,p_phone text,p_reminder boolean,p_id uuid,p_request uuid,p_hash text,p_code text,p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE u anna_barber.units%ROWTYPE; pro anna_barber.professionals%ROWTYPE; b anna_barber.bookings%ROWTYPE; w anna_barber.working_hours%ROWTYPE; ex anna_barber.date_exceptions%ROWTYPE; ts timestamp; open_min integer; close_min integer; bs integer; be integer; total integer; duration integer; n integer; item_list jsonb; finish integer; blocked integer;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR cardinality(p_services) NOT BETWEEN 1 AND 10 OR (SELECT count(DISTINCT x) FROM unnest(p_services) x)<>cardinality(p_services) THEN RAISE EXCEPTION 'Invalid input' USING ERRCODE='23514'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit AND active AND public_enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unit closed' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND request_id=p_request;
 IF FOUND THEN IF b.request_hash<>p_hash OR b.token_hash<>p_token THEN RAISE EXCEPTION 'Request mismatch' USING ERRCODE='40001'; END IF;
  RETURN jsonb_build_object('code',b.code,'day',b.day,'start',b.start_minute,'end',b.end_minute,'total',b.total_cents,'items',b.items,'professional',b.professional_name,'status',b.status); END IF;
 ts:=clock_timestamp() AT TIME ZONE u.timezone;
 IF p_day<ts::date OR p_day>ts::date+6 OR (p_day=ts::date AND p_start<=extract(hour FROM ts)*60+extract(minute FROM ts)) THEN RAISE EXCEPTION 'Outside booking window' USING ERRCODE='40001'; END IF;
 IF (SELECT count(*) FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND day>=ts::date AND status='confirmed' AND customer_phone=p_phone)>=3 OR (SELECT count(*) FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND day=p_day AND status='confirmed')>=80 THEN RAISE EXCEPTION 'Pilot limit' USING ERRCODE='40001'; END IF;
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
 INSERT INTO anna_barber.bookings(organization_id,unit_id,professional_id,id,request_id,request_hash,code,token_hash,day,start_minute,end_minute,blocked_end,total_cents,items,professional_name,customer_name,customer_phone,reminder_consent)
 VALUES(p_org,p_unit,p_pro,p_id,p_request,p_hash,p_code,p_token,p_day,p_start,finish,blocked,total,item_list,pro.display_name,p_name,p_phone,p_reminder) RETURNING * INTO b;
 INSERT INTO anna_barber.booking_slots(organization_id,unit_id,professional_id,day,minute,booking_id)
 SELECT p_org,p_unit,p_pro,p_day,m,p_id FROM generate_series(p_start,blocked-1) m;
 RETURN jsonb_build_object('code',b.code,'day',b.day,'start',b.start_minute,'end',b.end_minute,'total',b.total_cents,'items',b.items,'professional',b.professional_name,'status',b.status);
END $$;
REVOKE ALL ON FUNCTION anna_barber.reserve_guest(uuid,uuid,uuid,date,smallint,uuid[],integer,integer,text,text,boolean,uuid,uuid,text,text,text) FROM PUBLIC;
CREATE FUNCTION anna_barber.manage_guest(p_org uuid,p_unit uuid,p_code text,p_token text,p_cancel boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE b anna_barber.bookings%ROWTYPE; z text; now_local timestamp;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND code=p_code AND token_hash=p_token FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_cancel AND b.status='confirmed' THEN
  SELECT timezone INTO z FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit;
  now_local:=clock_timestamp() AT TIME ZONE z;
  IF (b.day+b.start_minute*interval '1 minute')<=now_local THEN RAISE EXCEPTION 'Past appointment' USING ERRCODE='40001'; END IF;
  UPDATE anna_barber.bookings SET status='canceled',canceled_at=clock_timestamp() WHERE organization_id=p_org AND unit_id=p_unit AND id=b.id RETURNING * INTO b;
  UPDATE anna_barber.booking_slots SET active=false WHERE organization_id=p_org AND unit_id=p_unit AND booking_id=b.id AND active;
 END IF;
 RETURN jsonb_build_object('code',b.code,'day',b.day,'start',b.start_minute,'end',b.end_minute,'total',b.total_cents,'items',b.items,'professional',b.professional_name,'status',b.status);
END $$;
REVOKE ALL ON FUNCTION anna_barber.manage_guest(uuid,uuid,text,text,boolean) FROM PUBLIC;
