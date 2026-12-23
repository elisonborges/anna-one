\set ON_ERROR_STOP on
-- Execute after asset-labels.sql; former fixtures are isolated, no real data.
\ir ../db/migrations/007_physical_checks.sql
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','11111111-1111-4111-8111-111111111111',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','institution_admin',true);
DO $$
DECLARE org uuid:='11111111-1111-4111-8111-111111111111';other uuid:='22222222-2222-4222-8222-222222222222';camp uuid;room uuid;depot uuid;checkid uuid; a1 uuid:='11111111-1111-4111-8111-111111111101';a2 uuid:='11111111-1111-4111-8111-111111111102';a3 uuid:='11111111-1111-4111-8111-111111111103';a4 uuid:='11111111-1111-4111-8111-111111111104';c1 text;c2 text;c3 text;c4 text;obs inventory.physical_observations%ROWTYPE;before_hash text;after_hash text;
BEGIN
 SELECT id INTO camp FROM inventory.create_location_v1(org,'AUD-CAMP','Campus auditoria','campus',NULL);
 SELECT id INTO room FROM inventory.create_location_v1(org,'AUD-LAB','Laboratório','room',camp);
 SELECT id INTO depot FROM inventory.create_location_v1(org,'AUD-DEP','Depósito externo ao escopo','storage',NULL);
 INSERT INTO inventory.assets(organization_id,id,name,category,patrimony) VALUES(org,a1,'Teste A','PC','A1'),(org,a2,'Teste B','PC','A2'),(org,a3,'Teste C','PC','A3'),(org,a4,'Teste D','PC','A4');
 PERFORM inventory.move_asset_v1(org,a1,room,1,'Fixture');PERFORM inventory.move_asset_v1(org,a2,room,1,'Fixture');PERFORM inventory.move_asset_v1(org,a3,room,1,'Fixture');PERFORM inventory.move_asset_v1(org,a4,depot,1,'Fixture');
 SELECT code INTO c1 FROM inventory.asset_labels WHERE asset_id=a1;SELECT code INTO c2 FROM inventory.asset_labels WHERE asset_id=a2;SELECT code INTO c3 FROM inventory.asset_labels WHERE asset_id=a3;SELECT code INTO c4 FROM inventory.asset_labels WHERE asset_id=a4;
 SELECT md5(string_agg(to_jsonb(a)::text,'|' ORDER BY id)) INTO before_hash FROM inventory.assets a;
 SELECT id INTO checkid FROM inventory.create_physical_check_v1(org,'Conferência teste',camp);
 IF (SELECT expected_count FROM inventory.physical_checks WHERE id=checkid)<>3 THEN RAISE EXCEPTION 'snapshot scope incorrect';END IF;
 BEGIN PERFORM inventory.create_physical_check_v1(org,'Duplicado',camp);RAISE EXCEPTION 'second open allowed';EXCEPTION WHEN unique_violation THEN NULL;END;
 PERFORM set_config('inventory.actor_role','operator',true);
 BEGIN PERFORM inventory.create_physical_check_v1(org,'Operator cannot',NULL);RAISE EXCEPTION 'operator created check';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 SELECT * INTO obs FROM inventory.record_physical_observation_v1(org,checkid,c1,room,'ok','',NULL,NULL);
 IF obs.finding<>'confirmed' THEN RAISE EXCEPTION 'confirmed wrong';END IF;
 SELECT * INTO obs FROM inventory.record_physical_observation_v1(org,checkid,c2,depot,'damaged','Avaria',NULL,NULL);
 IF obs.finding<>'location_mismatch' THEN RAISE EXCEPTION 'mismatch wrong';END IF;
 SELECT * INTO obs FROM inventory.record_physical_observation_v1(org,checkid,c4,room,'not_assessed','',NULL,NULL);
 IF obs.finding<>'unexpected_asset' THEN RAISE EXCEPTION 'unexpected wrong';END IF;
 SELECT * INTO obs FROM inventory.record_physical_observation_v1(org,checkid,'INV-0000-0000-0000',room,'not_assessed','Sem cadastro',NULL,NULL);
 IF obs.finding<>'unrecognized' OR obs.asset_id IS NOT NULL THEN RAISE EXCEPTION 'unknown leaked';END IF;
 BEGIN PERFORM inventory.record_physical_observation_v1(org,checkid,c1,room,'ok','',NULL,NULL);RAISE EXCEPTION 'duplicate accepted';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'duplicate_scan' THEN RAISE;END IF;END;
 BEGIN PERFORM inventory.record_physical_observation_v1(org,checkid,c2,room,'ok','',1,'Corrigir');RAISE EXCEPTION 'operator correction accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM inventory.close_physical_check_v1(org,checkid,'Encerrar');RAISE EXCEPTION 'operator closed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','institution_admin',true);
 SELECT * INTO obs FROM inventory.record_physical_observation_v1(org,checkid,c2,room,'damaged','Avaria',1,'Local corrigido');
 IF obs.finding<>'confirmed' OR obs.revision<>2 OR (SELECT count(*) FROM inventory.physical_observations WHERE check_id=checkid AND code=c2)<>2 THEN RAISE EXCEPTION 'correction missing';END IF;
 IF (SELECT count(*) FROM inventory.physical_report_v1(org,checkid))<>5 OR (SELECT count(*) FROM inventory.physical_report_v1(org,checkid) WHERE finding='confirmed')<>2 OR (SELECT count(*) FROM inventory.physical_report_v1(org,checkid) WHERE finding='pending')<>1 THEN RAISE EXCEPTION 'report wrong';END IF;
 PERFORM inventory.close_physical_check_v1(org,checkid,'Encerrado com pendências documentadas');
 IF (SELECT count(*) FROM inventory.physical_report_v1(org,checkid) WHERE finding='not_found')<>1 THEN RAISE EXCEPTION 'missing classification wrong';END IF;
 BEGIN PERFORM inventory.record_physical_observation_v1(org,checkid,c3,room,'ok','',NULL,NULL);RAISE EXCEPTION 'closed mutable';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'check_closed' THEN RAISE;END IF;END;
 BEGIN UPDATE inventory.physical_observations SET note='Falsificado';RAISE EXCEPTION 'direct audit modification';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 SELECT md5(string_agg(to_jsonb(a)::text,'|' ORDER BY id)) INTO after_hash FROM inventory.assets a;
 IF before_hash<>after_hash THEN RAISE EXCEPTION 'asset data changed by check';END IF;
 PERFORM set_config('inventory.organization_id',other::text,true);
 IF EXISTS(SELECT 1 FROM inventory.physical_checks) OR EXISTS(SELECT 1 FROM inventory.physical_observations) OR EXISTS(SELECT 1 FROM inventory.physical_report_v1(org,checkid)) THEN RAISE EXCEPTION 'tenant leak';END IF;
 BEGIN PERFORM inventory.record_physical_observation_v1(org,checkid,c1,NULL,'ok','',NULL,NULL);RAISE EXCEPTION 'cross org mutation';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
ROLLBACK;
