\set ON_ERROR_STOP on
CREATE ROLE inventory_app NOLOGIN;
\ir ../db/migrations/001_foundation.sql
\ir ../db/migrations/002_asset_operations.sql
GRANT USAGE ON SCHEMA inventory TO inventory_app;
GRANT ALL ON ALL TABLES IN SCHEMA inventory TO inventory_app;
\ir ../db/migrations/003_runtime_hardening.sql
\ir ../db/migrations/004_operator_guard.sql
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','11111111-1111-4111-8111-111111111111',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','operator',true);
INSERT INTO inventory.assets(organization_id,id,name,category,patrimony) VALUES('11111111-1111-4111-8111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Fixture A','PC','P001');
UPDATE inventory.assets SET name='Fixture A edited',revision=revision+1 WHERE id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
DO $$ BEGIN
 IF (SELECT count(*) FROM inventory.assets)<>1 THEN RAISE EXCEPTION 'tenant A visibility'; END IF;
 BEGIN UPDATE inventory.assets SET status='retired'; RAISE EXCEPTION 'operator retirement allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO inventory.assets(organization_id,name,category,status) VALUES('11111111-1111-4111-8111-111111111111','Retired','PC','retired'); RAISE EXCEPTION 'operator retired insert allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO inventory.assets(organization_id,name,category) VALUES('22222222-2222-4222-8222-222222222222','Cross','PC'); RAISE EXCEPTION 'cross-tenant insert accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN DELETE FROM inventory.assets; RAISE EXCEPTION 'delete allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE inventory.asset_audit SET operation='FORGED'; RAISE EXCEPTION 'audit update allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO inventory.asset_audit(organization_id,asset_id,actor_id,operation,after_data) VALUES('11111111-1111-4111-8111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','FORGED','{}'); RAISE EXCEPTION 'audit insert allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('inventory.actor_role','institution_admin',true);
UPDATE inventory.assets SET status='retired',revision=revision+1;
SELECT set_config('inventory.actor_role','operator',true);
DO $$ BEGIN
 BEGIN UPDATE inventory.assets SET status='available'; RAISE EXCEPTION 'operator reactivation allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE inventory.assets SET name='Modified retired'; RAISE EXCEPTION 'operator retired edit allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('inventory.actor_role','master',true);
UPDATE inventory.assets SET status='available',revision=revision+1;
SELECT set_config('inventory.organization_id','22222222-2222-4222-8222-222222222222',true);
DO $$ BEGIN IF (SELECT count(*) FROM inventory.assets)<>0 THEN RAISE EXCEPTION 'cross-tenant leak'; END IF; END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM inventory.asset_audit)<>4 THEN RAISE EXCEPTION 'audit missing'; END IF; END $$;
ROLLBACK;
