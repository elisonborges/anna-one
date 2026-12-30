-- BAR-01 team improvements: additive, no change to existing agendas or data.
ALTER TABLE anna_barber.professionals
 ADD COLUMN photo_data text NOT NULL DEFAULT '' CHECK(photo_data='' OR (length(photo_data)<=32768 AND photo_data ~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$')),
 ADD COLUMN photo_authorized boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT professional_photo_authorized CHECK(photo_data='' OR photo_authorized);

CREATE FUNCTION anna_barber.apply_hours_batch(p_org uuid,p_unit uuid,p_weekday smallint,p_start smallint,p_end smallint,p_break_start smallint,p_break_end smallint,p_active boolean,p_members jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE member record; changed integer; total integer:=0;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR p_members IS NULL OR jsonb_typeof(p_members)<>'array' OR jsonb_array_length(p_members) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid scope or batch' USING ERRCODE='42501'; END IF;
 IF (SELECT count(DISTINCT x.professional_id) FROM jsonb_to_recordset(p_members) AS x(professional_id uuid,revision integer))<>jsonb_array_length(p_members) THEN RAISE EXCEPTION 'Invalid professionals' USING ERRCODE='23514'; END IF;
 FOR member IN SELECT * FROM jsonb_to_recordset(p_members) AS x(professional_id uuid,revision integer) ORDER BY professional_id LOOP
  PERFORM 1 FROM anna_barber.professionals WHERE organization_id=p_org AND unit_id=p_unit AND id=member.professional_id AND active FOR UPDATE;
  IF NOT FOUND OR member.revision IS NULL OR member.revision<0 THEN RAISE EXCEPTION 'Invalid professional' USING ERRCODE='23514'; END IF;
  IF member.revision=0 THEN
   INSERT INTO anna_barber.working_hours(organization_id,unit_id,professional_id,weekday,start_minute,end_minute,break_start_minute,break_end_minute,active)
   VALUES(p_org,p_unit,member.professional_id,p_weekday,p_start,p_end,p_break_start,p_break_end,p_active)
   ON CONFLICT DO NOTHING;
  ELSE
   UPDATE anna_barber.working_hours SET start_minute=p_start,end_minute=p_end,break_start_minute=p_break_start,break_end_minute=p_break_end,active=p_active,revision=revision+1
   WHERE organization_id=p_org AND unit_id=p_unit AND professional_id=member.professional_id AND weekday=p_weekday AND revision=member.revision;
  END IF;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 THEN RAISE EXCEPTION 'Stale schedule' USING ERRCODE='40001'; END IF;
  total:=total+1;
 END LOOP;
 RETURN total;
END $$;
REVOKE ALL ON FUNCTION anna_barber.apply_hours_batch(uuid,uuid,smallint,smallint,smallint,smallint,smallint,boolean,jsonb) FROM PUBLIC;
