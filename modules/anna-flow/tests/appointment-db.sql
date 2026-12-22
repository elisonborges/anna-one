-- Branch isolada; fixtures integralmente revertidas.
DO $test$
DECLARE c bigint; c2 bigint; u bigint; u2 bigint; s bigint; s2 bigint; first_slot bigint; next_slot bigint; foreign_slot bigint; b1 uuid; b2 uuid; b3 uuid; j uuid:=gen_random_uuid(); rejected boolean; occupied int;
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE agenda A','outro') RETURNING id INTO c;
  INSERT INTO flow_clients(name,segment) VALUES('TESTE agenda B','outro') RETURNING id INTO c2;
  INSERT INTO flow_client_units(client_id,name) VALUES(c,'Unidade A') RETURNING id INTO u;
  INSERT INTO flow_client_units(client_id,name) VALUES(c2,'Unidade B') RETURNING id INTO u2;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(c,u,'Serviço A') RETURNING id INTO s;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(c2,u2,'Serviço B') RETURNING id INTO s2;
  INSERT INTO flow_appointment_policies(service_id,unit_id) VALUES(s,u),(s2,u2);
  IF EXISTS(SELECT 1 FROM flow_appointment_policies WHERE service_id IN(s,s2) AND (enabled OR public_booking OR public_checkin)) THEN RAISE EXCEPTION 'enabled by default'; END IF;
  INSERT INTO flow_appointment_slots(unit_id,service_id,starts_at,ends_at,capacity,early_minutes,late_minutes) VALUES(u,s,now()+interval '1 hour',now()+interval '75 minutes',1,15,10) RETURNING id INTO first_slot;
  INSERT INTO flow_appointment_slots(unit_id,service_id,starts_at,ends_at,capacity,early_minutes,late_minutes) VALUES(u,s,now()+interval '75 minutes',now()+interval '90 minutes',1,15,10) RETURNING id INTO next_slot;
  INSERT INTO flow_appointment_slots(unit_id,service_id,starts_at,ends_at,capacity,early_minutes,late_minutes) VALUES(u2,s2,now()+interval '1 hour',now()+interval '75 minutes',1,15,10) RETURNING id INTO foreign_slot;
  INSERT INTO flow_appointments(unit_id,service_id,slot_id,booking_hash) VALUES(u,s,first_slot,repeat('a',64)) RETURNING id INTO b1;
  rejected:=false;BEGIN INSERT INTO flow_appointments(unit_id,service_id,slot_id,booking_hash) VALUES(u,s,first_slot,repeat('b',64));EXCEPTION WHEN SQLSTATE 'P0001' THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'oversold capacity'; END IF;
  rejected:=false;BEGIN INSERT INTO flow_appointments(unit_id,service_id,slot_id,booking_hash) VALUES(u,s,foreign_slot,repeat('b',64));EXCEPTION WHEN foreign_key_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'cross-unit slot accepted'; END IF;
  UPDATE flow_appointments SET slot_id=next_slot WHERE id=b1;
  INSERT INTO flow_appointments(unit_id,service_id,slot_id,booking_hash) VALUES(u,s,first_slot,repeat('b',64)) RETURNING id INTO b2;
  UPDATE flow_appointments SET status='cancelled' WHERE id=b2;
  INSERT INTO flow_appointments(unit_id,service_id,slot_id,booking_hash) VALUES(u,s,first_slot,repeat('c',64)) RETURNING id INTO b3;
  rejected:=false;BEGIN UPDATE flow_appointments SET status='checked_in' WHERE id=b3;EXCEPTION WHEN check_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'checkin without journey accepted'; END IF;
  UPDATE flow_appointments SET status='checked_in',journey_id=j,ticket_code='A-TEST-1' WHERE id=b3;
  SELECT count(*) INTO occupied FROM flow_appointments WHERE slot_id=first_slot AND status IN ('reserved','checked_in');
  IF occupied<>1 THEN RAISE EXCEPTION 'checked-in place not counted'; END IF;
  INSERT INTO flow_appointment_events(appointment_id,kind,previous_slot_id,slot_id) VALUES(b1,'reschedule',first_slot,next_slot);
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
