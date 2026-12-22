-- Isolated Neon branch only; rollback all synthetic data.
DO $test$
DECLARE a bigint; b bigint; ua bigint; ub bigint; sa bigint; j1 uuid:=gen_random_uuid(); j2 uuid:=gen_random_uuid(); blocked boolean; total int;
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE experiência A','outro') RETURNING id INTO a;
  INSERT INTO flow_clients(name,segment) VALUES('TESTE experiência B','outro') RETURNING id INTO b;
  INSERT INTO flow_client_units(client_id,name) VALUES(a,'Unidade A') RETURNING id INTO ua;
  INSERT INTO flow_client_units(client_id,name) VALUES(b,'Unidade B') RETURNING id INTO ub;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(a,ua,'Serviço A') RETURNING id INTO sa;
  INSERT INTO flow_experience_policies(unit_id) VALUES(ua);
  IF EXISTS(SELECT 1 FROM flow_experience_policies WHERE unit_id=ua AND (alerts OR estimates OR survey OR companion OR cancel_waiting OR more_time)) THEN RAISE EXCEPTION 'opt-in violated'; END IF;
  UPDATE flow_experience_policies SET companion=true,survey=true,cancel_waiting=true WHERE unit_id=ua;
  INSERT INTO flow_digital_tickets(journey_id,client_id,origin_unit_id,code,priority,token_hash,expires_at) VALUES(j1,a,ua,'A-TEST-1','normal',repeat('a',64),now()+interval '2 hours'),(j2,b,ub,'A-TEST-2','normal',repeat('b',64),now()+interval '2 hours');
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id) VALUES(j1,a,ua,'issue',sa),(j1,a,ua,'cancel',sa);
  INSERT INTO flow_experience_actions(journey_id,unit_id,kind) VALUES(j1,ua,'cancel');
  blocked:=false;BEGIN INSERT INTO flow_experience_actions(journey_id,unit_id,kind) VALUES(j2,ua,'more_time');EXCEPTION WHEN foreign_key_violation THEN blocked:=true;END;
  IF NOT blocked THEN RAISE EXCEPTION 'foreign journey accepted'; END IF;
  blocked:=false;BEGIN INSERT INTO flow_experience_actions(journey_id,unit_id,kind,rating) VALUES(j1,ua,'survey',6);EXCEPTION WHEN check_violation THEN blocked:=true;END;
  IF NOT blocked THEN RAISE EXCEPTION 'invalid rating accepted'; END IF;
  blocked:=false;BEGIN INSERT INTO flow_experience_actions(journey_id,unit_id,kind) VALUES(j1,ua,'survey');EXCEPTION WHEN check_violation THEN blocked:=true;END;
  IF NOT blocked THEN RAISE EXCEPTION 'missing rating accepted'; END IF;
  INSERT INTO flow_experience_actions(journey_id,unit_id,kind,rating) VALUES(j1,ua,'survey',5);
  INSERT INTO flow_experience_actions(journey_id,unit_id,kind,rating) VALUES(j1,ua,'survey',1) ON CONFLICT DO NOTHING;
  IF (SELECT rating FROM flow_experience_actions WHERE journey_id=j1 AND kind='survey')<>5 THEN RAISE EXCEPTION 'duplicate survey changed score'; END IF;
  INSERT INTO flow_experience_companions(journey_id,owner_hash,token_hash,expires_at) VALUES(j1,repeat('a',64),repeat('c',64),now()+interval '1 hour');
  SELECT count(*) INTO total FROM flow_experience_companions c JOIN flow_digital_tickets t ON t.journey_id=c.journey_id AND t.token_hash=c.owner_hash JOIN flow_experience_policies p ON p.unit_id=t.origin_unit_id AND p.companion WHERE c.token_hash=repeat('c',64) AND c.revoked_at IS NULL AND c.expires_at>now() AND t.revoked_at IS NULL AND t.expires_at>now();
  IF total<>1 THEN RAISE EXCEPTION 'companion not found'; END IF;
  UPDATE flow_digital_tickets SET token_hash=repeat('d',64) WHERE journey_id=j1;
  IF EXISTS(SELECT 1 FROM flow_experience_companions c JOIN flow_digital_tickets t ON t.journey_id=c.journey_id AND t.token_hash=c.owner_hash WHERE c.token_hash=repeat('c',64)) THEN RAISE EXCEPTION 'old companion survived owner rotation'; END IF;
  IF (SELECT count(*) FROM flow_journey_events WHERE journey_id=j1)<>2 THEN RAISE EXCEPTION 'journey history changed'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
