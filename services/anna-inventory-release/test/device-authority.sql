\set ON_ERROR_STOP on
\ir ../db/central/002_device_authority.sql
BEGIN;
GRANT EXECUTE ON FUNCTION anna_inventory_authority.device_org_allowed_v1(uuid,text) TO inventory_authority_fixture;
SET LOCAL ROLE inventory_authority_fixture;
DO $$ BEGIN
 IF NOT anna_inventory_authority.device_org_allowed_v1('22222222-2222-4222-8222-222222222222','portable-windows') THEN RAISE EXCEPTION 'inventory release absent';END IF;
 IF anna_inventory_authority.device_org_allowed_v1('22222222-2222-4222-8222-222222222222','infra-rc8') THEN RAISE EXCEPTION 'missing Infra release accepted';END IF;
 IF anna_inventory_authority.device_org_allowed_v1('44444444-4444-4444-8444-444444444444','portable-windows') THEN RAISE EXCEPTION 'cycle accepted';END IF;
 IF anna_inventory_authority.device_org_allowed_v1('99999999-9999-4999-8999-999999999999','portable-windows') THEN RAISE EXCEPTION 'unknown org';END IF;
END $$;
RESET ROLE;
INSERT INTO public.modules VALUES('ffffffff-ffff-4fff-8fff-ffffffffffff','labmanager','available');
INSERT INTO business.master_effective_institution_modules SELECT id,'ffffffff-ffff-4fff-8fff-ffffffffffff',true FROM public.institutions;
SET LOCAL ROLE inventory_authority_fixture;
DO $$ BEGIN IF NOT anna_inventory_authority.device_org_allowed_v1('22222222-2222-4222-8222-222222222222','infra-rc8') THEN RAISE EXCEPTION 'released Infra denied';END IF;END $$;
RESET ROLE;
UPDATE business.master_effective_institution_modules SET enabled=false WHERE institution_id='11111111-1111-4111-8111-111111111111' AND module_id='ffffffff-ffff-4fff-8fff-ffffffffffff';
SET LOCAL ROLE inventory_authority_fixture;
DO $$ BEGIN IF anna_inventory_authority.device_org_allowed_v1('22222222-2222-4222-8222-222222222222','infra-rc8') THEN RAISE EXCEPTION 'parent revocation ignored';END IF;END $$;
RESET ROLE;
UPDATE public.institutions SET status='inactive' WHERE id='11111111-1111-4111-8111-111111111111';
SET LOCAL ROLE inventory_authority_fixture;
DO $$ BEGIN IF anna_inventory_authority.device_org_allowed_v1('22222222-2222-4222-8222-222222222222','portable-windows') THEN RAISE EXCEPTION 'inactive parent ignored';END IF;END $$;
RESET ROLE;
ROLLBACK;
