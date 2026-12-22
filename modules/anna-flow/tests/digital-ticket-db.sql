-- Validate only on isolated Neon branch. Synthetic fixtures roll back.
DO $test$
DECLARE a bigint; b bigint; ua bigint; ub bigint; sa bigint; sb bigint; desk bigint; jid uuid:=gen_random_uuid(); digest char(64):=repeat('a',64); other uuid:=gen_random_uuid(); rejected boolean; count_events integer; found_code text; newest text; latest_location text;
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE digital A','outro') RETURNING id INTO a;
  INSERT INTO flow_clients(name,segment) VALUES('TESTE digital B','outro') RETURNING id INTO b;
  INSERT INTO flow_client_units(client_id,name) VALUES(a,'Unidade A') RETURNING id INTO ua;
  INSERT INTO flow_client_units(client_id,name) VALUES(b,'Unidade B') RETURNING id INTO ub;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(a,ua,'Serviço A') RETURNING id INTO sa;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(b,ub,'Serviço B') RETURNING id INTO sb;
  INSERT INTO flow_client_destinations(client_id,unit_id,name) VALUES(b,ub,'Guichê 1') RETURNING id INTO desk;
  INSERT INTO flow_digital_ticket_policies(unit_id) VALUES(ua);
  IF EXISTS(SELECT 1 FROM flow_digital_ticket_policies WHERE unit_id=ua AND enabled) THEN RAISE EXCEPTION 'enabled by default'; END IF;
  UPDATE flow_digital_ticket_policies SET enabled=true,print_qr=true,validity_minutes=120 WHERE unit_id=ua;
  INSERT INTO flow_digital_tickets(journey_id,client_id,origin_unit_id,code,priority,token_hash,expires_at) VALUES(jid,a,ua,'A-TEST-001','normal',digest,now()+interval '2 hours');
  rejected:=false;BEGIN
    INSERT INTO flow_digital_tickets(journey_id,client_id,origin_unit_id,code,priority,token_hash,expires_at) VALUES(other,b,ub,'A-TEST-002','normal',digest,now()+interval '2 hours');
  EXCEPTION WHEN unique_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'duplicate hash accepted'; END IF;
  rejected:=false;BEGIN
    INSERT INTO flow_digital_tickets(journey_id,client_id,origin_unit_id,code,priority,token_hash,expires_at) VALUES(other,b,ua,'A-TEST-002','normal',repeat('b',64),now()+interval '2 hours');
  EXCEPTION WHEN foreign_key_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'wrong origin tenant accepted'; END IF;
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id) VALUES(jid,a,ua,'issue',sa),(other,b,ub,'issue',sb);
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id,target_service_id,source_unit_id,target_unit_id,reason) VALUES(jid,a,ua,'transfer',sa,sb,ua,ub,'privado fictício'),(jid,b,ub,'transfer',sb,sb,ua,ub,null);
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id,destination_id) VALUES(jid,b,ub,'call',sb,desk),(jid,b,ub,'finish',sb,desk);
  SELECT code INTO found_code FROM flow_digital_tickets WHERE token_hash=digest AND revoked_at IS NULL AND expires_at>now();
  IF found_code IS DISTINCT FROM 'A-TEST-001' THEN RAISE EXCEPTION 'token did not identify original code'; END IF;
  SELECT count(*), (array_agg(e.kind ORDER BY e.id DESC))[1] INTO count_events,newest FROM flow_journey_events e WHERE e.journey_id=jid AND(e.kind<>'transfer' OR e.target_unit_id IS NULL OR e.target_unit_id=e.unit_id);
  IF count_events<>4 OR newest<>'finish' THEN RAISE EXCEPTION 'journey events not preserved or duplicated'; END IF;
  SELECT c.name||'/'||u.name||'/'||s.name||'/'||d.name INTO latest_location FROM flow_journey_events e
   JOIN flow_client_units u ON u.id=CASE WHEN e.kind='transfer' THEN COALESCE(e.target_unit_id,e.unit_id) ELSE e.unit_id END
   JOIN flow_clients c ON c.id=u.client_id
   LEFT JOIN flow_client_services s ON s.id=CASE WHEN e.kind='transfer' THEN COALESCE(e.target_service_id,e.service_id) ELSE e.service_id END AND s.unit_id=u.id
   LEFT JOIN flow_client_destinations d ON d.id=e.destination_id AND d.unit_id=u.id
   WHERE e.journey_id=jid AND (e.kind<>'transfer' OR e.target_unit_id IS NULL OR e.target_unit_id=e.unit_id) ORDER BY e.id DESC LIMIT 1;
  IF latest_location IS DISTINCT FROM 'TESTE digital B/Unidade B/Serviço B/Guichê 1' THEN RAISE EXCEPTION 'wrong public destination after transfer'; END IF;
  UPDATE flow_digital_tickets SET token_hash=repeat('c',64) WHERE journey_id=jid;
  IF EXISTS(SELECT 1 FROM flow_digital_tickets WHERE token_hash=digest AND revoked_at IS NULL AND expires_at>now()) THEN RAISE EXCEPTION 'old token still active'; END IF;
  UPDATE flow_digital_tickets SET revoked_at=now() WHERE journey_id=jid;
  IF EXISTS(SELECT 1 FROM flow_digital_tickets WHERE token_hash=repeat('c',64) AND revoked_at IS NULL AND expires_at>now()) THEN RAISE EXCEPTION 'revoked token still active'; END IF;
  INSERT INTO flow_digital_tickets(journey_id,client_id,origin_unit_id,code,priority,token_hash,created_at,expires_at) VALUES(other,b,ub,'A-TEST-002','normal',repeat('d',64),now()-interval '2 hours',now()-interval '1 hour');
  IF EXISTS(SELECT 1 FROM flow_digital_tickets WHERE token_hash=repeat('d',64) AND revoked_at IS NULL AND expires_at>now()) THEN RAISE EXCEPTION 'expired token still active'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
