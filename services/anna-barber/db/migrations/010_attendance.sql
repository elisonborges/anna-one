-- Operational service tabs: append-only revisions, never payment or fiscal records.
CREATE TABLE anna_barber.attendance_revisions(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,entry_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 100),
 state text NOT NULL CHECK(state IN ('draft','closed')),
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items)<=20),
 total_cents integer NOT NULL CHECK(total_cents BETWEEN 0 AND 200000000),
 duration integer NOT NULL CHECK(duration BETWEEN 0 AND 960),
 event text NOT NULL CHECK(event IN ('open','add','remove','close')),
 reason text NOT NULL DEFAULT '' CHECK(length(reason)<=200),
 actor_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,entry_id,revision),
 FOREIGN KEY(organization_id,unit_id,entry_id) REFERENCES anna_barber.queue_entries(organization_id,unit_id,id)
);
ALTER TABLE anna_barber.attendance_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_barber.attendance_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON anna_barber.attendance_revisions USING (organization_id::text=current_setting('anna_barber.organization_id',true)) WITH CHECK (organization_id::text=current_setting('anna_barber.organization_id',true));
REVOKE ALL ON anna_barber.attendance_revisions FROM PUBLIC;
CREATE FUNCTION anna_barber.attendance_tab(p_org uuid,p_unit uuid,p_entry uuid,p_actor uuid,p_pro uuid,p_action text,p_revision integer,p_service uuid,p_line text,p_reason text,p_expected integer,p_expected_duration integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE q anna_barber.queue_entries%ROWTYPE; t anna_barber.attendance_revisions%ROWTYPE; options jsonb; actual jsonb; service jsonb; rev integer; total integer; mins integer; next_state text; history jsonb; u anna_barber.units%ROWTYPE; w anna_barber.working_hours%ROWTYPE; ex anna_barber.date_exceptions%ROWTYPE; ts timestamp; now_min integer; new_end integer; open_min integer; close_min integer; bs integer; be integer;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR p_actor IS NULL THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='42501'; END IF;
 -- Match the queue transition lock order and recheck the professional link.
 IF p_pro IS NOT NULL THEN
  PERFORM 1 FROM anna_barber.professional_portal_links WHERE organization_id=p_org AND unit_id=p_unit AND professional_id=p_pro AND subject_id=p_actor AND active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Link not available' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unit missing' USING ERRCODE='42501'; END IF;
 SELECT * INTO q FROM anna_barber.queue_entries WHERE organization_id=p_org AND unit_id=p_unit AND id=p_entry AND state IN ('in_service','completed') FOR UPDATE;
 IF NOT FOUND OR (p_pro IS NOT NULL AND q.assigned_professional_id IS DISTINCT FROM p_pro) THEN RAISE EXCEPTION 'Attendance not available' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM anna_barber.attendance_revisions WHERE organization_id=p_org AND unit_id=p_unit AND entry_id=p_entry ORDER BY revision DESC LIMIT 1;
 rev:=COALESCE(t.revision,0);
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'price',COALESCE(a.price_override_cents,s.price_cents),'duration',COALESCE(a.duration_override_minutes,s.duration_minutes)) ORDER BY s.title),'[]') INTO options
 FROM anna_barber.professional_services a JOIN anna_barber.services s ON s.organization_id=a.organization_id AND s.unit_id=a.unit_id AND s.id=a.service_id
 WHERE a.organization_id=p_org AND a.unit_id=p_unit AND a.professional_id=q.assigned_professional_id AND a.active AND s.active;
 IF p_action<>'read' THEN
  IF p_revision IS DISTINCT FROM rev OR t.state='closed' OR rev>=100 THEN RAISE EXCEPTION 'Stale or closed' USING ERRCODE='40001'; END IF;
  next_state:='draft';
  IF p_action='open' AND rev=0 THEN
   SELECT COALESCE(jsonb_agg(x||jsonb_build_object('line','planned-'||n,'origin','planned') ORDER BY n),'[]') INTO actual FROM jsonb_array_elements(q.items) WITH ORDINALITY AS a(x,n);
  ELSIF rev>0 AND p_action='add' THEN
   SELECT x INTO service FROM jsonb_array_elements(options) x WHERE x->>'id'=p_service::text;
   IF service IS NULL OR p_expected IS DISTINCT FROM (service->>'price')::integer OR p_expected_duration IS DISTINCT FROM (service->>'duration')::integer OR length(trim(p_reason))<2 OR jsonb_array_length(t.items)>=20 THEN RAISE EXCEPTION 'Service or agreed price changed' USING ERRCODE='40001'; END IF;
   actual:=t.items||jsonb_build_array(service||jsonb_build_object('line','extra-'||(rev+1),'origin','extra'));
  ELSIF rev>0 AND p_action='remove' THEN
   IF length(trim(p_reason))<2 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(t.items) x WHERE x->>'line'=p_line) THEN RAISE EXCEPTION 'Invalid line or reason' USING ERRCODE='23514'; END IF;
   SELECT COALESCE(jsonb_agg(x ORDER BY n),'[]') INTO actual FROM jsonb_array_elements(t.items) WITH ORDINALITY AS a(x,n) WHERE x->>'line'<>p_line;
  ELSIF rev>0 AND p_action='close' AND q.state='completed' THEN
   actual:=t.items;next_state:='closed';
  ELSE RAISE EXCEPTION 'Invalid attendance transition' USING ERRCODE='40001'; END IF;
  SELECT COALESCE(sum((x->>'price')::integer),0),COALESCE(sum((x->>'duration')::integer),0) INTO total,mins FROM jsonb_array_elements(actual) x;
  -- Extend only the operational occupation, never the original quote or booking.
  IF p_action='add' AND q.state='in_service' THEN
   ts:=clock_timestamp() AT TIME ZONE u.timezone;now_min:=extract(hour FROM ts)*60+extract(minute FROM ts);
   new_end:=GREATEST(q.occupied_from+mins+5,now_min+(service->>'duration')::integer+5,q.occupied_until);
   IF NOT u.active OR q.day<>ts::date THEN RAISE EXCEPTION 'Day unavailable' USING ERRCODE='40001'; END IF;
   IF new_end>q.occupied_until THEN
    PERFORM 1 FROM anna_barber.professionals WHERE organization_id=p_org AND unit_id=p_unit AND id=q.assigned_professional_id AND active FOR UPDATE;
    IF NOT FOUND OR EXISTS(SELECT 1 FROM anna_barber.journeys j WHERE j.organization_id=p_org AND j.unit_id=p_unit AND j.professional_id=q.assigned_professional_id AND (j.state='paused' OR (j.day=q.day AND j.state='ended'))) THEN RAISE EXCEPTION 'Professional unavailable' USING ERRCODE='40001'; END IF;
    SELECT * INTO ex FROM anna_barber.date_exceptions WHERE organization_id=p_org AND unit_id=p_unit AND professional_id=q.assigned_professional_id AND day=q.day FOR SHARE;
    IF FOUND AND ex.mode='closed' THEN RAISE EXCEPTION 'Closed' USING ERRCODE='40001';
    ELSIF FOUND AND ex.mode='working' THEN open_min:=ex.start_minute;close_min:=ex.end_minute;bs:=ex.break_start_minute;be:=ex.break_end_minute;
    ELSE SELECT * INTO w FROM anna_barber.working_hours WHERE organization_id=p_org AND unit_id=p_unit AND professional_id=q.assigned_professional_id AND weekday=extract(dow FROM q.day)::smallint AND active FOR SHARE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Closed' USING ERRCODE='40001'; END IF;open_min:=w.start_minute;close_min:=w.end_minute;bs:=w.break_start_minute;be:=w.break_end_minute;
    END IF;
    IF now_min<open_min OR new_end>close_min OR (bs IS NOT NULL AND q.occupied_until<be AND new_end>bs) OR EXISTS(SELECT 1 FROM anna_barber.bookings z WHERE z.organization_id=p_org AND z.unit_id=p_unit AND z.professional_id=q.assigned_professional_id AND z.day=q.day AND (z.status='confirmed' OR z.status='pending' AND z.expires_at>clock_timestamp()) AND (q.booking_id IS NULL OR z.id<>q.booking_id) AND z.start_minute<new_end AND z.blocked_end>LEAST(now_min,q.occupied_until)) THEN RAISE EXCEPTION 'Conflict with schedule' USING ERRCODE='40001'; END IF;
    UPDATE anna_barber.queue_entries SET occupied_until=new_end WHERE organization_id=p_org AND unit_id=p_unit AND id=p_entry RETURNING * INTO q;
   END IF;
  END IF;
  INSERT INTO anna_barber.attendance_revisions(organization_id,unit_id,entry_id,revision,state,items,total_cents,duration,event,reason,actor_id)
  VALUES(p_org,p_unit,p_entry,rev+1,next_state,actual,total,mins,p_action,COALESCE(p_reason,''),p_actor) RETURNING * INTO t;
 END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('revision',r.revision,'event',r.event,'reason',r.reason,'total',r.total_cents,'date',r.created_at) ORDER BY r.revision DESC),'[]') INTO history FROM anna_barber.attendance_revisions r WHERE r.organization_id=p_org AND r.unit_id=p_unit AND r.entry_id=p_entry;
 RETURN jsonb_build_object('id',q.id,'name',q.customer_name,'code',q.code,'day',q.day,'queueState',q.state,'plannedItems',q.items,'plannedTotal',q.total_cents,'plannedDuration',q.duration,'occupiedUntil',q.occupied_until,'revision',COALESCE(t.revision,0),'state',COALESCE(t.state,'unopened'),'items',COALESCE(t.items,'[]'),'total',COALESCE(t.total_cents,0),'duration',COALESCE(t.duration,0),'options',options,'history',history);
END $$;
REVOKE ALL ON FUNCTION anna_barber.attendance_tab(uuid,uuid,uuid,uuid,uuid,text,integer,uuid,text,text,integer,integer) FROM PUBLIC;
