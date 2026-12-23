\set ON_ERROR_STOP on
\ir ../db/migrations/016_retirement_security.sql
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','55555555-5555-4555-8555-555555555555',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','institution_admin',true);
DO $$
DECLARE org uuid:='55555555-5555-4555-8555-555555555555';a uuid;p uuid;code text;h text:=repeat('d',64);r jsonb;
BEGIN
 INSERT INTO inventory.assets(organization_id,name,category,patrimony) VALUES(org,'Baixa segura','PC','RET-1') RETURNING id INTO a;
 SELECT l.code INTO code FROM inventory.asset_labels l WHERE asset_id=a;
 PERFORM inventory.save_technical_settings_v1(org,false,true,false);PERFORM inventory.device_sync_config_v1(org,true);
 p:=inventory.device_pair_create_v1(org,a,'portable-windows',h,30);
 PERFORM inventory.network_config_v1(org,true,true,30,20);PERFORM inventory.network_profile_v1(org,a,0,'printer','192.168.3.10','',true,true,'Aprovação');
 BEGIN UPDATE inventory.assets SET status='retired',revision=revision+1 WHERE id=a;RAISE EXCEPTION 'credential survived retirement';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'retirement_pair_open' THEN RAISE;END IF;END;
 PERFORM inventory.device_sync_config_v1(org,false);PERFORM inventory.device_pair_revoke_v1(org,a,p);
 BEGIN UPDATE inventory.assets SET status='retired',revision=revision+1 WHERE id=a;RAISE EXCEPTION 'network profile survived retirement';EXCEPTION WHEN check_violation THEN IF SQLERRM<>'retirement_network_active' THEN RAISE;END IF;END;
 PERFORM inventory.network_config_v1(org,false,false,30,20);
 BEGIN PERFORM inventory.network_profile_v1(org,a,1,'printer','192.168.3.11','',false,false,'Troca sem permissão');RAISE EXCEPTION 'disabled edit accepted';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'network_disabled' THEN RAISE;END IF;END;
 PERFORM inventory.network_profile_v1(org,a,1,'printer','192.168.3.10','',false,false,'Revogação segura');
 UPDATE inventory.assets SET status='retired',revision=revision+1 WHERE id=a;
 UPDATE inventory.assets SET status='available',revision=revision+1 WHERE id=a;
 PERFORM inventory.device_sync_config_v1(org,true);PERFORM inventory.network_config_v1(org,true,true,30,20);
 IF EXISTS(SELECT 1 FROM inventory.device_pair_probe_v1(h)) THEN RAISE EXCEPTION 'revoked credential revived';END IF;
 r:=inventory.network_detail_v1(org,a,0);IF (r->'profile'->>'active')::boolean OR (r->'profile'->>'snmp_allowed')::boolean THEN RAISE EXCEPTION 'network authorization revived';END IF;
 IF (SELECT l.code FROM inventory.asset_labels l WHERE asset_id=a)<>code OR (SELECT status FROM inventory.assets WHERE id=a)<>'available' THEN RAISE EXCEPTION 'asset history/change incorrect';END IF;
END $$;
RESET ROLE;
ROLLBACK;
