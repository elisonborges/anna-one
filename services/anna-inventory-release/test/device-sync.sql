\set ON_ERROR_STOP on
\ir ../db/migrations/009_device_sync.sql
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','11111111-1111-4111-8111-111111111111',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','institution_admin',true);
DO $$
DECLARE org uuid:='11111111-1111-4111-8111-111111111111';other uuid:='22222222-2222-4222-8222-222222222222';asset uuid;pair uuid;h text:=repeat('a',64);h2 text:=repeat('b',64);t timestamptz:=now()-interval '1 minute';r jsonb;before_hash text;after_hash text;second uuid;
BEGIN
 INSERT INTO inventory.assets(organization_id,name,category,serial,patrimony) VALUES(org,'Device fixture','PC','SER-1','DEVICE-1') RETURNING id INTO asset;
 SELECT md5(string_agg(to_jsonb(a)::text,'|' ORDER BY id)) INTO before_hash FROM inventory.assets a;
 PERFORM inventory.save_technical_settings_v1(org,false,true,true);
 BEGIN PERFORM inventory.device_pair_create_v1(org,asset,'portable-windows',h,30);RAISE EXCEPTION 'sync default on';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'sync_disabled' THEN RAISE;END IF;END;
 PERFORM inventory.device_sync_config_v1(org,true);
 PERFORM set_config('inventory.actor_role','operator',true);
 BEGIN PERFORM inventory.device_pair_create_v1(org,asset,'portable-windows',h,30);RAISE EXCEPTION 'operator pair';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.actor_role','institution_admin',true);
 pair:=inventory.device_pair_create_v1(org,asset,'portable-windows',h,30);
 BEGIN PERFORM inventory.device_pair_create_v1(org,asset,'portable-windows',h2,30);RAISE EXCEPTION 'duplicate pair';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'pair_exists' THEN RAISE;END IF;END;
 IF (SELECT count(*) FROM inventory.device_pair_list_v1(org,asset))<>1 THEN RAISE EXCEPTION 'pair not listed';END IF;
 IF NOT EXISTS(SELECT 1 FROM inventory.device_pair_probe_v1(h) WHERE organization_id=org AND source='portable-windows') THEN RAISE EXCEPTION 'probe denied';END IF;
 BEGIN PERFORM * FROM inventory.device_pairs;RAISE EXCEPTION 'token hash table readable';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM inventory.device_report_v1(h,'portable-windows',t,'{"serial":"OTHER"}');RAISE EXCEPTION 'wrong serial';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'serial_mismatch' THEN RAISE;END IF;END;
 r:=inventory.device_report_v1(h,'portable-windows',t,'{"serial":"SER-1","ramGiB":8}');IF r->>'status'<>'recorded' THEN RAISE EXCEPTION 'not recorded';END IF;
 r:=inventory.device_report_v1(h,'portable-windows',t,'{"serial":"SER-1","ramGiB":8}');IF r->>'status'<>'already_recorded' THEN RAISE EXCEPTION 'replay not recognized';END IF;
 BEGIN PERFORM inventory.device_report_v1(h,'portable-windows',t+interval '1 second','{"serial":"SER-1","ramGiB":8}');RAISE EXCEPTION 'rate limit absent';EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM<>'sync_rate_limit' THEN RAISE;END IF;END;
 BEGIN PERFORM inventory.device_report_v1(h,'infra-rc8',t,'{"programCount":5}');RAISE EXCEPTION 'wrong source';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF (SELECT count(*) FROM inventory.technical_reports WHERE device_pair_id=pair)<>1 THEN RAISE EXCEPTION 'provenance missing';END IF;
 PERFORM set_config('inventory.organization_id',other::text,true);
 BEGIN PERFORM inventory.device_pair_revoke_v1(org,asset,pair);RAISE EXCEPTION 'cross org revoke';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 IF EXISTS(SELECT 1 FROM inventory.technical_reports) THEN RAISE EXCEPTION 'cross org report leak';END IF;
 PERFORM set_config('inventory.organization_id',org::text,true);
 PERFORM inventory.device_sync_config_v1(org,false);
 IF EXISTS(SELECT 1 FROM inventory.device_pair_probe_v1(h)) THEN RAISE EXCEPTION 'suspension ignored';END IF;
 BEGIN PERFORM inventory.device_report_v1(h,'portable-windows',t,'{"serial":"SER-1","ramGiB":8}');RAISE EXCEPTION 'suspension bypass';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM inventory.device_sync_config_v1(org,true);PERFORM inventory.device_pair_revoke_v1(org,asset,pair);
 IF EXISTS(SELECT 1 FROM inventory.device_pair_probe_v1(h)) THEN RAISE EXCEPTION 'revocation ignored';END IF;
 second:=inventory.device_pair_create_v1(org,asset,'infra-rc8',h2,7);
 PERFORM inventory.device_report_v1(h2,'infra-rc8',t,'{"programCount":5,"freeDiskGiB":20}');
 PERFORM inventory.save_technical_settings_v1(org,false,true,false);
 IF EXISTS(SELECT 1 FROM inventory.device_pair_probe_v1(h2)) THEN RAISE EXCEPTION 'source revocation ignored';END IF;
 IF (SELECT count(*) FROM inventory.technical_reports WHERE asset_id=asset)<>2 THEN RAISE EXCEPTION 'history lost';END IF;
 SELECT md5(string_agg(to_jsonb(a)::text,'|' ORDER BY id)) INTO after_hash FROM inventory.assets a;IF before_hash<>after_hash THEN RAISE EXCEPTION 'asset changed';END IF;
END $$;
RESET ROLE;
-- Owner-only fixture changes model elapsed time and an asset retired after pairing.
UPDATE inventory.device_pairs SET expires_at=now()-interval '1 second' WHERE token_hash=repeat('b',64);
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.actor_role','institution_admin',true);
DO $$ BEGIN
 PERFORM inventory.save_technical_settings_v1('11111111-1111-4111-8111-111111111111',false,true,true);
 IF EXISTS(SELECT 1 FROM inventory.device_pair_probe_v1(repeat('b',64))) THEN RAISE EXCEPTION 'expired credential accepted';END IF;
END $$;
RESET ROLE;
UPDATE inventory.device_pairs SET expires_at=now()+interval '7 days' WHERE token_hash=repeat('b',64);
UPDATE inventory.assets SET status='retired' WHERE patrimony='DEVICE-1';
SET LOCAL ROLE inventory_app;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM inventory.device_pair_probe_v1(repeat('b',64))) THEN RAISE EXCEPTION 'retired asset accepted';END IF;
END $$;
RESET ROLE;
ROLLBACK;
