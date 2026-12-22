-- Execute on isolated validation branch only; all synthetic records are reverted.
DO $test$
DECLARE a bigint; ua bigint; sa bigint; j1 uuid:=gen_random_uuid(); j2 uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); pcode text; secondcode text; found_id uuid; blocked boolean; out_count int;
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE protocolo','outro') RETURNING id INTO a;
  INSERT INTO flow_client_units(client_id,name) VALUES(a,'Unidade teste') RETURNING id INTO ua;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(a,ua,'Serviço teste') RETURNING id INTO sa;
  INSERT INTO flow_digital_tickets(journey_id,client_id,origin_unit_id,code,priority,token_hash,expires_at) VALUES(j1,a,ua,'A-TEST-1','normal',repeat('a',64),now()+interval '2 hours'),(j2,a,ua,'A-TEST-2','normal',repeat('b',64),now()+interval '2 hours');
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id) VALUES(j1,a,ua,'issue',sa),(j1,a,ua,'finish',sa),(j2,a,ua,'issue',sa);
  INSERT INTO flow_journey_protocols(journey_id,protocol_code,completed_at) SELECT DISTINCT ON(t.journey_id) t.journey_id,'FL-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,20)),e.occurred_at FROM flow_digital_tickets t JOIN flow_journey_events e ON e.journey_id=t.journey_id AND e.kind='finish' WHERE t.journey_id IN(j1,j2) ORDER BY t.journey_id,e.id DESC ON CONFLICT(journey_id) DO NOTHING;
  SELECT protocol_code INTO pcode FROM flow_journey_protocols WHERE journey_id=j1;
  IF pcode IS NULL OR EXISTS(SELECT 1 FROM flow_journey_protocols WHERE journey_id=j2) THEN RAISE EXCEPTION 'protocol not scoped to completed ticket'; END IF;
  INSERT INTO flow_journey_protocols(journey_id,protocol_code,completed_at) SELECT journey_id,'FL-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,20)),now() FROM flow_digital_tickets WHERE journey_id=j1 ON CONFLICT(journey_id) DO NOTHING;
  SELECT protocol_code INTO secondcode FROM flow_journey_protocols WHERE journey_id=j1;
  IF secondcode IS DISTINCT FROM pcode THEN RAISE EXCEPTION 'protocol changed'; END IF;
  INSERT INTO flow_journey_report_policies(unit_id) VALUES(ua);
  IF EXISTS(SELECT 1 FROM flow_journey_report_policies WHERE unit_id=ua AND enabled) THEN RAISE EXCEPTION 'report enabled by default'; END IF;
  UPDATE flow_journey_report_policies SET enabled=true,request_hours=24,link_minutes=30 WHERE unit_id=ua;
  SELECT t.journey_id INTO found_id FROM flow_digital_tickets t JOIN flow_journey_protocols p ON p.journey_id=t.journey_id JOIN flow_journey_report_policies c ON c.unit_id=t.origin_unit_id WHERE t.token_hash=repeat('a',64) AND t.revoked_at IS NULL AND t.expires_at>now() AND c.enabled AND p.completed_at+make_interval(hours=>c.request_hours)>now() FOR UPDATE OF t FOR SHARE OF c;
  IF found_id IS DISTINCT FROM j1 THEN RAISE EXCEPTION 'invalid scope'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('anna-flow-report-test-budget',0));
  INSERT INTO flow_journey_report_requests(id,journey_id,email_hash,verification_hash,verification_expires_at) VALUES(rid,j1,repeat('c',64),repeat('d',64),now()+interval '10 minutes');
  blocked:=false;BEGIN UPDATE flow_journey_report_requests SET attempts=6 WHERE id=rid;EXCEPTION WHEN check_violation THEN blocked:=true;END;
  IF NOT blocked THEN RAISE EXCEPTION 'too many attempts accepted'; END IF;
  blocked:=false;BEGIN UPDATE flow_journey_report_requests SET download_hash=repeat('e',64),download_expires_at=now()+interval '30 minutes' WHERE id=rid;EXCEPTION WHEN check_violation THEN blocked:=true;END;
  IF NOT blocked THEN RAISE EXCEPTION 'link before verification accepted'; END IF;
  UPDATE flow_journey_report_requests SET verification_sent_at=now(),verified_at=now(),download_hash=repeat('e',64),download_expires_at=now()+interval '30 minutes' WHERE id=rid;
  IF EXISTS(SELECT 1 FROM flow_journey_report_requests WHERE download_hash=repeat('e',64) AND report_sent_at IS NOT NULL) THEN RAISE EXCEPTION 'link before provider acknowledgment visible'; END IF;
  UPDATE flow_journey_report_requests SET report_sent_at=now() WHERE id=rid;
  SELECT count(*)::int INTO out_count FROM flow_journey_report_requests r JOIN flow_digital_tickets t ON t.journey_id=r.journey_id JOIN flow_journey_protocols p ON p.journey_id=t.journey_id JOIN flow_journey_report_policies c ON c.unit_id=t.origin_unit_id WHERE r.download_hash=repeat('e',64) AND r.verified_at IS NOT NULL AND r.report_sent_at IS NOT NULL AND r.revoked_at IS NULL AND r.download_expires_at>now() AND t.revoked_at IS NULL AND c.enabled AND p.completed_at+make_interval(hours=>c.request_hours)>now();
  IF out_count<>1 THEN RAISE EXCEPTION 'verified report unavailable'; END IF;
  UPDATE flow_journey_report_requests SET revoked_at=now() WHERE id=rid;
  IF EXISTS(SELECT 1 FROM flow_journey_report_requests WHERE download_hash=repeat('e',64) AND revoked_at IS NULL AND download_expires_at>now()) THEN RAISE EXCEPTION 'revoked report accessible'; END IF;
  IF (SELECT count(*) FROM flow_journey_events WHERE journey_id=j1)<>2 THEN RAISE EXCEPTION 'journey history changed'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
