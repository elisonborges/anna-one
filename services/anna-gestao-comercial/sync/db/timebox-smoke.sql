-- Run only in the isolated lab branch. All fixture rows/control changes are
-- rolled back in a subtransaction, including when an assertion fails.
DO $smoke$
DECLARE org constant uuid:='2a17b944-5d32-426a-b73d-8ae2a870db86'; actor constant uuid:='11111111-1111-4111-8111-111111111111'; iid uuid:=gen_random_uuid(); store_id text:='lab-window-'||substr(replace(iid::text,'-',''),1,12); lab constant text:='lab-anna-one'; rev integer; result jsonb; receipt jsonb; n integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM anna_commerce_sync_lab.controls WHERE lab_org=lab AND NOT enabled) THEN RAISE EXCEPTION 'lab must begin disabled'; END IF;
 BEGIN
 SELECT revision INTO rev FROM anna_commerce_sync_lab.controls WHERE lab_org=lab;
 INSERT INTO anna_commerce_sync_lab.installations VALUES(lab,store_id,iid,decode(repeat('ab',32),'hex'),true);
 IF NOT has_function_privilege('anna_commerce_lab_guarded_ingest','anna_commerce_sync_lab.ingest_if_enabled(text,text,uuid,date,integer,text,bigint,bigint,bigint,bigint,bigint,timestamptz)','EXECUTE') OR has_function_privilege('anna_commerce_lab_guarded_ingest','anna_commerce_sync_lab.ingest_verified(text,text,uuid,date,integer,text,bigint,bigint,bigint,bigint,bigint,timestamptz)','EXECUTE') OR has_table_privilege('anna_commerce_lab_guarded_ingest','anna_commerce_sync_lab.installations','SELECT') OR has_function_privilege('anna_commerce_lab_control','anna_commerce_sync_lab.daily_for_authorized_service(text,date)','EXECUTE') THEN RAISE EXCEPTION 'privilege separation failed'; END IF;
 IF anna_commerce_sync_lab.key_for_enabled_pilot(lab,store_id,iid) IS NOT NULL THEN RAISE EXCEPTION 'disabled key exposed'; END IF;
 result:=anna_commerce_sync_lab.set_control(org,lab,actor,rev,true,'Synthetic expiry test');
 IF NOT (result->>'enabled')::boolean OR (result->>'expires_at')::timestamptz<=clock_timestamp()+interval '29 minutes' THEN RAISE EXCEPTION 'activation failed'; END IF;
 IF anna_commerce_sync_lab.key_for_enabled_pilot(lab,store_id,iid) IS DISTINCT FROM repeat('ab',32) THEN RAISE EXCEPTION 'enabled key unavailable'; END IF;
 receipt:=anna_commerce_sync_lab.ingest_if_enabled(lab,store_id,iid,current_date,1,repeat('a',64),1,250,0,0,250,clock_timestamp());
 IF receipt->>'status' IS DISTINCT FROM 'accepted' OR receipt IS DISTINCT FROM anna_commerce_sync_lab.ingest_if_enabled(lab,store_id,iid,current_date,1,repeat('a',64),1,250,0,0,250,clock_timestamp()) THEN RAISE EXCEPTION 'idempotency failed'; END IF;
 SELECT count(*) INTO n FROM anna_commerce_sync_lab.daily_for_master_pilot(current_date) WHERE store=store_id AND gross_cents=250;
 IF n<>1 THEN RAISE EXCEPTION 'dashboard failed'; END IF;
 IF anna_commerce_sync_lab.key_for_enabled_pilot('lab-other',store_id,iid) IS NOT NULL OR anna_commerce_sync_lab.control_context(actor,'lab-other') IS NOT NULL THEN RAISE EXCEPTION 'foreign scope'; END IF;
 -- Simulate the elapsed wall clock (no 30 minute sleep).
 UPDATE anna_commerce_sync_lab.controls SET expires_at=clock_timestamp()-interval '1 second' WHERE lab_org=lab;
 IF (anna_commerce_sync_lab.control_context(org,lab)->>'enabled')::boolean OR anna_commerce_sync_lab.key_for_enabled_pilot(lab,store_id,iid) IS NOT NULL THEN RAISE EXCEPTION 'expiry failed'; END IF;
 BEGIN
 PERFORM anna_commerce_sync_lab.ingest_if_enabled(lab,store_id,iid,current_date,2,repeat('b',64),2,500,0,0,500,clock_timestamp());
 RAISE EXCEPTION 'expired receipt accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'pilot_paused' THEN RAISE; END IF;
 END;
 result:=anna_commerce_sync_lab.set_control(org,lab,actor,rev+1,true,'Synthetic renewal test');
 IF NOT (result->>'enabled')::boolean OR (result->>'revision')::integer<>rev+2 THEN RAISE EXCEPTION 'renewal failed'; END IF;
 result:=anna_commerce_sync_lab.set_control(org,lab,actor,rev+2,false,'Synthetic pause test');
 IF (result->>'enabled')::boolean OR anna_commerce_sync_lab.key_for_enabled_pilot(lab,store_id,iid) IS NOT NULL THEN RAISE EXCEPTION 'manual pause failed'; END IF;
 RAISE EXCEPTION USING ERRCODE='PZ001',MESSAGE='rollback successful synthetic smoke';
 EXCEPTION WHEN SQLSTATE 'PZ001' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM anna_commerce_sync_lab.installations WHERE instance=iid) OR EXISTS(SELECT 1 FROM anna_commerce_sync_lab.controls WHERE lab_org=lab AND revision<>rev) THEN RAISE EXCEPTION 'fixture rollback failed'; END IF;
END $smoke$;
