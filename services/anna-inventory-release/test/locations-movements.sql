\set ON_ERROR_STOP on
-- Execute after database-isolation.sql
\ir ../db/migrations/005_locations_movements.sql
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','11111111-1111-4111-8111-111111111111',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','institution_admin',true);
DO $$
DECLARE root inventory.locations%ROWTYPE; room inventory.locations%ROWTYPE; depo inventory.locations%ROWTYPE; disabled inventory.locations%ROWTYPE; second inventory.locations%ROWTYPE; m inventory.asset_movements%ROWTYPE; aid uuid:='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; org uuid:='11111111-1111-4111-8111-111111111111'; other uuid:='22222222-2222-4222-8222-222222222222';
BEGIN
 SELECT * INTO root FROM inventory.create_location_v1(org,'CAMPUS','Campus','campus',NULL);
 SELECT * INTO room FROM inventory.create_location_v1(org,'LAB-01','Laboratório','room',root.id);
 SELECT * INTO depo FROM inventory.create_location_v1(org,'DEP','Depósito','storage',root.id);
 IF room.path<>'Campus / Laboratório' OR room.depth<>2 THEN RAISE EXCEPTION 'wrong hierarchy';END IF;
 BEGIN PERFORM inventory.create_location_v1(org,'lab-01','Dup','room',NULL);RAISE EXCEPTION 'duplicate accepted';EXCEPTION WHEN unique_violation THEN NULL;END;
 BEGIN PERFORM inventory.set_location_active_v1(org,root.id,false);RAISE EXCEPTION 'parent archived';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'location_in_use' THEN RAISE;END IF;END;
 SELECT * INTO disabled FROM inventory.create_location_v1(org,'INAT','Inativo','other',NULL);
 PERFORM inventory.set_location_active_v1(org,disabled.id,false);
 BEGIN PERFORM inventory.create_location_v1(org,'CHILD','Filho','room',disabled.id);RAISE EXCEPTION 'inactive parent accepted';EXCEPTION WHEN no_data_found THEN NULL;END;
 INSERT INTO inventory.assets(organization_id,id,name,category,location,patrimony) VALUES(org,aid,'Computador fictício','PC','Local legado','P-001');
 PERFORM set_config('inventory.actor_role','operator',true);
 BEGIN PERFORM inventory.create_location_v1(org,'BLOCK','Bloqueado','room',NULL);RAISE EXCEPTION 'operator create location';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN UPDATE inventory.assets SET location='Fraude' WHERE id=aid;RAISE EXCEPTION 'direct location update accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN UPDATE inventory.assets SET location_id=room.id WHERE id=aid;RAISE EXCEPTION 'direct location id update accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 SELECT * INTO m FROM inventory.move_asset_v1(org,aid,room.id,1,'Primeira atribuição');
 IF m.from_label<>'Local legado' OR m.from_location_id IS NOT NULL OR m.to_label<>room.path OR m.revision_after<>2 OR m.actor_role<>'operator' THEN RAISE EXCEPTION 'first movement incorrect';END IF;
 BEGIN PERFORM inventory.move_asset_v1(org,aid,depo.id,1,'Revisão obsoleta');RAISE EXCEPTION 'stale accepted';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'stale_revision' THEN RAISE;END IF;END;
 BEGIN PERFORM inventory.move_asset_v1(org,aid,room.id,2,'Mesmo destino');RAISE EXCEPTION 'same accepted';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'same_destination' THEN RAISE;END IF;END;
 BEGIN PERFORM inventory.move_asset_v1(org,aid,disabled.id,2,'Destino inativo');RAISE EXCEPTION 'inactive accepted';EXCEPTION WHEN no_data_found THEN NULL;END;
 PERFORM set_config('inventory.actor_role','institution_admin',true);
 BEGIN PERFORM inventory.set_location_active_v1(org,room.id,false);RAISE EXCEPTION 'occupied archived';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'location_in_use' THEN RAISE;END IF;END;
 PERFORM set_config('inventory.actor_role','operator',true);
 SELECT * INTO m FROM inventory.move_asset_v1(org,aid,depo.id,2,'Transferência interna');
 IF m.from_location_id<>room.id OR m.to_location_id<>depo.id OR m.revision_after<>3 THEN RAISE EXCEPTION 'transfer incorrect';END IF;
 IF (SELECT location FROM inventory.assets WHERE id=aid)<>depo.path OR (SELECT count(*) FROM inventory.asset_movements WHERE asset_id=aid)<>2 THEN RAISE EXCEPTION 'history or current position wrong';END IF;
 BEGIN UPDATE inventory.asset_movements SET reason='Falsificado';RAISE EXCEPTION 'history mutable';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN DELETE FROM inventory.asset_movements;RAISE EXCEPTION 'history delete allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','viewer',true);
 BEGIN PERFORM inventory.move_asset_v1(org,aid,room.id,3,'Consulta não movimenta');RAISE EXCEPTION 'viewer moved';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','institution_admin',true);
 PERFORM inventory.set_location_active_v1(org,room.id,false);
 UPDATE inventory.assets SET status='retired',revision=revision+1 WHERE id=aid;
 BEGIN PERFORM inventory.move_asset_v1(org,aid,root.id,4,'Ativo baixado');RAISE EXCEPTION 'retired moved';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'retired_asset' THEN RAISE;END IF;END;
 PERFORM set_config('inventory.organization_id',other::text,true);
 SELECT * INTO second FROM inventory.create_location_v1(other,'LAB-01','Outra organização','room',NULL);
 IF EXISTS(SELECT 1 FROM inventory.asset_movements) OR (SELECT count(*) FROM inventory.locations)<>1 THEN RAISE EXCEPTION 'other tenant leak';END IF;
 BEGIN PERFORM inventory.move_asset_v1(org,aid,second.id,4,'Tentativa entre organizações');RAISE EXCEPTION 'cross tenant caller accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.organization_id',org::text,true);
 BEGIN PERFORM inventory.move_asset_v1(org,aid,second.id,4,'Outro destino');RAISE EXCEPTION 'cross tenant destination accepted';EXCEPTION WHEN no_data_found THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM inventory.asset_movements)<>2 OR (SELECT count(*) FROM inventory.asset_audit)<>4 THEN RAISE EXCEPTION 'audit count wrong';END IF;END $$;
ROLLBACK;
