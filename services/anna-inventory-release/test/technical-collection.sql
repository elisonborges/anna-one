\set ON_ERROR_STOP on
\ir ../db/migrations/008_technical_collection.sql
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','11111111-1111-4111-8111-111111111111',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','institution_admin',true);
DO $$
DECLARE org uuid:='11111111-1111-4111-8111-111111111111';other uuid:='22222222-2222-4222-8222-222222222222';asset uuid;retired uuid;ts timestamptz:=now()-interval '1 minute';r inventory.technical_reports%ROWTYPE;id1 uuid;bh text;ah text;
BEGIN
 INSERT INTO inventory.assets(organization_id,name,category,serial,patrimony) VALUES(org,'Technical fixture','PC','SER-1','TECH-1') RETURNING id INTO asset;
 INSERT INTO inventory.assets(organization_id,name,category,status,patrimony) VALUES(org,'Retired fixture','PC','retired','TECH-2') RETURNING id INTO retired;
 SELECT md5(string_agg(to_jsonb(a)::text,'|' ORDER BY id)) INTO bh FROM inventory.assets a;
 BEGIN PERFORM inventory.record_technical_report_v1(org,asset,'browser',ts,'{"platform":"Windows"}');RAISE EXCEPTION 'default enabled';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'collection_disabled' THEN RAISE;END IF;END;
 PERFORM inventory.save_technical_settings_v1(org,true,true,true);
 PERFORM inventory.save_technical_settings_v1(org,true,true,true);
 IF (SELECT count(*) FROM inventory.technical_settings_events)<>1 THEN RAISE EXCEPTION 'settings audit duplicate';END IF;
 PERFORM set_config('inventory.actor_role','operator',true);
 BEGIN PERFORM inventory.save_technical_settings_v1(org,false,false,false);RAISE EXCEPTION 'operator config';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 SELECT * INTO r FROM inventory.record_technical_report_v1(org,asset,'portable-windows',ts,'{"serial":"SER-1","ramGiB":8,"os":"Windows"}');id1:=r.id;
 IF r.actor_role<>'operator' OR r.data->>'ramGiB'<>'8' THEN RAISE EXCEPTION 'wrong record';END IF;
 SELECT * INTO r FROM inventory.record_technical_report_v1(org,asset,'portable-windows',ts,'{"serial":"SER-1","ramGiB":8,"os":"Windows"}');IF r.id<>id1 THEN RAISE EXCEPTION 'duplicate';END IF;
 BEGIN PERFORM inventory.record_technical_report_v1(org,asset,'portable-windows',ts,'{"serial":"SER-1","ramGiB":16}');RAISE EXCEPTION 'conflict allowed';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'technical_conflict' THEN RAISE;END IF;END;
 BEGIN PERFORM inventory.record_technical_report_v1(org,asset,'portable-windows',ts,'{"serial":"OTHER"}');RAISE EXCEPTION 'serial accepted';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'serial_mismatch' THEN RAISE;END IF;END;
 BEGIN PERFORM inventory.record_technical_report_v1(org,asset,'infra-rc8',ts,'{"programCount":2,"user":"private"}');RAISE EXCEPTION 'private field accepted';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'invalid_technical_report' THEN RAISE;END IF;END;
 PERFORM inventory.record_technical_report_v1(org,asset,'infra-rc8',ts,'{"programCount":2,"freeDiskGiB":22.4}');
 PERFORM inventory.record_technical_report_v1(org,asset,'browser',ts,'{"platform":"Windows","logicalProcessors":4}');
 BEGIN PERFORM inventory.record_technical_report_v1(org,retired,'browser',ts,'{"platform":"Windows"}');RAISE EXCEPTION 'retired accepted';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'retired_asset' THEN RAISE;END IF;END;
 BEGIN UPDATE inventory.technical_reports SET data='{}';RAISE EXCEPTION 'direct edit accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','viewer',true);
 BEGIN PERFORM inventory.record_technical_report_v1(org,asset,'browser',ts,'{"platform":"Windows"}');RAISE EXCEPTION 'viewer write';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF (SELECT count(*) FROM inventory.technical_reports WHERE asset_id=asset)<>3 THEN RAISE EXCEPTION 'history incorrect';END IF;
 PERFORM set_config('inventory.actor_role','institution_admin',true);PERFORM inventory.save_technical_settings_v1(org,false,false,false);
 IF (SELECT count(*) FROM inventory.technical_reports WHERE asset_id=asset)<>3 THEN RAISE EXCEPTION 'history lost';END IF;
 SELECT md5(string_agg(to_jsonb(a)::text,'|' ORDER BY id)) INTO ah FROM inventory.assets a;IF bh<>ah THEN RAISE EXCEPTION 'asset altered';END IF;
 PERFORM set_config('inventory.organization_id',other::text,true);
 IF EXISTS(SELECT 1 FROM inventory.technical_reports) OR EXISTS(SELECT 1 FROM inventory.technical_settings_events) THEN RAISE EXCEPTION 'tenant leak';END IF;
 BEGIN PERFORM inventory.record_technical_report_v1(org,asset,'browser',ts,'{"platform":"Windows"}');RAISE EXCEPTION 'cross org write';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
ROLLBACK;
