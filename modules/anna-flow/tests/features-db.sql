-- Run on isolated validation branch only. Roll back every synthetic record.
DO $test$
DECLARE a bigint; b bigint; ua bigint; ua2 bigint; ub bigint; sa bigint; sb bigint; desk bigint; dev uuid; center_id bigint; organ_id bigint; group_id bigint; j uuid:=gen_random_uuid();  v bigint; slot bigint; book uuid; cred uuid; rejected boolean; statement text; cursor_ids text[];
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE recursos A','outro') RETURNING id INTO a;
  INSERT INTO flow_clients(name,segment) VALUES('TESTE recursos B','outro') RETURNING id INTO b;
  INSERT INTO flow_client_units(client_id,name) VALUES(a,'Unidade A') RETURNING id INTO ua;
  INSERT INTO flow_client_units(client_id,name) VALUES(a,'Unidade A2') RETURNING id INTO ua2;
  INSERT INTO flow_client_units(client_id,name) VALUES(b,'Unidade B') RETURNING id INTO ub;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(a,ua,'Serviço A') RETURNING id INTO sa;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(b,ub,'Serviço B') RETURNING id INTO sb;
  INSERT INTO flow_client_destinations(client_id,unit_id,name) VALUES(a,ua,'Guichê A') RETURNING id INTO desk;
  INSERT INTO flow_devices(client_id,unit_id,name,kind,credential_hash) VALUES(a,ua,'Recepção','recepcao',repeat('a',64)) RETURNING id INTO dev;
  INSERT INTO flow_centers(owner_client_id,name) VALUES(a,'Central A') RETURNING id INTO center_id;
  INSERT INTO flow_organs(center_id,participant_client_id,name) VALUES(center_id,a,'Órgão A') RETURNING id INTO organ_id;
  INSERT INTO flow_shared_desks(center_id,name) VALUES(center_id,'Posto A') RETURNING id INTO group_id;
  IF flow_feature_allowed(ua,'digital_ticket') OR flow_feature_allowed(ua,'integrations') OR flow_feature_allowed(ua,'unknown') THEN RAISE EXCEPTION 'new institution default must deny'; END IF;
  -- Explicit allowances simulate grandfathered customers for regression.
  INSERT INTO flow_feature_entitlements(client_id,feature,allowed)
  SELECT client,k,true FROM unnest(ARRAY[a,b]) client CROSS JOIN unnest(ARRAY['centers','shared_desks','reception','digital_ticket','web_entry','reports','experience','appointments','workflows','supervision','contingency']) k;
  IF NOT flow_feature_allowed(ua,'digital_ticket') OR flow_feature_allowed(ua,'integrations') THEN RAISE EXCEPTION 'legacy grant failed'; END IF;
  -- Existing local settings must survive central restriction.
  INSERT INTO flow_digital_ticket_policies(unit_id,enabled) VALUES(ua,true);
  INSERT INTO flow_digital_tickets(journey_id,client_id,origin_unit_id,code,priority,token_hash,expires_at) VALUES(j,a,ua,'A-1-001','normal',repeat('b',64),now()+interval '1 hour');
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id) SELECT j,a,ua,'issue',sa FROM generate_series(1,12);
  SELECT array_agg(id) INTO cursor_ids FROM (SELECT e.id::text AS id FROM flow_journey_events e WHERE e.unit_id=ua ORDER BY e.id LIMIT 12) t;
  IF cardinality(cursor_ids)<>12 OR EXISTS(SELECT 1 FROM generate_subscripts(cursor_ids,1) i WHERE i>1 AND cursor_ids[i]::bigint<=cursor_ids[i-1]::bigint) THEN RAISE EXCEPTION 'cursor order invalid'; END IF;
  INSERT INTO flow_journey_protocols(journey_id,protocol_code,completed_at) VALUES(j,'FL-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,20)),now());
  INSERT INTO flow_appointment_policies(service_id,unit_id,enabled) VALUES(sa,ua,true);
  INSERT INTO flow_appointment_slots(unit_id,service_id,starts_at,ends_at,capacity,early_minutes,late_minutes) VALUES(ua,sa,now()+interval '1 hour',now()+interval '2 hours',2,15,10) RETURNING id INTO slot;
  INSERT INTO flow_appointments(unit_id,service_id,slot_id,booking_hash) VALUES(ua,sa,slot,repeat('c',64)) RETURNING id INTO book;
  INSERT INTO flow_workflow_versions(unit_id,start_service_id,version,name,definition,published_by) VALUES(ua,sa,1,'Fluxo teste','{"nodes":[],"edges":[]}',1) RETURNING id INTO v;
  UPDATE flow_feature_entitlements SET allowed=false WHERE client_id=a;
  IF flow_feature_allowed(ua,'digital_ticket') OR NOT flow_feature_allowed(ub,'digital_ticket') OR NOT EXISTS(SELECT 1 FROM flow_digital_ticket_policies WHERE unit_id=ua AND enabled) THEN RAISE EXCEPTION 'isolation or preservation failed'; END IF;
  FOREACH statement IN ARRAY ARRAY[
   format('INSERT INTO flow_organ_units(organ_id,participant_client_id,unit_id) VALUES(%s,%s,%s)',organ_id,a,ua),
   format('INSERT INTO flow_center_routes(center_id,source_service_id,target_service_id) VALUES(%s,%s,%s)',center_id,sa,sb),
   format('INSERT INTO flow_shared_desk_members(destination_id,desk_id,service_ids) VALUES(%s,%s,ARRAY[%s]::bigint[])',desk,group_id,sa),
   format('INSERT INTO flow_reception_policies(service_id,name_mode) VALUES(%s,''required'')',sa),
   format('UPDATE flow_digital_ticket_policies SET print_qr=true WHERE unit_id=%s',ua),
   format('INSERT INTO flow_web_entry_policies(unit_id,enabled,service_ids) VALUES(%s,true,ARRAY[%s]::bigint[])',ua,sa),
   format('INSERT INTO flow_journey_report_policies(unit_id,enabled) VALUES(%s,true)',ua),
   format('INSERT INTO flow_experience_policies(unit_id,alerts) VALUES(%s,true)',ua),
   format('INSERT INTO flow_appointments(unit_id,service_id,slot_id,booking_hash) VALUES(%s,%s,%s,%L)',ua,sa,slot,repeat('d',64)),
   format('INSERT INTO flow_workflow_active(unit_id,start_service_id,version_id,enabled) VALUES(%s,%s,%s,true)',ua,sa,v),
   format('INSERT INTO flow_supervision_policies(unit_id,enabled) VALUES(%s,true)',ua),
   format('INSERT INTO flow_contingency_policies(unit_id,enabled) VALUES(%s,true)',ua),
   format('INSERT INTO flow_digital_tickets(journey_id,client_id,origin_unit_id,code,priority,token_hash,expires_at) VALUES(gen_random_uuid(),%s,%s,''A-1-002'',''normal'',%L,now()+interval ''1 hour'')',a,ua,repeat('1',64)),
   format('INSERT INTO flow_web_entry_requests(unit_id,request_hash,device_hash,entry_day,journey_id,service_id,priority) VALUES(%s,%L,%L,current_date,%L,%s,''normal'')',ua,repeat('2',64),repeat('3',64),j,sa),
   format('INSERT INTO flow_journey_report_requests(id,journey_id,email_hash,verification_hash,verification_expires_at) VALUES(gen_random_uuid(),%L,%L,%L,now()+interval ''10 minutes'')',j,repeat('4',64),repeat('5',64)),
   format('INSERT INTO flow_experience_actions(journey_id,unit_id,kind,rating) VALUES(%L,%s,''survey'',5)',j,ua),
   format('INSERT INTO flow_workflow_runs(journey_id,unit_id,start_service_id,version_id,current_service_id) VALUES(%L,%s,%s,%s,%s)',j,ua,sa,v,sa),
   format('INSERT INTO flow_contingency_grants(batch_id,device_id,unit_id,service_id,priority,ordinal,expires_at,reconcile_until) VALUES(gen_random_uuid(),%L,%s,%s,''normal'',1,now()+interval ''2 hours'',now()+interval ''26 hours'')',dev,ua,sa),
   format('INSERT INTO flow_center_device_services(center_id,device_id,service_id) VALUES(%s,%L,%s)',center_id,dev,sb),
   format('INSERT INTO flow_shared_desk_claims(desk_id,destination_id,unit_id) VALUES(%s,%s,%s)',group_id,desk,ua),
   format('INSERT INTO flow_integration_credentials(unit_id,label,token_hash,expires_at) VALUES(%s,''Connect teste'',%L,now()+interval ''1 hour'')',ua,repeat('e',64))
  ] LOOP
   rejected:=false;BEGIN EXECUTE statement;EXCEPTION WHEN SQLSTATE 'P1530' THEN rejected:=true;END;
   IF NOT rejected THEN RAISE EXCEPTION 'blocked write accepted: %',statement; END IF;
  END LOOP;
  -- Revocation/closure of existing resources continues when unavailable.
  UPDATE flow_digital_tickets SET revoked_at=now() WHERE journey_id=j;
  UPDATE flow_digital_ticket_policies SET enabled=false WHERE unit_id=ua;
  UPDATE flow_appointments SET status='cancelled' WHERE id=book;
  IF NOT EXISTS(SELECT 1 FROM flow_appointments WHERE id=book AND status='cancelled') THEN RAISE EXCEPTION 'existing reservation not cancelled'; END IF;
  UPDATE flow_feature_entitlements SET allowed=true,unit_ids=ARRAY[ua] WHERE client_id=a AND feature='digital_ticket';
  IF NOT flow_feature_allowed(ua,'digital_ticket') OR flow_feature_allowed(ua2,'digital_ticket') OR NOT flow_feature_allowed(ub,'digital_ticket') THEN RAISE EXCEPTION 'unit scope failed'; END IF;
  UPDATE flow_digital_ticket_policies SET enabled=true WHERE unit_id=ua;
  INSERT INTO flow_feature_entitlements(client_id,feature,allowed,unit_ids) VALUES(a,'integrations',true,ARRAY[ua]);
  INSERT INTO flow_integration_credentials(unit_id,label,token_hash,expires_at) VALUES(ua,'Connect teste',repeat('e',64),now()+interval '1 hour') RETURNING id INTO cred;
  IF flow_feature_allowed(ua2,'integrations') OR flow_feature_allowed(ub,'integrations') THEN RAISE EXCEPTION 'credential scope failed'; END IF;
  UPDATE flow_integration_credentials SET revoked_at=now() WHERE id=cred;
  -- Commercial controls are explicitly opt-in, prospective and atomic.
  INSERT INTO flow_commercial_controls(client_id,enforce_admissions) VALUES(a,true);
  rejected:=false;BEGIN INSERT INTO flow_client_units(client_id,name) VALUES(a,'Sem licença');EXCEPTION WHEN SQLSTATE 'P1531' THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'unlicensed new unit accepted'; END IF;
  INSERT INTO flow_licenses(client_id,status,plan,starts_at,expires_at,max_units,max_devices,max_users) VALUES(a,'active','profissional',now()-interval '1 hour',now()+interval '1 day',2,1,1);
  rejected:=false;BEGIN INSERT INTO flow_client_units(client_id,name) VALUES(a,'Excesso');EXCEPTION WHEN SQLSTATE 'P1531' THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'quota accepted'; END IF;
  rejected:=false;BEGIN INSERT INTO flow_devices(client_id,unit_id,name,kind,credential_hash) VALUES(a,ua,'Excesso','recepcao',repeat('f',64));EXCEPTION WHEN SQLSTATE 'P1531' THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'device quota accepted'; END IF;
  INSERT INTO flow_users(client_id,email,password_hash,role) VALUES(a,gen_random_uuid()::text||'@example.invalid',repeat('a',32)||':'||repeat('b',128),'atendente');
  rejected:=false;BEGIN INSERT INTO flow_users(client_id,email,password_hash,role) VALUES(a,gen_random_uuid()::text||'@example.invalid',repeat('a',32)||':'||repeat('b',128),'atendente');EXCEPTION WHEN SQLSTATE 'P1531' THEN rejected:=true;END;
  IF NOT rejected THEN RAISE EXCEPTION 'user quota accepted'; END IF;
  UPDATE flow_client_units SET name='Unidade preservada' WHERE id=ua;
  UPDATE flow_client_units SET active=true WHERE id=ua;
  UPDATE flow_licenses SET status='suspended' WHERE client_id=a;
  IF NOT EXISTS(SELECT 1 FROM flow_client_units WHERE id=ua AND active) OR NOT EXISTS(SELECT 1 FROM flow_devices WHERE id=dev AND active) THEN RAISE EXCEPTION 'existing resources interrupted'; END IF;
  UPDATE flow_commercial_controls SET enforce_admissions=false WHERE client_id=a;
  INSERT INTO flow_client_units(client_id,name) VALUES(a,'Opt-out');
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
