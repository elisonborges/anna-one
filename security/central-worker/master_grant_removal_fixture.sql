\set ON_ERROR_STOP on
\ir master_verified_fixture.sql
\ir 004_master_grant_removal_guard.sql
DO $$BEGIN
 IF (SELECT count(*) FROM public.platform_admins)<>4 THEN RAISE EXCEPTION 'grants changed during migration'; END IF;
 IF has_table_privilege('anna_central_runtime','public.master_grant_removal_mutex_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'mutex exposed'; END IF;
 IF has_function_privilege('anna_central_runtime','public.master_grant_removal_guard_v1()','EXECUTE') THEN RAISE EXCEPTION 'guard exposed'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.master_grant_removal_guard_v1()'::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'public execute'; END IF;
END$$;
SET ROLE anna_central_runtime;
-- Preserve the unverified legacy grant and one verified identity.
DELETE FROM public.platform_admins WHERE user_id IN ('00000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000007');
DO $$BEGIN
 IF (SELECT count(*) FROM public.platform_admins)<>2 THEN RAISE EXCEPTION 'ordinary removal failed'; END IF;
 BEGIN
  DELETE FROM public.platform_admins WHERE user_id='00000000-0000-4000-8000-000000000002';
  RAISE EXCEPTION 'last verified removal succeeded';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  DELETE FROM public.platform_admins;
  RAISE EXCEPTION 'bulk removal succeeded';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT count(*) FROM public.platform_admins)<>2 THEN RAISE EXCEPTION 'removal not atomic'; END IF;
END$$;
-- Existing insert guard remains enforced; addition creates a safe replacement.
INSERT INTO public.platform_admins VALUES ('00000000-0000-4000-8000-000000000006');
DELETE FROM public.platform_admins WHERE user_id='00000000-0000-4000-8000-000000000002';
DO $$BEGIN
 IF (SELECT count(*) FROM public.platform_admins)<>2 THEN RAISE EXCEPTION 'safe replacement rejected'; END IF;
END$$;
-- Prepare two verified Masters for concurrent tests.
INSERT INTO public.platform_admins VALUES ('00000000-0000-4000-8000-000000000002');
RESET ROLE;
DO $$BEGIN
 BEGIN
  UPDATE public.platform_admins SET user_id='00000000-0000-4000-8000-000000000003' WHERE user_id='00000000-0000-4000-8000-000000000002';
  RAISE EXCEPTION 'unverified replacement succeeded';
 EXCEPTION WHEN check_violation THEN NULL; END;
END$$;
SELECT 'Stage 7: last verified grant, bulk rollback, safe succession, ACLs, legacy and insert guard passed' AS result;
