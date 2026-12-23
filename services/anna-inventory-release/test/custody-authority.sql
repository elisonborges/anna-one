\set ON_ERROR_STOP on
ALTER TABLE neon_auth."user" ADD COLUMN name text;
\ir ../db/central/003_custody_authority.sql
BEGIN;
UPDATE neon_auth."user" SET name='Pessoa '||left(id::text,8);
UPDATE public.memberships SET active=true;
UPDATE public.user_module_permissions SET enabled=true;
GRANT EXECUTE ON FUNCTION anna_inventory_authority.custody_candidates_v1(uuid,uuid,text) TO inventory_authority_fixture;
SET LOCAL ROLE inventory_authority_fixture;
DO $$ BEGIN
 IF (SELECT count(*) FROM anna_inventory_authority.custody_candidates_v1('22222222-2222-4222-8222-222222222222',NULL,'Pessoa'))<>2 THEN RAISE EXCEPTION 'eligible candidates';END IF;
 IF (SELECT count(*) FROM anna_inventory_authority.custody_candidates_v1('11111111-1111-4111-8111-111111111111',NULL,'Pessoa'))<>1 THEN RAISE EXCEPTION 'unverified/banned leaked';END IF;
 IF EXISTS(SELECT 1 FROM anna_inventory_authority.custody_candidates_v1('11111111-1111-4111-8111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','')) THEN RAISE EXCEPTION 'cross org';END IF;
 IF EXISTS(SELECT 1 FROM anna_inventory_authority.custody_candidates_v1('22222222-2222-4222-8222-222222222222',NULL,'P')) THEN RAISE EXCEPTION 'unbounded search';END IF;
END $$;
RESET ROLE;
UPDATE public.user_module_permissions SET enabled=false WHERE user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
SET LOCAL ROLE inventory_authority_fixture;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM anna_inventory_authority.custody_candidates_v1('22222222-2222-4222-8222-222222222222','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','')) THEN RAISE EXCEPTION 'revocation';END IF;END $$;
RESET ROLE;
ROLLBACK;
