-- BAR-03 queue and arrival. Independent from payment and formal attendance.
ALTER TABLE anna_barber.units ADD COLUMN queue_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE anna_barber.queue_entries(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,day date NOT NULL,request_id uuid NOT NULL,request_hash text NOT NULL CHECK(request_hash ~ '^[0-9a-f]{64}$'),code text NOT NULL CHECK(code ~ '^[A-F0-9]{8}$'),token_hash text NOT NULL CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 booking_id uuid,requested_professional_id uuid,assigned_professional_id uuid,
 customer_name text NOT NULL CHECK(length(trim(customer_name)) BETWEEN 2 AND 120),customer_phone text NOT NULL DEFAULT '' CHECK(customer_phone='' OR customer_phone ~ '^55[1-9][0-9]{9,10}$'),
 services uuid[] NOT NULL CHECK(cardinality(services) BETWEEN 1 AND 10),items jsonb NOT NULL DEFAULT '[]',total_cents integer CHECK(total_cents BETWEEN 0 AND 100000000),duration integer CHECK(duration BETWEEN 1 AND 480),scheduled_start smallint,
 state text NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','called','in_service','completed','canceled','no_show')),revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 arrived_at timestamptz NOT NULL DEFAULT clock_timestamp(),called_at timestamptz,started_at timestamptz,ended_at timestamptz,
 occupied_from smallint,occupied_until smallint,source text NOT NULL CHECK(source IN ('public','admin','appointment')),
 PRIMARY KEY(organization_id,unit_id,id),UNIQUE(organization_id,unit_id,request_id),UNIQUE(organization_id,unit_id,code),UNIQUE(organization_id,unit_id,booking_id),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_barber.units(organization_id,id),
 FOREIGN KEY(organization_id,unit_id,booking_id) REFERENCES anna_barber.bookings(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,requested_professional_id) REFERENCES anna_barber.professionals(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,assigned_professional_id) REFERENCES anna_barber.professionals(organization_id,unit_id,id),
 CHECK((state NOT IN ('called','in_service')) OR (assigned_professional_id IS NOT NULL AND occupied_from IS NOT NULL AND occupied_until IS NOT NULL AND occupied_until>occupied_from))
);
CREATE UNIQUE INDEX barber_queue_one_active_professional ON anna_barber.queue_entries(organization_id,unit_id,assigned_professional_id) WHERE state IN ('called','in_service');
CREATE INDEX barber_queue_day ON anna_barber.queue_entries(organization_id,unit_id,day,state,arrived_at);
CREATE TABLE anna_barber.queue_events(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,entry_id uuid NOT NULL,revision integer NOT NULL,event text NOT NULL,actor_id uuid,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,entry_id,revision),FOREIGN KEY(organization_id,unit_id,entry_id) REFERENCES anna_barber.queue_entries(organization_id,unit_id,id)
);
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['queue_entries','queue_events'] LOOP
  EXECUTE format('ALTER TABLE anna_barber.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE anna_barber.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('CREATE POLICY tenant_scope ON anna_barber.%I USING (organization_id::text=current_setting(''anna_barber.organization_id'',true)) WITH CHECK (organization_id::text=current_setting(''anna_barber.organization_id'',true))',tbl);
  EXECUTE format('REVOKE ALL ON anna_barber.%I FROM PUBLIC',tbl);
 END LOOP;
END $$;
CREATE FUNCTION anna_barber.queue_view(q anna_barber.queue_entries)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
 SELECT jsonb_build_object('code',q.code,'day',q.day,'state',CASE WHEN q.booking_id IS NOT NULL AND q.state IN ('waiting','called') AND NOT EXISTS(SELECT 1 FROM anna_barber.bookings b WHERE b.organization_id=q.organization_id AND b.unit_id=q.unit_id AND b.id=q.booking_id AND b.status='confirmed') THEN 'canceled' ELSE q.state END,'name',q.customer_name,'position',CASE WHEN q.state='waiting' THEN 1+(SELECT count(*) FROM anna_barber.queue_entries x WHERE x.organization_id=q.organization_id AND x.unit_id=q.unit_id AND x.day=q.day AND x.state='waiting' AND x.requested_professional_id IS NOT DISTINCT FROM q.requested_professional_id AND (x.arrived_at,x.id)<(q.arrived_at,q.id)) ELSE NULL END,'professional',(SELECT p.display_name FROM anna_barber.professionals p WHERE p.organization_id=q.organization_id AND p.unit_id=q.unit_id AND p.id=COALESCE(q.assigned_professional_id,q.requested_professional_id)),'items',q.items,'total',q.total_cents,'duration',q.duration,'source',q.source);
$$;
REVOKE ALL ON FUNCTION anna_barber.queue_view(anna_barber.queue_entries) FROM PUBLIC;
CREATE FUNCTION anna_barber.join_queue(p_org uuid,p_unit uuid,p_pro uuid,p_services uuid[],p_name text,p_phone text,p_booking_code text,p_booking_token text,p_id uuid,p_request uuid,p_hash text,p_code text,p_token text,p_public boolean,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE u anna_barber.units%ROWTYPE; q anna_barber.queue_entries%ROWTYPE; b anna_barber.bookings%ROWTYPE; d date; service_ids uuid[]; preferred uuid; full_name text; phone text; source text; booked uuid; scheduled smallint; snapshot jsonb:='[]'; quote_total integer; quote_duration integer;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR (NOT p_public AND p_actor IS NULL) THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit AND active AND (NOT p_public OR queue_enabled) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Queue closed' USING ERRCODE='42501'; END IF;
 d:=(clock_timestamp() AT TIME ZONE u.timezone)::date;
 SELECT * INTO q FROM anna_barber.queue_entries WHERE organization_id=p_org AND unit_id=p_unit AND request_id=p_request;
 IF FOUND THEN IF q.request_hash<>p_hash OR q.token_hash<>p_token THEN RAISE EXCEPTION 'Request mismatch' USING ERRCODE='40001'; END IF;RETURN anna_barber.queue_view(q); END IF;
 IF (SELECT count(*) FROM anna_barber.queue_entries WHERE organization_id=p_org AND unit_id=p_unit AND day=d)>=120 THEN RAISE EXCEPTION 'Daily pilot limit' USING ERRCODE='40001'; END IF;
 IF p_booking_code IS NOT NULL THEN
  SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND code=p_booking_code AND status='confirmed' AND day=d AND (NOT p_public OR token_hash=p_booking_token) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking not eligible' USING ERRCODE='40001'; END IF;
  booked:=b.id;preferred:=b.professional_id;scheduled:=b.start_minute;full_name:=b.customer_name;phone:=b.customer_phone;snapshot:=b.items;quote_total:=b.total_cents;quote_duration:=b.end_minute-b.start_minute;source:='appointment';
  SELECT array_agg((x->>'id')::uuid) INTO service_ids FROM jsonb_array_elements(b.items) x;
 ELSE
  preferred:=p_pro;service_ids:=p_services;full_name:=p_name;phone:=p_phone;source:=CASE WHEN p_public THEN 'public' ELSE 'admin' END;
  IF cardinality(service_ids) NOT BETWEEN 1 AND 10 OR (SELECT count(DISTINCT x) FROM unnest(service_ids) x)<>cardinality(service_ids) THEN RAISE EXCEPTION 'Invalid services' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT p.id FROM anna_barber.professionals p JOIN anna_barber.professional_services a ON a.organization_id=p.organization_id AND a.unit_id=p.unit_id AND a.professional_id=p.id JOIN anna_barber.services s ON s.organization_id=a.organization_id AND s.unit_id=a.unit_id AND s.id=a.service_id WHERE p.organization_id=p_org AND p.unit_id=p_unit AND p.active AND (preferred IS NULL OR p.id=preferred) AND a.active AND s.active AND s.id=ANY(service_ids) GROUP BY p.id HAVING count(*)=cardinality(service_ids) AND sum(COALESCE(a.duration_override_minutes,s.duration_minutes))<=480 AND sum(COALESCE(a.price_override_cents,s.price_cents))<=100000000) THEN RAISE EXCEPTION 'No eligible professional' USING ERRCODE='40001'; END IF;
  IF phone<>'' AND EXISTS(SELECT 1 FROM anna_barber.queue_entries WHERE organization_id=p_org AND unit_id=p_unit AND day=d AND customer_phone=phone AND state IN ('waiting','called','in_service')) THEN RAISE EXCEPTION 'Already queued' USING ERRCODE='40001'; END IF;
 END IF;
 INSERT INTO anna_barber.queue_entries(organization_id,unit_id,id,day,request_id,request_hash,code,token_hash,booking_id,requested_professional_id,customer_name,customer_phone,services,items,total_cents,duration,scheduled_start,source)
 VALUES(p_org,p_unit,p_id,d,p_request,p_hash,p_code,p_token,booked,preferred,full_name,phone,service_ids,snapshot,quote_total,quote_duration,scheduled,source) RETURNING * INTO q;
 INSERT INTO anna_barber.queue_events(organization_id,unit_id,entry_id,revision,event,actor_id) VALUES(p_org,p_unit,q.id,1,'joined',p_actor);
 RETURN anna_barber.queue_view(q);
END $$;
REVOKE ALL ON FUNCTION anna_barber.join_queue(uuid,uuid,uuid,uuid[],text,text,text,text,uuid,uuid,text,text,text,boolean,uuid) FROM PUBLIC;
CREATE FUNCTION anna_barber.queue_guest_status(p_org uuid,p_unit uuid,p_code text,p_token text,p_cancel boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE q anna_barber.queue_entries%ROWTYPE;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO q FROM anna_barber.queue_entries WHERE organization_id=p_org AND unit_id=p_unit AND code=p_code AND token_hash=p_token FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_cancel AND q.state IN ('waiting','called') THEN
  UPDATE anna_barber.queue_entries SET state='canceled',ended_at=clock_timestamp(),revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND id=q.id RETURNING * INTO q;
  INSERT INTO anna_barber.queue_events(organization_id,unit_id,entry_id,revision,event) VALUES(p_org,p_unit,q.id,q.revision,'canceled');
 END IF;
 RETURN anna_barber.queue_view(q);
END $$;
REVOKE ALL ON FUNCTION anna_barber.queue_guest_status(uuid,uuid,text,text,boolean) FROM PUBLIC;
CREATE FUNCTION anna_barber.transition_queue(p_org uuid,p_unit uuid,p_id uuid,p_revision integer,p_action text,p_pro uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE u anna_barber.units%ROWTYPE; q anna_barber.queue_entries%ROWTYPE; b anna_barber.bookings%ROWTYPE; w anna_barber.working_hours%ROWTYPE; ex anna_barber.date_exceptions%ROWTYPE; ts timestamp; now_min integer; open_min integer; close_min integer; bs integer; be integer; end_min integer; n integer; amount integer; dur integer; item_snapshot jsonb; professional uuid; new_state text;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR p_actor IS NULL THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unit missing' USING ERRCODE='42501'; END IF;
 SELECT * INTO q FROM anna_barber.queue_entries WHERE organization_id=p_org AND unit_id=p_unit AND id=p_id FOR UPDATE;
 IF NOT FOUND OR q.revision<>p_revision THEN RAISE EXCEPTION 'Stale queue' USING ERRCODE='40001'; END IF;
 IF p_action='call' AND q.state='waiting' THEN new_state:='called';professional:=p_pro;
 ELSIF p_action='start' AND q.state='called' THEN new_state:='in_service';professional:=q.assigned_professional_id;
 ELSIF p_action='complete' AND q.state='in_service' THEN new_state:='completed';
 ELSIF p_action='cancel' AND q.state IN ('waiting','called') THEN new_state:='canceled';
 ELSIF p_action='no_show' AND q.state IN ('waiting','called') THEN new_state:='no_show';
 ELSE RAISE EXCEPTION 'Invalid transition' USING ERRCODE='40001'; END IF;
 IF new_state IN ('called','in_service') THEN
  ts:=clock_timestamp() AT TIME ZONE u.timezone;now_min:=extract(hour FROM ts)*60+extract(minute FROM ts);
  IF NOT u.active OR q.day<>ts::date OR professional IS NULL OR (q.requested_professional_id IS NOT NULL AND q.requested_professional_id<>professional) THEN RAISE EXCEPTION 'Invalid professional or day' USING ERRCODE='40001'; END IF;
  PERFORM 1 FROM anna_barber.professionals WHERE organization_id=p_org AND unit_id=p_unit AND id=professional AND active FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM anna_barber.journeys j WHERE j.organization_id=p_org AND j.unit_id=p_unit AND j.professional_id=professional AND (j.state='paused' OR (j.day=q.day AND j.state='ended'))) THEN RAISE EXCEPTION 'Professional unavailable' USING ERRCODE='40001'; END IF;
  IF q.booking_id IS NOT NULL THEN
   SELECT * INTO b FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND id=q.booking_id AND status='confirmed' AND professional_id=professional AND day=q.day FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Booking not valid' USING ERRCODE='40001'; END IF;
   dur:=b.end_minute-b.start_minute;amount:=b.total_cents;item_snapshot:=b.items;
  ELSE
   IF p_action='call' AND EXISTS(SELECT 1 FROM anna_barber.queue_entries x JOIN anna_barber.bookings sched ON sched.organization_id=x.organization_id AND sched.unit_id=x.unit_id AND sched.id=x.booking_id WHERE x.organization_id=p_org AND x.unit_id=p_unit AND x.day=q.day AND x.state='waiting' AND sched.status='confirmed' AND sched.professional_id=professional AND sched.start_minute<=now_min+15) THEN RAISE EXCEPTION 'Scheduled client priority' USING ERRCODE='40001'; END IF;
   SELECT count(*),sum(COALESCE(a.duration_override_minutes,s.duration_minutes)),sum(COALESCE(a.price_override_cents,s.price_cents)),jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'price',COALESCE(a.price_override_cents,s.price_cents),'duration',COALESCE(a.duration_override_minutes,s.duration_minutes)) ORDER BY s.id) INTO n,dur,amount,item_snapshot FROM anna_barber.professional_services a JOIN anna_barber.services s ON s.organization_id=a.organization_id AND s.unit_id=a.unit_id AND s.id=a.service_id WHERE a.organization_id=p_org AND a.unit_id=p_unit AND a.professional_id=professional AND a.active AND s.active AND s.id=ANY(q.services);
   IF n<>cardinality(q.services) OR dur NOT BETWEEN 1 AND 480 OR amount NOT BETWEEN 0 AND 100000000 THEN RAISE EXCEPTION 'Services unavailable' USING ERRCODE='40001'; END IF;
   IF p_action='start' AND q.duration IS NOT NULL THEN dur:=q.duration;amount:=q.total_cents;item_snapshot:=q.items;END IF;
  END IF;
  SELECT * INTO ex FROM anna_barber.date_exceptions WHERE organization_id=p_org AND unit_id=p_unit AND professional_id=professional AND day=q.day FOR SHARE;
  IF FOUND AND ex.mode='closed' THEN RAISE EXCEPTION 'Closed' USING ERRCODE='40001'; ELSIF FOUND AND ex.mode='working' THEN open_min:=ex.start_minute;close_min:=ex.end_minute;bs:=ex.break_start_minute;be:=ex.break_end_minute;
  ELSE SELECT * INTO w FROM anna_barber.working_hours WHERE organization_id=p_org AND unit_id=p_unit AND professional_id=professional AND weekday=extract(dow FROM q.day)::smallint AND active FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Closed' USING ERRCODE='40001'; END IF;open_min:=w.start_minute;close_min:=w.end_minute;bs:=w.break_start_minute;be:=w.break_end_minute; END IF;
  end_min:=now_min+dur+5;
  IF now_min<open_min OR end_min>close_min OR (bs IS NOT NULL AND now_min<be AND end_min>bs) OR EXISTS(SELECT 1 FROM anna_barber.bookings z WHERE z.organization_id=p_org AND z.unit_id=p_unit AND z.professional_id=professional AND z.day=q.day AND (z.status='confirmed' OR z.status='pending' AND z.expires_at>clock_timestamp()) AND (q.booking_id IS NULL OR z.id<>q.booking_id) AND z.start_minute<end_min AND z.blocked_end>now_min) THEN RAISE EXCEPTION 'Conflict with schedule or booking' USING ERRCODE='40001'; END IF;
  UPDATE anna_barber.queue_entries SET state=new_state,assigned_professional_id=professional,items=item_snapshot,total_cents=amount,duration=dur,occupied_from=now_min,occupied_until=end_min,called_at=CASE WHEN p_action='call' THEN clock_timestamp() ELSE called_at END,started_at=CASE WHEN p_action='start' THEN clock_timestamp() ELSE started_at END,revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND id=q.id RETURNING * INTO q;
 ELSE UPDATE anna_barber.queue_entries SET state=new_state,ended_at=clock_timestamp(),revision=revision+1 WHERE organization_id=p_org AND unit_id=p_unit AND id=q.id RETURNING * INTO q; END IF;
 INSERT INTO anna_barber.queue_events(organization_id,unit_id,entry_id,revision,event,actor_id) VALUES(p_org,p_unit,q.id,q.revision,new_state,p_actor);
 RETURN anna_barber.queue_view(q);
END $$;
REVOKE ALL ON FUNCTION anna_barber.transition_queue(uuid,uuid,uuid,integer,text,uuid,uuid) FROM PUBLIC;
CREATE OR REPLACE FUNCTION anna_barber.reserve_guest_v2(p_org uuid,p_unit uuid,p_pro uuid,p_day date,p_start smallint,p_services uuid[],p_expected_total integer,p_expected_duration integer,p_name text,p_phone text,p_reminder boolean,p_id uuid,p_request uuid,p_hash text,p_code text,p_token text,p_replaces uuid)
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
 IF EXISTS(SELECT 1 FROM anna_barber.queue_entries q WHERE q.organization_id=p_org AND q.unit_id=p_unit AND q.assigned_professional_id=p_pro AND q.state IN ('called','in_service') AND (q.day=p_day AND q.occupied_from<blocked AND (q.occupied_until>p_start OR (q.day=ts::date AND q.occupied_until<=extract(hour FROM ts)*60+extract(minute FROM ts))) OR q.day<ts::date AND p_day=ts::date)) THEN RAISE EXCEPTION 'Active queue conflict' USING ERRCODE='40001'; END IF;
 mode:=CASE WHEN u.booking_mode='manual' THEN 'pending' ELSE 'confirmed' END;
 IF mode='pending' THEN deadline:=LEAST(clock_timestamp()+make_interval(mins=>u.approval_minutes),(p_day+p_start*interval '1 minute') AT TIME ZONE u.timezone); END IF;
 INSERT INTO anna_barber.bookings(organization_id,unit_id,professional_id,id,request_id,request_hash,code,token_hash,day,start_minute,end_minute,blocked_end,total_cents,items,professional_name,customer_name,customer_phone,reminder_consent,status,expires_at,replaces_id)
 VALUES(p_org,p_unit,p_pro,p_id,p_request,p_hash,p_code,p_token,p_day,p_start,finish,blocked,total,item_list,pro.display_name,p_name,p_phone,p_reminder,mode,deadline,p_replaces) RETURNING * INTO b;
 INSERT INTO anna_barber.booking_slots(organization_id,unit_id,professional_id,day,minute,booking_id)
 SELECT p_org,p_unit,p_pro,p_day,m,p_id FROM generate_series(p_start,blocked-1) m;
 RETURN anna_barber.booking_view(b);
END $$;
-- A canceled/rescheduled booking invalidates a waiting/called check-in; an in-service
-- appointment cannot be canceled remotely until the operational record is closed.
CREATE FUNCTION anna_barber.sync_booking_queue() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE q record;
BEGIN
 IF OLD.status='confirmed' AND NEW.status IN ('canceled','rescheduled') THEN
  IF EXISTS(SELECT 1 FROM anna_barber.queue_entries WHERE organization_id=NEW.organization_id AND unit_id=NEW.unit_id AND booking_id=NEW.id AND state='in_service') THEN RAISE EXCEPTION 'Appointment in service' USING ERRCODE='40001'; END IF;
  FOR q IN UPDATE anna_barber.queue_entries SET state='canceled',ended_at=clock_timestamp(),revision=revision+1 WHERE organization_id=NEW.organization_id AND unit_id=NEW.unit_id AND booking_id=NEW.id AND state IN ('waiting','called') RETURNING id,revision LOOP
   INSERT INTO anna_barber.queue_events(organization_id,unit_id,entry_id,revision,event) VALUES(NEW.organization_id,NEW.unit_id,q.id,q.revision,'booking_changed');
  END LOOP;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION anna_barber.sync_booking_queue() FROM PUBLIC;
CREATE TRIGGER barber_booking_queue_sync AFTER UPDATE OF status ON anna_barber.bookings FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION anna_barber.sync_booking_queue();
