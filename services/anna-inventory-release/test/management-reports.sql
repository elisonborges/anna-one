\set ON_ERROR_STOP on
\ir ../db/migrations/013_management_reports.sql
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','55555555-5555-4555-8555-555555555555',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','institution_admin',true);
DO $$
DECLARE org uuid:='55555555-5555-4555-8555-555555555555';other uuid:='66666666-6666-4666-8666-666666666666';recipient uuid:='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';a uuid;b uuid;c uuid;d uuid;room uuid;checkid uuid;code text;today date:=(now() AT TIME ZONE 'America/Fortaleza')::date;r jsonb;x jsonb;before_hash text;after_hash text;
BEGIN
 IF (inventory.report_config_v1(org,NULL)->>'enabled')::boolean THEN RAISE EXCEPTION 'enabled by default';END IF;
 BEGIN PERFORM inventory.management_report_v1(org,'all','','','','all','view',0);RAISE EXCEPTION 'disabled bypass';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'report_disabled' THEN RAISE;END IF;END;
 PERFORM inventory.report_config_v1(org,true);PERFORM inventory.report_config_v1(org,true);
 SELECT id INTO room FROM inventory.create_location_v1(org,'REP-LAB','Laboratório','room',NULL);
 INSERT INTO inventory.assets(organization_id,name,category,patrimony,serial) VALUES(org,'A computador','PC','REP-1','SER-1') RETURNING id INTO a;
 INSERT INTO inventory.assets(organization_id,name,category,status) VALUES(org,'B computador','PC','maintenance') RETURNING id INTO b;
 INSERT INTO inventory.assets(organization_id,name,category,patrimony,status) VALUES(org,'C impressora','Impressora','REP-3','stored') RETURNING id INTO c;
 INSERT INTO inventory.assets(organization_id,name,category,patrimony,status) VALUES(org,'D baixado','PC','REP-4','retired') RETURNING id INTO d;
 PERFORM inventory.move_asset_v1(org,a,room,1,'Fixture');PERFORM inventory.move_asset_v1(org,c,room,1,'Fixture');
 PERFORM inventory.save_quality_settings_v1(org,7,90,8,20,ARRAY['pc']);
 PERFORM inventory.save_technical_settings_v1(org,false,true,false);
 PERFORM inventory.record_technical_report_v1(org,a,'portable-windows',now()-interval '1 day','{"serial":"SER-1","ramGiB":8}');
 SELECT id INTO checkid FROM inventory.create_physical_check_v1(org,'Conferência relatório',NULL);
 SELECT l.code INTO code FROM inventory.asset_labels l WHERE l.asset_id=a;
 PERFORM inventory.record_physical_observation_v1(org,checkid,code,room,'ok','Fixture',NULL,NULL);
 PERFORM inventory.close_physical_check_v1(org,checkid,'Encerramento');
 PERFORM inventory.save_lifecycle_settings_v1(org,true,30,14);
 PERFORM inventory.save_asset_lifecycle_v1(org,a,0,today-90,today-80,today-80,today+5,today+20,'Fornecedor','NF-1','Fixture');
 PERFORM inventory.save_maintenance_plan_v1(org,a,NULL,0,'Revisão',30,today-1,true,'Plano inicial');
 PERFORM inventory.custody_config_v1(org,true);PERFORM inventory.custody_open_v1(org,a,recipient,'Nome secreto',today+2,'Bom','Aula');
 SELECT md5(string_agg(to_jsonb(z)::text,'|' ORDER BY id)) INTO before_hash FROM inventory.assets z;
 r:=inventory.management_report_v1(org,'all','','','','all','view',0);
 IF (r->'summary'->>'total')::int<>4 OR (r->'summary'->>'active')::int<>3 OR (r->'summary'->>'retired')::int<>1 OR (r->'summary'->>'physical_attention')::int<>2 OR (r->'summary'->>'technical_attention')::int<>1 OR (r->'summary'->>'warranty_due')::int<>1 OR (r->'summary'->>'maintenance_overdue')::int<>1 OR (r->'summary'->>'custody_pending')::int<>1 THEN RAISE EXCEPTION 'summary mismatch %',r->'summary';END IF;
 IF r::text LIKE '%Nome secreto%' OR r::text LIKE '%recipient_id%' OR r::text LIKE '%token_hash%' OR r::text LIKE '%NF-1%' THEN RAISE EXCEPTION 'private projection leaked';END IF;
 SELECT value INTO x FROM jsonb_array_elements(r->'items') WHERE value->>'id'=a::text;IF x->>'physical_state'<>'current' OR x->>'technical_state'<>'current' OR x->>'custody_state'<>'pending' THEN RAISE EXCEPTION 'projection bad %',x;END IF;
 r:=inventory.management_report_v1(org,'all','pc','','','no_identifier','view',0);IF (r->'summary'->>'total')::int<>1 OR r->'items'->0->>'id'<>b::text THEN RAISE EXCEPTION 'filter mismatch';END IF;
 r:=inventory.management_report_v1(org,'stored','','laboratório','','all','csv',0);IF (r->'summary'->>'total')::int<>1 OR r->'items'->0->>'id'<>c::text THEN RAISE EXCEPTION 'csv scope';END IF;
 r:=inventory.management_report_v1(org,'all','','','REP-1','all','pdf',0);IF (r->'summary'->>'total')::int<>1 OR jsonb_array_length(r->'items')<>0 THEN RAISE EXCEPTION 'pdf summary';END IF;
 IF jsonb_array_length(inventory.report_config_v1(org,NULL)->'history')<>3 THEN RAISE EXCEPTION 'audit count';END IF;
 BEGIN PERFORM * FROM inventory.report_audit;RAISE EXCEPTION 'raw audit leak';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','viewer',true);
 BEGIN PERFORM inventory.management_report_v1(org,'all','','','','all','view',0);RAISE EXCEPTION 'viewer allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','institution_admin',true);
 PERFORM set_config('inventory.organization_id',other::text,true);
 BEGIN PERFORM inventory.management_report_v1(org,'all','','','','all','view',0);RAISE EXCEPTION 'cross scope';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF (inventory.report_config_v1(other,NULL)->>'enabled')::boolean THEN RAISE EXCEPTION 'other enabled';END IF;
 PERFORM inventory.report_config_v1(other,true);r:=inventory.management_report_v1(other,'all','','','','all','view',0);IF (r->'summary'->>'total')::int<>0 THEN RAISE EXCEPTION 'cross data';END IF;
 PERFORM set_config('inventory.organization_id',org::text,true);
 SELECT md5(string_agg(to_jsonb(z)::text,'|' ORDER BY id)) INTO after_hash FROM inventory.assets z;IF before_hash<>after_hash THEN RAISE EXCEPTION 'assets changed';END IF;
 -- Over-cap export must fail in full, not silently export only the first 2,000.
 INSERT INTO inventory.assets(organization_id,name,category,patrimony) SELECT org,'Bulk '||g,'Bulk','REP-BULK-'||g FROM generate_series(1,2001) g;
 BEGIN PERFORM inventory.management_report_v1(org,'all','Bulk','','','all','csv',0);RAISE EXCEPTION 'oversize allowed';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'report_too_large' THEN RAISE;END IF;END;
 r:=inventory.management_report_v1(org,'all','Bulk','','','all','view',30);IF (r->'summary'->>'total')::int<>2001 OR jsonb_array_length(r->'items')<>30 THEN RAISE EXCEPTION 'pagination';END IF;
 PERFORM inventory.report_config_v1(org,false);
 BEGIN PERFORM inventory.management_report_v1(org,'all','','','','all','pdf',0);RAISE EXCEPTION 'disabled export bypass';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'report_disabled' THEN RAISE;END IF;END;
 IF jsonb_array_length(inventory.report_config_v1(org,NULL)->'history')<>4 THEN RAISE EXCEPTION 'failed exports audited or lost history';END IF;
END $$;
RESET ROLE;
ROLLBACK;
