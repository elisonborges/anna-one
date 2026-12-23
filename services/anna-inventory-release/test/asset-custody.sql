\set ON_ERROR_STOP on
\ir ../db/migrations/012_asset_custody.sql
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','55555555-5555-4555-8555-555555555555',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','institution_admin',true);
DO $$
DECLARE org uuid:='55555555-5555-4555-8555-555555555555';other uuid:='66666666-6666-4666-8666-666666666666';recipient uuid:='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; a uuid;c uuid;c2 uuid;r jsonb;before_hash text;after_hash text;
BEGIN
 INSERT INTO inventory.assets(organization_id,name,category,patrimony) VALUES(org,'Notebook fictício','PC','CU-1') RETURNING id INTO a;
 SELECT md5(to_jsonb(x)::text) INTO before_hash FROM inventory.assets x WHERE id=a;
 BEGIN PERFORM inventory.custody_open_v1(org,a,recipient,'Destinatário',NULL,'Bom','Aula');RAISE EXCEPTION 'enabled default';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'custody_disabled' THEN RAISE;END IF;END;
 PERFORM inventory.custody_config_v1(org,true);
 c:=(inventory.custody_open_v1(org,a,recipient,'Destinatário',current_date+2,'Bom','Aula')->>'id')::uuid;
 BEGIN PERFORM inventory.custody_open_v1(org,a,recipient,'Outro',NULL,'Bom','Aula');RAISE EXCEPTION 'duplicate';EXCEPTION WHEN unique_violation THEN NULL;END;
 BEGIN PERFORM inventory.custody_transition_v1(org,c,1,'accept','');RAISE EXCEPTION 'admin impersonates';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'custody_not_found' THEN RAISE;END IF;END;
 BEGIN UPDATE inventory.assets SET status='retired',revision=revision+1 WHERE id=a;RAISE EXCEPTION 'retirement blocked failed';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'custody_open' THEN RAISE;END IF;END;
 BEGIN PERFORM * FROM inventory.asset_custodies;RAISE EXCEPTION 'raw table leak';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM * FROM inventory.custody_audit;RAISE EXCEPTION 'raw audit leak';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','viewer',true);
 IF jsonb_array_length(inventory.custody_list_v1(org,NULL,'all',0)->'items')<>0 THEN RAISE EXCEPTION 'unrelated viewer leak';END IF;
 PERFORM set_config('inventory.actor_id',recipient::text,true);
 r:=inventory.custody_list_v1(org,NULL,'all',0);IF jsonb_array_length(r->'items')<>1 OR NOT (r->'items'->0->>'mine')::boolean OR r->'items'->0 ? 'recipient_id' THEN RAISE EXCEPTION 'own privacy';END IF;
 PERFORM inventory.custody_transition_v1(org,c,1,'accept','');
 BEGIN PERFORM inventory.custody_transition_v1(org,c,1,'accept','');RAISE EXCEPTION 'replay';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'stale_revision' THEN RAISE;END IF;END;
 BEGIN PERFORM inventory.custody_transition_v1(org,c,2,'return','Bom');RAISE EXCEPTION 'viewer return';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','institution_admin',true);
 PERFORM set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
 PERFORM inventory.custody_config_v1(org,false);
 PERFORM inventory.custody_transition_v1(org,c,2,'return','Bom, conferido');
 IF (inventory.custody_list_v1(org,NULL,'returned',0)->'summary'->>'returned')::int<>1 THEN RAISE EXCEPTION 'return not visible';END IF;
 PERFORM inventory.custody_config_v1(org,true);
 c2:=(inventory.custody_open_v1(org,a,recipient,'Destinatário',NULL,'Bom','Aula')->>'id')::uuid;
 PERFORM inventory.custody_transition_v1(org,c2,1,'cancel','Entrega não ocorreu');
 IF jsonb_array_length(inventory.custody_list_v1(org,a,'all',0)->'items')<>2 THEN RAISE EXCEPTION 'history missing';END IF;
 SELECT md5(to_jsonb(x)::text) INTO after_hash FROM inventory.assets x WHERE id=a;IF before_hash<>after_hash THEN RAISE EXCEPTION 'asset altered';END IF;
 PERFORM set_config('inventory.organization_id',other::text,true);
 IF jsonb_array_length(inventory.custody_list_v1(other,NULL,'all',0)->'items')<>0 THEN RAISE EXCEPTION 'cross org';END IF;
 BEGIN PERFORM inventory.custody_list_v1(org,NULL,'all',0);RAISE EXCEPTION 'scope';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM inventory.custody_audit)<>8 THEN RAISE EXCEPTION 'audit count';END IF;END $$;
ROLLBACK;
