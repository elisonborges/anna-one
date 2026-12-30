-- Operational attendance, independent of appointment and payroll.
CREATE TABLE anna_barber.professional_portal_links(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,professional_id uuid NOT NULL,subject_id uuid NOT NULL,
 email text NOT NULL CHECK(length(email)<=254),active boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),updated_by uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,unit_id,professional_id),FOREIGN KEY(organization_id,unit_id,professional_id) REFERENCES anna_barber.professionals(organization_id,unit_id,id)
);
CREATE UNIQUE INDEX barber_active_professional_subject ON anna_barber.professional_portal_links(organization_id,subject_id) WHERE active;
CREATE TABLE anna_barber.journeys(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,professional_id uuid NOT NULL,day date NOT NULL,
 state text NOT NULL CHECK(state IN ('working','paused','ended')),revision integer NOT NULL CHECK(revision>0),
 started_at timestamptz NOT NULL,updated_at timestamptz NOT NULL,ended_at timestamptz,
 PRIMARY KEY(organization_id,unit_id,professional_id,day),FOREIGN KEY(organization_id,unit_id,professional_id) REFERENCES anna_barber.professionals(organization_id,unit_id,id),
 CHECK((state='ended')=(ended_at IS NOT NULL))
);
CREATE UNIQUE INDEX barber_one_open_journey ON anna_barber.journeys(organization_id,unit_id,professional_id) WHERE state<>'ended';
CREATE TABLE anna_barber.journey_events(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,professional_id uuid NOT NULL,day date NOT NULL,revision integer NOT NULL,
 request_id uuid NOT NULL,action text NOT NULL CHECK(action IN ('start','pause','resume','end','note')),event_at timestamptz NOT NULL,
 actor_id uuid NOT NULL,source text NOT NULL CHECK(source IN ('admin','professional')),reason text NOT NULL DEFAULT '' CHECK(length(reason)<=250),
 PRIMARY KEY(organization_id,unit_id,professional_id,day,revision),
 UNIQUE(organization_id,unit_id,professional_id,request_id),
 FOREIGN KEY(organization_id,unit_id,professional_id,day) REFERENCES anna_barber.journeys(organization_id,unit_id,professional_id,day)
);
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['professional_portal_links','journeys','journey_events'] LOOP
  EXECUTE format('ALTER TABLE anna_barber.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE anna_barber.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('CREATE POLICY tenant_scope ON anna_barber.%I USING (organization_id::text=current_setting(''anna_barber.organization_id'',true)) WITH CHECK (organization_id::text=current_setting(''anna_barber.organization_id'',true))',tbl);
  EXECUTE format('REVOKE ALL ON anna_barber.%I FROM PUBLIC',tbl);
 END LOOP;
END $$;
CREATE FUNCTION anna_barber.record_journey(p_org uuid,p_unit uuid,p_pro uuid,p_actor uuid,p_source text,p_action text,p_reason text,p_request uuid,p_revision integer)
RETURNS TABLE(day text,state text,revision integer,replayed boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE j anna_barber.journeys%ROWTYPE; prior anna_barber.journey_events%ROWTYPE; ts timestamptz; local_day date; zone text; enabled boolean; next_state text;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR p_source NOT IN ('admin','professional') OR p_action NOT IN ('start','pause','resume','end','note') OR p_revision IS NULL OR p_revision<0 OR (p_source='professional' AND (p_action='note' OR p_reason<>'')) OR (p_source='admin' AND length(trim(p_reason))<3) THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE='42501'; END IF;
 SELECT p.active AND u.active,u.timezone INTO enabled,zone FROM anna_barber.professionals p JOIN anna_barber.units u ON u.organization_id=p.organization_id AND u.id=p.unit_id WHERE p.organization_id=p_org AND p.unit_id=p_unit AND p.id=p_pro FOR UPDATE OF p;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown professional' USING ERRCODE='23514'; END IF;
 IF p_source='professional' THEN
  PERFORM 1 FROM anna_barber.professional_portal_links l WHERE l.organization_id=p_org AND l.unit_id=p_unit AND l.professional_id=p_pro AND l.subject_id=p_actor AND l.active FOR SHARE;
  IF NOT FOUND OR NOT enabled THEN RAISE EXCEPTION 'Link unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT e.* INTO prior FROM anna_barber.journey_events e WHERE e.organization_id=p_org AND e.unit_id=p_unit AND e.professional_id=p_pro AND e.request_id=p_request;
 IF FOUND THEN
  IF prior.action<>p_action OR prior.actor_id<>p_actor OR prior.source<>p_source OR prior.reason<>p_reason THEN RAISE EXCEPTION 'Request reused' USING ERRCODE='40001'; END IF;
  RETURN QUERY SELECT q.day::text,q.state,q.revision,true FROM anna_barber.journeys q WHERE q.organization_id=p_org AND q.unit_id=p_unit AND q.professional_id=p_pro AND q.day=prior.day;RETURN;
 END IF;
 ts:=clock_timestamp();local_day:=(ts AT TIME ZONE zone)::date;
 SELECT q.* INTO j FROM anna_barber.journeys q WHERE q.organization_id=p_org AND q.unit_id=p_unit AND q.professional_id=p_pro AND (q.state<>'ended' OR q.day=local_day) ORDER BY (q.state<>'ended') DESC,q.day DESC LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN
  IF p_action<>'start' OR p_revision<>0 OR NOT enabled THEN RAISE EXCEPTION 'Start required' USING ERRCODE='40001'; END IF;
  INSERT INTO anna_barber.journeys VALUES(p_org,p_unit,p_pro,local_day,'working',1,ts,ts,NULL) RETURNING * INTO j;
 ELSE
  IF j.revision<>p_revision THEN RAISE EXCEPTION 'Stale journey' USING ERRCODE='40001'; END IF;
  IF p_action='pause' AND j.state='working' THEN next_state:='paused';
  ELSIF p_action='resume' AND j.state='paused' THEN next_state:='working';
  ELSIF p_action='end' AND j.state IN ('working','paused') THEN next_state:='ended';
  ELSIF p_action='note' AND p_source='admin' THEN next_state:=j.state;
  ELSE RAISE EXCEPTION 'Transition not allowed' USING ERRCODE='40001'; END IF;
  UPDATE anna_barber.journeys q SET state=next_state,revision=q.revision+1,updated_at=ts,ended_at=CASE WHEN p_action='end' THEN ts ELSE q.ended_at END
  WHERE q.organization_id=p_org AND q.unit_id=p_unit AND q.professional_id=p_pro AND q.day=j.day RETURNING * INTO j;
 END IF;
 INSERT INTO anna_barber.journey_events VALUES(p_org,p_unit,p_pro,j.day,j.revision,p_request,p_action,ts,p_actor,p_source,p_reason);
 RETURN QUERY SELECT j.day::text,j.state,j.revision,false;
END $$;
REVOKE ALL ON FUNCTION anna_barber.record_journey(uuid,uuid,uuid,uuid,text,text,text,uuid,integer) FROM PUBLIC;
