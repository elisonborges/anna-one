\set ON_ERROR_STOP on
CREATE SCHEMA neon_auth;
CREATE SCHEMA business;
CREATE TABLE neon_auth."user"(id uuid PRIMARY KEY,"emailVerified" boolean,banned boolean);
CREATE TABLE public.institutions(id uuid PRIMARY KEY,name text,status text,parent_institution_id uuid);
CREATE TABLE public.memberships(institution_id uuid,user_id uuid,role text,active boolean);
CREATE TABLE public.modules(id uuid PRIMARY KEY,code text,status text);
CREATE TABLE public.user_module_permissions(institution_id uuid,user_id uuid,module_id uuid,enabled boolean);
CREATE TABLE business.master_effective_institution_modules(institution_id uuid,module_id uuid,enabled boolean);
\ir ../db/central/001_inventory_authority.sql
CREATE ROLE inventory_authority_fixture NOLOGIN;
GRANT USAGE ON SCHEMA anna_inventory_authority TO inventory_authority_fixture;
GRANT EXECUTE ON FUNCTION anna_inventory_authority.context_v1(uuid,uuid) TO inventory_authority_fixture;
INSERT INTO public.modules VALUES ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','inventario','available');
INSERT INTO public.institutions VALUES
('11111111-1111-4111-8111-111111111111','A','active',NULL),
('22222222-2222-4222-8222-222222222222','B','active','11111111-1111-4111-8111-111111111111'),
('33333333-3333-4333-8333-333333333333','C','active',NULL),
('44444444-4444-4444-8444-444444444444','D','active','44444444-4444-4444-8444-444444444444');
INSERT INTO neon_auth."user" VALUES
('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true,false),
('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true,false),
('cccccccc-cccc-4ccc-8ccc-cccccccccccc',false,false),
('dddddddd-dddd-4ddd-8ddd-dddddddddddd',true,true);
INSERT INTO public.memberships VALUES
('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','institution_admin',true),
('22222222-2222-4222-8222-222222222222','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','technician',true),
('33333333-3333-4333-8333-333333333333','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','manager',true),
('44444444-4444-4444-8444-444444444444','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','manager',true),
('22222222-2222-4222-8222-222222222222','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','teacher',true),
('11111111-1111-4111-8111-111111111111','cccccccc-cccc-4ccc-8ccc-cccccccccccc','institution_admin',true),
('11111111-1111-4111-8111-111111111111','dddddddd-dddd-4ddd-8ddd-dddddddddddd','institution_admin',true);
INSERT INTO public.user_module_permissions SELECT institution_id,user_id,'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',true FROM public.memberships WHERE institution_id<>'33333333-3333-4333-8333-333333333333';
INSERT INTO business.master_effective_institution_modules SELECT id,'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',true FROM public.institutions;
SET ROLE inventory_authority_fixture;
DO $$ BEGIN
 IF (SELECT count(*) FROM anna_inventory_authority.context_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL))<>2 THEN RAISE EXCEPTION 'wrong authorized count';END IF;
 IF NOT EXISTS(SELECT 1 FROM anna_inventory_authority.context_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111') WHERE role='institution_admin' AND can_write AND can_admin) THEN RAISE EXCEPTION 'admin missing';END IF;
 IF NOT EXISTS(SELECT 1 FROM anna_inventory_authority.context_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222') WHERE role='operator' AND can_write AND NOT can_admin) THEN RAISE EXCEPTION 'operator wrong';END IF;
 IF NOT EXISTS(SELECT 1 FROM anna_inventory_authority.context_v1('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',NULL) WHERE role='viewer' AND NOT can_write AND NOT can_admin) THEN RAISE EXCEPTION 'viewer wrong';END IF;
 IF EXISTS(SELECT 1 FROM anna_inventory_authority.context_v1('cccccccc-cccc-4ccc-8ccc-cccccccccccc',NULL)) OR EXISTS(SELECT 1 FROM anna_inventory_authority.context_v1('dddddddd-dddd-4ddd-8ddd-dddddddddddd',NULL)) THEN RAISE EXCEPTION 'invalid identity accepted';END IF;
 BEGIN PERFORM * FROM public.user_module_permissions;RAISE EXCEPTION 'raw table readable';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
END $$;
RESET ROLE;
UPDATE business.master_effective_institution_modules SET enabled=false WHERE institution_id='11111111-1111-4111-8111-111111111111';
SET ROLE inventory_authority_fixture;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM anna_inventory_authority.context_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL)) THEN RAISE EXCEPTION 'parent disabled not enforced';END IF;END $$;
RESET ROLE;
UPDATE business.master_effective_institution_modules SET enabled=true;
UPDATE public.user_module_permissions SET enabled=false WHERE institution_id='22222222-2222-4222-8222-222222222222';
SET ROLE inventory_authority_fixture;
DO $$ BEGIN IF (SELECT count(*) FROM anna_inventory_authority.context_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL))<>1 THEN RAISE EXCEPTION 'revocation not enforced';END IF;END $$;
RESET ROLE;
UPDATE public.memberships SET active=false WHERE institution_id='11111111-1111-4111-8111-111111111111';
SET ROLE inventory_authority_fixture;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM anna_inventory_authority.context_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL)) THEN RAISE EXCEPTION 'suspended member accepted';END IF;END $$;
RESET ROLE;
