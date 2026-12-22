-- Run on isolated validation branch only; all synthetic records revert.
DO $test$
DECLARE a bigint; b bigint; ua bigint; ub bigint; sa bigint; sb bigint; j1 uuid:=gen_random_uuid(); j2 uuid:=gen_random_uuid(); rejected boolean; total int; device_total int; lookup_unit bigint;
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE entrada A','outro') RETURNING id INTO a;
  INSERT INTO flow_clients(name,segment) VALUES('TESTE entrada B','outro') RETURNING id INTO b;
  INSERT INTO flow_client_units(client_id,name) VALUES(a,'Unidade A') RETURNING id INTO ua;
  INSERT INTO flow_client_units(client_id,name) VALUES(b,'Unidade B') RETURNING id INTO ub;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(a,ua,'Serviço A') RETURNING id INTO sa;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(b,ub,'Serviço B') RETURNING id INTO sb;
  INSERT INTO flow_web_entry_policies(unit_id) VALUES(ua);
  IF EXISTS(SELECT 1 FROM flow_web_entry_policies WHERE unit_id=ua AND enabled) THEN RAISE EXCEPTION 'public issue enabled by default'; END IF;
  rejected:=false;BEGIN UPDATE flow_web_entry_policies SET enabled=true WHERE unit_id=ua;EXCEPTION WHEN check_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'enabled without service'; END IF;
  UPDATE flow_web_entry_policies SET enabled=true,service_ids=ARRAY[sa],opens_at='08:00',closes_at='17:00',daily_limit=100 WHERE unit_id=ua;
  rejected:=false;BEGIN UPDATE flow_web_entry_policies SET closes_at='07:00' WHERE unit_id=ua;EXCEPTION WHEN check_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'invalid time window accepted'; END IF;
  INSERT INTO flow_web_entry_codes(unit_id,token_hash,mode,expires_at) VALUES(ua,repeat('a',64),'onsite',now()+interval '5 minutes');
  SELECT unit_id INTO lookup_unit FROM flow_web_entry_codes WHERE token_hash=repeat('a',64) AND revoked_at IS NULL AND expires_at>now();
  IF lookup_unit IS DISTINCT FROM ua THEN RAISE EXCEPTION 'wrong QR scope'; END IF;
  INSERT INTO flow_digital_ticket_policies(unit_id,enabled) VALUES(ua,true),(ub,true);
  INSERT INTO flow_digital_tickets(journey_id,client_id,origin_unit_id,code,priority,token_hash,expires_at) VALUES(j1,a,ua,'A-TEST-1','normal',repeat('b',64),now()+interval '2 hours'),(j2,b,ub,'A-TEST-2','normal',repeat('c',64),now()+interval '2 hours');
  INSERT INTO flow_client_runtime(unit_id,state) VALUES(ua,jsonb_build_object('queue',jsonb_build_array(jsonb_build_object('journeyId',j1,'code','A-TEST-1','serviceId',sa,'priority','normal')),'currents','{}'::jsonb)),(ub,'{"queue":[],"currents":{}}');
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id) VALUES(j1,a,ua,'issue',sa);
  INSERT INTO flow_web_entry_requests(unit_id,request_hash,device_hash,entry_day,journey_id,service_id,priority) VALUES(ua,repeat('d',64),repeat('e',64),current_date,j1,sa,'normal');
  rejected:=false;BEGIN
   INSERT INTO flow_web_entry_requests(unit_id,request_hash,device_hash,entry_day,journey_id,service_id,priority) VALUES(ub,repeat('d',64),repeat('e',64),current_date,j2,sb,'normal');
  EXCEPTION WHEN unique_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'duplicate request hash accepted across units'; END IF;
  rejected:=false;BEGIN
   INSERT INTO flow_web_entry_requests(unit_id,request_hash,device_hash,entry_day,journey_id,service_id,priority) VALUES(ua,repeat('f',64),repeat('e',64),current_date,j2,sa,'normal');
  EXCEPTION WHEN foreign_key_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'journey from another unit accepted'; END IF;
  rejected:=false;BEGIN
   INSERT INTO flow_web_entry_requests(unit_id,request_hash,device_hash,entry_day,journey_id,service_id,priority) VALUES(ub,repeat('f',64),repeat('e',64),current_date,j2,sa,'normal');
  EXCEPTION WHEN foreign_key_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'foreign service accepted'; END IF;
  SELECT count(*)::int,count(*) FILTER(WHERE device_hash=repeat('e',64))::int INTO total,device_total FROM flow_web_entry_requests WHERE unit_id=ua AND entry_day=current_date;
  IF total<>1 OR device_total<>1 THEN RAISE EXCEPTION 'bad counters'; END IF;
  UPDATE flow_web_entry_codes SET revoked_at=now() WHERE unit_id=ua;
  IF EXISTS(SELECT 1 FROM flow_web_entry_codes WHERE token_hash=repeat('a',64) AND revoked_at IS NULL AND expires_at>now()) THEN RAISE EXCEPTION 'revoked QR still active'; END IF;
  IF NOT EXISTS(SELECT 1 FROM flow_web_entry_requests w JOIN flow_digital_tickets t ON t.journey_id=w.journey_id WHERE w.request_hash=repeat('d',64) AND w.device_hash=repeat('e',64) AND t.code='A-TEST-1') THEN RAISE EXCEPTION 'recovery lost on QR revocation'; END IF;
  IF (SELECT jsonb_array_length(state->'queue') FROM flow_client_runtime WHERE unit_id=ua)<>1 THEN RAISE EXCEPTION 'queue changed'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
