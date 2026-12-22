-- Executes on isolated validation branch only; fixture changes are rolled back.
DO $test$
DECLARE a bigint; b bigint; ua bigint; ub bigint; ca bigint; oa bigint; ob bigint; da bigint; db bigint; sa bigint; sb bigint; g bigint; blocked boolean;
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE guichê A','outro') RETURNING id INTO a;
  INSERT INTO flow_clients(name,segment) VALUES('TESTE guichê B','outro') RETURNING id INTO b;
  INSERT INTO flow_client_units(client_id,name) VALUES(a,'Unidade A') RETURNING id INTO ua;
  INSERT INTO flow_client_units(client_id,name) VALUES(b,'Unidade B') RETURNING id INTO ub;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(a,ua,'Serviço A') RETURNING id INTO sa;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(b,ub,'Serviço B') RETURNING id INTO sb;
  INSERT INTO flow_client_destinations(client_id,unit_id,name) VALUES(a,ua,'Destino A') RETURNING id INTO da;
  INSERT INTO flow_client_destinations(client_id,unit_id,name) VALUES(b,ub,'Destino B') RETURNING id INTO db;
  INSERT INTO flow_centers(owner_client_id,name) VALUES(a,'Central teste') RETURNING id INTO ca;
  INSERT INTO flow_organs(center_id,participant_client_id,name) VALUES(ca,a,'Órgão A') RETURNING id INTO oa;
  INSERT INTO flow_organs(center_id,participant_client_id,name) VALUES(ca,b,'Órgão B') RETURNING id INTO ob;
  INSERT INTO flow_organ_units(organ_id,participant_client_id,unit_id) VALUES(oa,a,ua),(ob,b,ub);
  INSERT INTO flow_client_runtime(unit_id,state) VALUES(ua,'{"currents":{}}'),(ub,'{"currents":{}}');
  INSERT INTO flow_shared_desks(center_id,name) VALUES(ca,'Guichê físico') RETURNING id INTO g;
  INSERT INTO flow_shared_desk_members(destination_id,desk_id,service_ids) VALUES(da,g,ARRAY[sa]),(db,g,ARRAY[sb]);
  UPDATE flow_client_runtime SET state=jsonb_build_object('currents',jsonb_build_object(da::text,jsonb_build_object('serviceId',sa))) WHERE unit_id=ua;
  IF NOT EXISTS(SELECT 1 FROM flow_shared_desk_claims WHERE desk_id=g AND destination_id=da) THEN RAISE EXCEPTION 'claim not created'; END IF;
  blocked:=false;
  BEGIN
   UPDATE flow_client_runtime SET state=jsonb_build_object('currents',jsonb_build_object(db::text,jsonb_build_object('serviceId',sb))) WHERE unit_id=ub;
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'Guichê físico ocupado em outra fila' THEN RAISE; END IF;
   blocked:=true;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'double occupancy accepted'; END IF;
  UPDATE flow_client_runtime SET state='{"currents":{}}' WHERE unit_id=ua;
  UPDATE flow_client_runtime SET state=jsonb_build_object('currents',jsonb_build_object(db::text,jsonb_build_object('serviceId',sb))) WHERE unit_id=ub;
  IF NOT EXISTS(SELECT 1 FROM flow_shared_desk_claims WHERE desk_id=g AND destination_id=db) THEN RAISE EXCEPTION 'claim not reassigned'; END IF;
  UPDATE flow_shared_desk_members SET ends_at=now()-interval '1 minute' WHERE destination_id=db;
  -- A call in progress may still be completed after the temporary post expires.
  UPDATE flow_client_runtime SET state='{"currents":{}}' WHERE unit_id=ub;
  IF EXISTS(SELECT 1 FROM flow_shared_desk_claims WHERE desk_id=g) THEN RAISE EXCEPTION 'claim not released'; END IF;
  blocked:=false; BEGIN
   UPDATE flow_client_runtime SET state=jsonb_build_object('currents',jsonb_build_object(db::text,jsonb_build_object('serviceId',sb))) WHERE unit_id=ub;
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'Guichê compartilhado indisponível para este serviço ou horário' THEN RAISE; END IF;blocked:=true;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'expired grant accepted'; END IF;
  blocked:=false;BEGIN
   UPDATE flow_client_runtime SET state=jsonb_build_object('currents',jsonb_build_object(da::text,jsonb_build_object('serviceId',sb))) WHERE unit_id=ua;
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'Guichê compartilhado indisponível para este serviço ou horário' THEN RAISE; END IF;blocked:=true;
  END;
  IF NOT blocked THEN RAISE EXCEPTION 'unauthorized service accepted'; END IF;
  INSERT INTO flow_reception_policies(service_id,view_mode,retention_days) VALUES(sa,'issuer',30);
  blocked:=false;BEGIN
   UPDATE flow_reception_policies SET retention_days=0 WHERE service_id=sa;
  EXCEPTION WHEN check_violation THEN blocked:=true; END;
  IF NOT blocked THEN RAISE EXCEPTION 'invalid retention accepted'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='roll back test fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
