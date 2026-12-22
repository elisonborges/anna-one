-- Isolated validation branch only. All synthetic rows are rolled back.
DO $test$
DECLARE c bigint; c2 bigint; u bigint; u2 bigint; s bigint; s2 bigint; d uuid; batch uuid:=gen_random_uuid(); g uuid; j uuid:=gen_random_uuid(); snap jsonb; restored jsonb; rejected boolean;
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE contingência A','outro') RETURNING id INTO c;
  INSERT INTO flow_clients(name,segment) VALUES('TESTE contingência B','outro') RETURNING id INTO c2;
  INSERT INTO flow_client_units(client_id,name) VALUES(c,'Unidade A') RETURNING id INTO u;
  INSERT INTO flow_client_units(client_id,name) VALUES(c2,'Unidade B') RETURNING id INTO u2;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(c,u,'Serviço A') RETURNING id INTO s;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(c2,u2,'Serviço B') RETURNING id INTO s2;
  INSERT INTO flow_devices(client_id,unit_id,name,kind,credential_hash) VALUES(c,u,'Recepção teste','recepcao',replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','')) RETURNING id INTO d;
  INSERT INTO flow_contingency_policies(unit_id) VALUES(u);
  IF EXISTS(SELECT 1 FROM flow_contingency_policies WHERE unit_id=u AND enabled) THEN RAISE EXCEPTION 'enabled by default'; END IF;
  UPDATE flow_contingency_policies SET enabled=true WHERE unit_id=u;
  INSERT INTO flow_contingency_grants(batch_id,device_id,unit_id,service_id,priority,ordinal,expires_at,reconcile_until)
   SELECT batch,d,u,s,'normal',n,now()+interval '2 hours',now()+interval '26 hours' FROM generate_series(1,2) n;
  SELECT id INTO g FROM flow_contingency_grants WHERE device_id=d AND ordinal=1;
  rejected:=false;BEGIN
   INSERT INTO flow_contingency_grants(batch_id,device_id,unit_id,service_id,priority,ordinal,expires_at,reconcile_until) VALUES(batch,d,u,s,'normal',1,now()+interval '2 hours',now()+interval '26 hours');
  EXCEPTION WHEN unique_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'duplicate batch ordinal accepted'; END IF;
  rejected:=false;BEGIN
   INSERT INTO flow_contingency_grants(batch_id,device_id,unit_id,service_id,priority,ordinal,expires_at,reconcile_until) VALUES(batch,d,u,s2,'normal',3,now()+interval '2 hours',now()+interval '26 hours');
  EXCEPTION WHEN foreign_key_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'cross-unit service accepted'; END IF;
  rejected:=false;BEGIN UPDATE flow_contingency_grants SET status='synced' WHERE id=g;EXCEPTION WHEN check_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'incomplete sync accepted'; END IF;
  INSERT INTO flow_client_runtime(unit_id) VALUES(u) ON CONFLICT DO NOTHING;
  UPDATE flow_client_runtime SET state=jsonb_build_object('queue',jsonb_build_array(jsonb_build_object('journeyId',j,'serviceId',s,'code','A-1-001','priority','normal')),'currents','{}'::jsonb,'counters','{}'::jsonb),revision=revision+1 WHERE unit_id=u;
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id) VALUES(j,c,u,'issue',s);
  UPDATE flow_contingency_grants SET status='synced',local_issued_at=now(),resolved_at=now(),journey_id=j,official_code='A-1-001' WHERE id=g;
  rejected:=false;BEGIN UPDATE flow_contingency_grants SET status='synced',local_issued_at=now(),resolved_at=now(),journey_id=j,official_code='A-1-002' WHERE batch_id=batch AND ordinal=2;EXCEPTION WHEN unique_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'same journey accepted twice'; END IF;
  UPDATE flow_contingency_grants SET status='discarded',manual_issued_at=now(),resolved_at=now() WHERE batch_id=batch AND ordinal=2;
  IF NOT EXISTS(SELECT 1 FROM flow_contingency_grants WHERE batch_id=batch AND ordinal=2 AND manual_issued_at IS NOT NULL AND journey_id IS NULL) THEN RAISE EXCEPTION 'manual closure not recorded'; END IF;
  IF (SELECT count(*) FROM flow_contingency_grants WHERE batch_id=batch AND status='reserved')<>0 THEN RAISE EXCEPTION 'pending remains'; END IF;
  -- Logical backup/restore rehearsal: round-trip isolated synthetic records into a
  -- temporary table with the same shape; compare the complete snapshot, without
  -- replacing runtime or touching another institution.
  SELECT jsonb_agg(to_jsonb(x) ORDER BY x.ordinal) INTO snap FROM flow_contingency_grants x WHERE batch_id=batch;
  CREATE TEMP TABLE flow29_recovered (LIKE flow_contingency_grants INCLUDING ALL) ON COMMIT DROP;
  INSERT INTO flow29_recovered SELECT * FROM jsonb_populate_recordset(NULL::flow_contingency_grants,snap);
  SELECT jsonb_agg(to_jsonb(x) ORDER BY x.ordinal) INTO restored FROM flow29_recovered x;
  IF snap IS DISTINCT FROM restored OR (SELECT count(*) FROM flow29_recovered WHERE status='synced')<>1 THEN RAISE EXCEPTION 'logical recovery mismatch'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
