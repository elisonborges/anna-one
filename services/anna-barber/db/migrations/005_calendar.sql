-- Date-specific schedules; never overwrite the recurring week.
CREATE TABLE anna_barber.date_exceptions (
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, professional_id uuid NOT NULL, day date NOT NULL,
 mode text NOT NULL CHECK(mode IN ('working','closed','inherit')),
 start_minute smallint, end_minute smallint, break_start_minute smallint, break_end_minute smallint,
 reason text NOT NULL DEFAULT '' CHECK(length(reason)<=120), revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 PRIMARY KEY(organization_id,unit_id,professional_id,day),
 FOREIGN KEY(organization_id,unit_id,professional_id) REFERENCES anna_barber.professionals(organization_id,unit_id,id),
 CHECK((mode='working' AND start_minute IS NOT NULL AND end_minute IS NOT NULL AND start_minute>=0 AND end_minute<=1440 AND end_minute>start_minute AND ((break_start_minute IS NULL AND break_end_minute IS NULL) OR (break_start_minute IS NOT NULL AND break_end_minute IS NOT NULL AND start_minute<break_start_minute AND break_start_minute<break_end_minute AND break_end_minute<end_minute))) OR (mode<>'working' AND start_minute IS NULL AND end_minute IS NULL AND break_start_minute IS NULL AND break_end_minute IS NULL))
);
CREATE TABLE anna_barber.calendar_holidays(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,day date NOT NULL,label text NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 100),
 kind text NOT NULL CHECK(kind IN ('state','municipal','special')),active boolean NOT NULL DEFAULT true,revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 PRIMARY KEY(organization_id,unit_id,day),FOREIGN KEY(organization_id,unit_id) REFERENCES anna_barber.units(organization_id,id)
);
CREATE TABLE anna_barber.calendar_history(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,professional_id uuid NOT NULL,day date NOT NULL,revision integer NOT NULL,
 actor_id uuid NOT NULL,changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),snapshot jsonb NOT NULL,
 PRIMARY KEY(organization_id,unit_id,professional_id,day,revision),
 FOREIGN KEY(organization_id,unit_id,professional_id,day) REFERENCES anna_barber.date_exceptions(organization_id,unit_id,professional_id,day)
);
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['date_exceptions','calendar_holidays','calendar_history'] LOOP
  EXECUTE format('ALTER TABLE anna_barber.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE anna_barber.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('CREATE POLICY tenant_scope ON anna_barber.%I USING (organization_id::text=current_setting(''anna_barber.organization_id'',true)) WITH CHECK (organization_id::text=current_setting(''anna_barber.organization_id'',true))',tbl);
  EXECUTE format('REVOKE ALL ON anna_barber.%I FROM PUBLIC',tbl);
 END LOOP;
END $$;
CREATE FUNCTION anna_barber.apply_calendar_days(p_org uuid,p_unit uuid,p_prof uuid,p_actor uuid,p_mode text,p_start smallint,p_end smallint,p_break_start smallint,p_break_end smallint,p_reason text,p_days jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE d record; total integer:=0; saved integer;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR p_days IS NULL OR jsonb_typeof(p_days)<>'array' OR jsonb_array_length(p_days) NOT BETWEEN 1 AND 31 THEN RAISE EXCEPTION 'Invalid scope or range' USING ERRCODE='42501'; END IF;
 IF (SELECT count(DISTINCT x.day) FROM jsonb_to_recordset(p_days) AS x(day date,revision integer))<>jsonb_array_length(p_days) THEN RAISE EXCEPTION 'Duplicate dates' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM anna_barber.professionals WHERE organization_id=p_org AND unit_id=p_unit AND id=p_prof AND active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid professional' USING ERRCODE='23514'; END IF;
 FOR d IN SELECT * FROM jsonb_to_recordset(p_days) AS x(day date,revision integer) ORDER BY day LOOP
  IF d.revision IS NULL OR d.revision<0 THEN RAISE EXCEPTION 'Invalid revision' USING ERRCODE='23514'; END IF;
  saved:=NULL;
  IF d.revision=0 THEN
   INSERT INTO anna_barber.date_exceptions(organization_id,unit_id,professional_id,day,mode,start_minute,end_minute,break_start_minute,break_end_minute,reason)
   VALUES(p_org,p_unit,p_prof,d.day,p_mode,p_start,p_end,p_break_start,p_break_end,p_reason) ON CONFLICT DO NOTHING RETURNING revision INTO saved;
  ELSE
   UPDATE anna_barber.date_exceptions SET mode=p_mode,start_minute=p_start,end_minute=p_end,break_start_minute=p_break_start,break_end_minute=p_break_end,reason=p_reason,revision=revision+1
   WHERE organization_id=p_org AND unit_id=p_unit AND professional_id=p_prof AND day=d.day AND revision=d.revision RETURNING revision INTO saved;
  END IF;
  IF saved IS NULL THEN RAISE EXCEPTION 'Stale calendar' USING ERRCODE='40001'; END IF;
  INSERT INTO anna_barber.calendar_history(organization_id,unit_id,professional_id,day,revision,actor_id,snapshot)
  VALUES(p_org,p_unit,p_prof,d.day,saved,p_actor,jsonb_build_object('mode',p_mode,'start',p_start,'end',p_end,'breakStart',p_break_start,'breakEnd',p_break_end,'reason',p_reason));
  total:=total+1;
 END LOOP;
 RETURN total;
END $$;
REVOKE ALL ON FUNCTION anna_barber.apply_calendar_days(uuid,uuid,uuid,uuid,text,smallint,smallint,smallint,smallint,text,jsonb) FROM PUBLIC;
