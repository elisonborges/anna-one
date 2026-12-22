-- Execute only on isolated validation branch; all fixtures are rolled back.
DO $test$
DECLARE a bigint; b bigint; ua bigint; ub bigint; s1 bigint; s2 bigint; sb bigint; d bigint; v1 bigint; v2 bigint; j uuid:=gen_random_uuid(); rejected boolean; ver bigint;
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE workflow A','outro') RETURNING id INTO a;
  INSERT INTO flow_clients(name,segment) VALUES('TESTE workflow B','outro') RETURNING id INTO b;
  INSERT INTO flow_client_units(client_id,name) VALUES(a,'Unidade A') RETURNING id INTO ua;
  INSERT INTO flow_client_units(client_id,name) VALUES(b,'Unidade B') RETURNING id INTO ub;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(a,ua,'Etapa inicial') RETURNING id INTO s1;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(a,ua,'Etapa final') RETURNING id INTO s2;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(b,ub,'Serviço externo') RETURNING id INTO sb;
  INSERT INTO flow_client_destinations(client_id,unit_id,name) VALUES(a,ua,'Guichê teste') RETURNING id INTO d;
  INSERT INTO flow_workflow_versions(unit_id,start_service_id,version,name,definition,published_by) VALUES(ua,s1,1,'Fluxo teste','{"nodes":[],"edges":[]}',1) RETURNING id INTO v1;
  INSERT INTO flow_workflow_active(unit_id,start_service_id,version_id) VALUES(ua,s1,v1);
  IF EXISTS(SELECT 1 FROM flow_workflow_active WHERE unit_id=ua AND enabled) THEN RAISE EXCEPTION 'enabled by default'; END IF;
  UPDATE flow_workflow_active SET enabled=true WHERE unit_id=ua AND start_service_id=s1;
  INSERT INTO flow_workflow_runs(journey_id,unit_id,start_service_id,version_id,current_service_id) VALUES(j,ua,s1,v1,s1);
  INSERT INTO flow_workflow_events(journey_id,kind,to_service_id) VALUES(j,'start',s1);
  rejected:=false;BEGIN UPDATE flow_workflow_versions SET name='Indevida' WHERE id=v1;EXCEPTION WHEN SQLSTATE 'P0001' THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'published version mutable'; END IF;
  INSERT INTO flow_workflow_versions(unit_id,start_service_id,version,name,definition,published_by) VALUES(ua,s1,2,'Fluxo teste 2','{"nodes":[],"edges":[]}',1) RETURNING id INTO v2;
  UPDATE flow_workflow_active SET version_id=v2 WHERE unit_id=ua AND start_service_id=s1;
  SELECT version_id INTO ver FROM flow_workflow_runs WHERE journey_id=j;
  IF ver<>v1 THEN RAISE EXCEPTION 'pinned version changed'; END IF;
  rejected:=false;BEGIN UPDATE flow_workflow_runs SET current_service_id=sb WHERE journey_id=j;EXCEPTION WHEN foreign_key_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'foreign service accepted'; END IF;
  INSERT INTO flow_workflow_approvals(journey_id,from_service_id,to_service_id,outcome,approved_by) VALUES(j,s1,s2,'aprovado',1);
  UPDATE flow_workflow_approvals SET used_at=now() WHERE journey_id=j AND from_service_id=s1 AND to_service_id=s2 AND outcome='aprovado' AND used_at IS NULL;
  IF EXISTS(SELECT 1 FROM flow_workflow_approvals WHERE journey_id=j AND used_at IS NULL) THEN RAISE EXCEPTION 'approval not consumed'; END IF;
  UPDATE flow_workflow_runs SET current_service_id=s2 WHERE journey_id=j;
  INSERT INTO flow_workflow_events(journey_id,kind,from_service_id,to_service_id,outcome) VALUES(j,'transition',s1,s2,'aprovado');
  UPDATE flow_workflow_runs SET status='finished' WHERE journey_id=j;
  rejected:=false;BEGIN INSERT INTO flow_desk_pauses(destination_id,unit_id,reason,paused_by,expires_at) VALUES(d,ub,'intervalo',1,now()+interval '10 minutes');EXCEPTION WHEN foreign_key_violation THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'foreign desk pause accepted'; END IF;
  INSERT INTO flow_desk_pauses(destination_id,unit_id,reason,paused_by,expires_at) VALUES(d,ua,'intervalo',1,now()+interval '10 minutes');
  IF NOT EXISTS(SELECT 1 FROM flow_desk_pauses WHERE unit_id=ua AND destination_id=d AND resumed_at IS NULL AND expires_at>now()) THEN RAISE EXCEPTION 'pause not active'; END IF;
  UPDATE flow_desk_pauses SET resumed_at=now() WHERE destination_id=d;
  IF EXISTS(SELECT 1 FROM flow_desk_pauses WHERE unit_id=ua AND destination_id=d AND resumed_at IS NULL AND expires_at>now()) THEN RAISE EXCEPTION 'pause still active'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
