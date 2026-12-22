-- Isolated Neon branch: constraints and recovery markers, all fixtures rolled back.
DO $test$
DECLARE c bigint; u bigint; s bigint; j uuid:=gen_random_uuid(); n uuid:=gen_random_uuid(); excluded uuid:=gen_random_uuid(); rejected boolean;
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE idempotência','outro') RETURNING id INTO c;
  INSERT INTO flow_client_units(client_id,name) VALUES(c,'Unidade fictícia') RETURNING id INTO u;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(c,u,'Serviço fictício') RETURNING id INTO s;
  INSERT INTO flow_issue_requests(unit_id,request_id,actor_ref,status) VALUES(u,excluded,'user:1','abandoned');
  rejected:=false;BEGIN INSERT INTO flow_issue_requests(unit_id,request_id,actor_ref,request_hash,status,journey_id,receipt) VALUES(u,excluded,'user:1',repeat('a',64),'issued',j,'{"code":"A-1-001"}');EXCEPTION WHEN unique_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'abandoned request could issue'; END IF;
  INSERT INTO flow_issue_requests(unit_id,request_id,actor_ref,request_hash,status,journey_id,receipt) VALUES(u,n,'user:1',repeat('a',64),'issued',j,'{"code":"A-1-001"}');
  rejected:=false;BEGIN INSERT INTO flow_issue_requests(unit_id,request_id,actor_ref,request_hash,status,journey_id,receipt) VALUES(u,n,'user:1',repeat('a',64),'issued',gen_random_uuid(),'{"code":"A-1-002"}');EXCEPTION WHEN unique_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'duplicate nonce accepted'; END IF;
  rejected:=false;BEGIN INSERT INTO flow_issue_requests(unit_id,request_id,actor_ref,request_hash,status,journey_id,receipt) VALUES(u,gen_random_uuid(),'user:1',repeat('a',64),'issued',j,'{"code":"A-1-003"}');EXCEPTION WHEN unique_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'duplicate journey accepted'; END IF;
  rejected:=false;BEGIN INSERT INTO flow_issue_requests(unit_id,request_id,actor_ref,status) VALUES(u,gen_random_uuid(),'user:1','issued');EXCEPTION WHEN check_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'incomplete receipt accepted'; END IF;
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id) VALUES(j,c,u,'issue',s);
  IF (SELECT count(*) FROM flow_journey_events WHERE journey_id=j)<>1 THEN RAISE EXCEPTION 'event count invalid'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
