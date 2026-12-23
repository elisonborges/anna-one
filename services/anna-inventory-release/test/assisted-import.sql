\set ON_ERROR_STOP on
\ir ../db/migrations/014_assisted_import.sql
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','55555555-5555-4555-8555-555555555555',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','institution_admin',true);
DO $$
DECLARE org uuid:='55555555-5555-4555-8555-555555555555';other uuid:='66666666-6666-4666-8666-666666666666';old_id uuid;room uuid;rid uuid:=gen_random_uuid();rid2 uuid:=gen_random_uuid();r jsonb;plan jsonb;rows jsonb;finger text;old_hash text;new_hash text;created_id uuid;
BEGIN
 IF NOT (inventory.import_config_v1(org,NULL)->>'enabled')::boolean THEN RAISE EXCEPTION 'existing feature should remain enabled';END IF;
 SELECT id INTO room FROM inventory.create_location_v1(org,'IMPORT-LAB','Laboratório','room',NULL);
 INSERT INTO inventory.assets(organization_id,name,category,patrimony,serial) VALUES(org,'Existente','PC','OLD-1','SER-OLD') RETURNING id INTO old_id;
 SELECT md5(to_jsonb(a)::text) INTO old_hash FROM inventory.assets a WHERE id=old_id;
 rows:='[
 {"name":"Novo","category":"PC","patrimony":"001","serial":"SER-NOVO","location":"","location_code":"IMPORT-LAB","status":"available"},
 {"name":"Duplicado","category":"PC","patrimony":"OLD-1","serial":"","location":"","location_code":"","status":"available"},
 {"name":"Mesmo serial","category":"PC","patrimony":"003","serial":"ser-old","location":"","location_code":"","status":"available"},
 {"name":"Repetido A","category":"PC","patrimony":"004","serial":"SAME","location":"","location_code":"","status":"available"},
 {"name":"Repetido B","category":"PC","patrimony":"005","serial":"same","location":"","location_code":"","status":"available"},
 {"name":"Sem patrimônio","category":"PC","patrimony":"","serial":"","location":"","location_code":"","status":"available"},
 {"name":"Local errado","category":"PC","patrimony":"007","serial":"","location":"","location_code":"OUTRO","status":"available"},
 {"name":"Outro pronto","category":"PC","patrimony":"008","serial":"","location":"Antigo","location_code":"","status":"stored"}
 ]'::jsonb;
 plan:=inventory.import_assist_v1(org,'preview',rows,NULL,NULL,NULL);finger:=plan->>'fingerprint';
 IF (plan->>'ready')::int<>2 OR plan->'items'->1->>'reason'<>'existing_match' OR plan->'items'->2->>'reason'<>'existing_match' OR plan->'items'->3->>'reason'<>'duplicate_in_file' OR plan->'items'->4->>'reason'<>'duplicate_in_file' OR plan->'items'->5->>'reason'<>'invalid_fields' OR plan->'items'->6->>'reason'<>'invalid_location' THEN RAISE EXCEPTION 'bad plan %',plan;END IF;
 BEGIN PERFORM inventory.import_assist_v1(org,'commit',rows,ARRAY[1,2],rid,finger);RAISE EXCEPTION 'unsafe subset';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'import_conflict' THEN RAISE;END IF;END;
 IF (SELECT count(*) FROM inventory.assets)<>1 THEN RAISE EXCEPTION 'partial write';END IF;
 r:=inventory.import_assist_v1(org,'commit',rows,ARRAY[1],rid,finger);created_id:=(r->'items'->0->>'id')::uuid;
 IF (r->>'created')::int<>1 OR (SELECT count(*) FROM inventory.assets)<>2 OR NOT EXISTS(SELECT 1 FROM inventory.assets WHERE id=created_id AND patrimony='001' AND location_id=room AND revision=2) OR NOT EXISTS(SELECT 1 FROM inventory.asset_movements WHERE asset_id=created_id AND to_location_id=room) THEN RAISE EXCEPTION 'creation and movement %',r;END IF;
 r:=inventory.import_assist_v1(org,'commit',rows,ARRAY[1],rid,finger);IF NOT (r->>'already_recorded')::boolean OR (SELECT count(*) FROM inventory.assets)<>2 THEN RAISE EXCEPTION 'replay duplicate';END IF;
 BEGIN PERFORM inventory.import_assist_v1(org,'commit',rows,ARRAY[8],rid,finger);RAISE EXCEPTION 'replay conflict';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'import_replay_conflict' THEN RAISE;END IF;END;
 BEGIN PERFORM inventory.import_assist_v1(org,'commit',rows,ARRAY[8],rid2,finger);RAISE EXCEPTION 'stale preview';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'import_stale_preview' THEN RAISE;END IF;END;
 plan:=inventory.import_assist_v1(org,'preview',rows,NULL,NULL,NULL);
 r:=inventory.import_assist_v1(org,'commit',rows,ARRAY[8],rid2,plan->>'fingerprint');IF (r->>'created')::int<>1 THEN RAISE EXCEPTION 'second batch';END IF;
 SELECT md5(to_jsonb(a)::text) INTO new_hash FROM inventory.assets a WHERE id=old_id;IF old_hash<>new_hash THEN RAISE EXCEPTION 'existing altered';END IF;
 BEGIN PERFORM * FROM inventory.import_events;RAISE EXCEPTION 'raw audit leak';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','operator',true);
 BEGIN PERFORM inventory.import_assist_v1(org,'preview',rows,NULL,NULL,NULL);RAISE EXCEPTION 'operator access';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','institution_admin',true);PERFORM set_config('inventory.organization_id',other::text,true);
 BEGIN PERFORM inventory.import_assist_v1(org,'preview',rows,NULL,NULL,NULL);RAISE EXCEPTION 'cross tenant';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 plan:=inventory.import_assist_v1(other,'preview',rows,NULL,NULL,NULL);IF plan->'items'->1->>'reason'<>'ready' OR plan->'items'->0->>'reason'<>'invalid_location' THEN RAISE EXCEPTION 'cross tenant leak';END IF;
 PERFORM set_config('inventory.organization_id',org::text,true);PERFORM inventory.import_config_v1(org,false);
 BEGIN PERFORM inventory.import_assist_v1(org,'preview',rows,NULL,NULL,NULL);RAISE EXCEPTION 'disabled preview';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'import_disabled' THEN RAISE;END IF;END;
 BEGIN PERFORM inventory.import_assist_v1(org,'legacy',jsonb_build_array(rows->0),NULL,gen_random_uuid(),NULL);RAISE EXCEPTION 'legacy bypass';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'import_disabled' THEN RAISE;END IF;END;
 IF jsonb_array_length(inventory.import_config_v1(org,NULL)->'history')<>3 THEN RAISE EXCEPTION 'audit history';END IF;
 PERFORM inventory.import_config_v1(org,true);
 BEGIN PERFORM inventory.import_assist_v1(org,'legacy',jsonb_build_array(rows->2),NULL,gen_random_uuid(),NULL);RAISE EXCEPTION 'legacy duplicate bypass';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'import_conflict' THEN RAISE;END IF;END;
END $$;
RESET ROLE;
ROLLBACK;
