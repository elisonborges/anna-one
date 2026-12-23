\set ON_ERROR_STOP on
-- Execute after locations-movements.sql. Populate a synthetic pre-migration asset.
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','11111111-1111-4111-8111-111111111111',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','institution_admin',true);
INSERT INTO inventory.assets(organization_id,id,name,category,location,patrimony) VALUES('11111111-1111-4111-8111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Ativo legado','PC','Laboratório anterior','LEG-1');
COMMIT;
CREATE TEMP TABLE fixture_pre_label AS SELECT to_jsonb(a) data,(SELECT count(*) FROM inventory.asset_audit) audits FROM inventory.assets a;
\ir ../db/migrations/006_asset_labels.sql
DO $$ BEGIN
 IF (SELECT count(*) FROM inventory.asset_labels WHERE source='migration')<>1 THEN RAISE EXCEPTION 'legacy missing label';END IF;
 IF (SELECT data FROM fixture_pre_label) IS DISTINCT FROM (SELECT to_jsonb(a) FROM inventory.assets a) OR (SELECT audits FROM fixture_pre_label)<>(SELECT count(*) FROM inventory.asset_audit) THEN RAISE EXCEPTION 'legacy asset or audit changed';END IF;
END $$;
BEGIN;
SET LOCAL ROLE inventory_app;
SELECT set_config('inventory.organization_id','11111111-1111-4111-8111-111111111111',true),set_config('inventory.actor_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true),set_config('inventory.actor_role','operator',true);
DO $$
DECLARE oldcode text; newcode text; dest uuid; org uuid:='11111111-1111-4111-8111-111111111111'; other uuid:='22222222-2222-4222-8222-222222222222'; oldid uuid:='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; newid uuid:='cccccccc-cccc-4ccc-8ccc-cccccccccccc'; otherid uuid:='dddddddd-dddd-4ddd-8ddd-dddddddddddd'; othercode text;
BEGIN
 SELECT code INTO oldcode FROM inventory.asset_labels WHERE asset_id=oldid;
 IF oldcode !~ '^INV-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$' THEN RAISE EXCEPTION 'invalid code';END IF;
 INSERT INTO inventory.assets(organization_id,id,name,category) VALUES(org,newid,'Novo ativo','PC');
 SELECT code INTO newcode FROM inventory.asset_labels WHERE asset_id=newid;
 IF newcode IS NULL OR newcode=oldcode THEN RAISE EXCEPTION 'new asset label missing/duplicate';END IF;
 UPDATE inventory.assets SET name='Novo nome',revision=revision+1 WHERE id=newid;
 IF (SELECT code FROM inventory.asset_labels WHERE asset_id=newid)<>newcode THEN RAISE EXCEPTION 'code changed after edit';END IF;
 PERFORM set_config('inventory.actor_role','institution_admin',true);
 SELECT id INTO dest FROM inventory.create_location_v1(org,'LABEL-ROOM','Sala teste','room',NULL);
 PERFORM inventory.move_asset_v1(org,newid,dest,2,'Mudança de sala');
 IF (SELECT code FROM inventory.asset_labels WHERE asset_id=newid)<>newcode THEN RAISE EXCEPTION 'code changed after movement';END IF;
 IF NOT EXISTS(SELECT 1 FROM inventory.lookup_label_v1(oldcode,ARRAY[org]) WHERE asset_id=oldid AND organization_id=org) THEN RAISE EXCEPTION 'authorized code not found';END IF;
 IF EXISTS(SELECT 1 FROM inventory.lookup_label_v1(oldcode,ARRAY[other])) THEN RAISE EXCEPTION 'unauthorized code exposed';END IF;
 IF current_setting('inventory.organization_id',true)<>org::text THEN RAISE EXCEPTION 'scope not restored';END IF;
 BEGIN UPDATE inventory.asset_labels SET code='INV-0000-0000-0000';RAISE EXCEPTION 'label mutable';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN DELETE FROM inventory.asset_labels;RAISE EXCEPTION 'label delete allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM inventory.ensure_asset_label_v1(org,newid,NULL,'migration');RAISE EXCEPTION 'internal helper exposed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('inventory.organization_id',other::text,true);
 IF EXISTS(SELECT 1 FROM inventory.asset_labels WHERE asset_id=newid) THEN RAISE EXCEPTION 'RLS leak';END IF;
 INSERT INTO inventory.assets(organization_id,id,name,category) VALUES(other,otherid,'Outra escola','PC');
 SELECT code INTO othercode FROM inventory.asset_labels WHERE asset_id=otherid;
 IF othercode IS NULL OR othercode=newcode OR othercode=oldcode THEN RAISE EXCEPTION 'global code duplicate';END IF;
 IF NOT EXISTS(SELECT 1 FROM inventory.lookup_label_v1(othercode,ARRAY[org,other]) WHERE asset_id=otherid AND organization_id=other) THEN RAISE EXCEPTION 'multi-scope lookup failed';END IF;
 IF EXISTS(SELECT 1 FROM inventory.lookup_label_v1(othercode,ARRAY[org])) THEN RAISE EXCEPTION 'other school code leaked';END IF;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT count(*) FROM inventory.asset_labels)<>3 OR (SELECT count(DISTINCT code) FROM inventory.asset_labels)<>3 THEN RAISE EXCEPTION 'label uniqueness';END IF;END $$;
ROLLBACK;
