\set ON_ERROR_STOP on
DO $$BEGIN
 IF (SELECT count(*) FROM public.app_users)<>8 THEN RAISE EXCEPTION 'user count diverged'; END IF;
 IF (SELECT count(*) FROM public.platform_admins)<>3 THEN RAISE EXCEPTION 'Master grant count diverged'; END IF;
 IF (SELECT count(*) FROM public.master_invitations WHERE accepted_at IS NOT NULL)<>1 THEN RAISE EXCEPTION 'acceptance diverged'; END IF;
 IF (SELECT count(*) FROM pg_trigger WHERE tgrelid='public.platform_admins'::regclass AND tgenabled='O' AND NOT tgisinternal)<>3 THEN RAISE EXCEPTION 'security triggers diverged'; END IF;
 IF has_table_privilege('anna_central_runtime','public.master_grant_removal_mutex_v1','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'mutex exposed'; END IF;
 IF has_function_privilege('anna_central_runtime','public.master_grant_removal_guard_v1()','EXECUTE') THEN RAISE EXCEPTION 'guard exposed'; END IF;
 IF NOT has_function_privilege('anna_central_runtime','public.master_verified_identity_guard_v1()','EXECUTE') THEN RAISE EXCEPTION 'grant guard missing'; END IF;
 IF has_table_privilege('anna_central_runtime','neon_auth."user"','SELECT') THEN RAISE EXCEPTION 'Auth table exposed'; END IF;
END$$;
SET ROLE anna_central_runtime;
DO $$BEGIN
 BEGIN
  INSERT INTO public.platform_admins VALUES('00000000-0000-4000-8000-000000000003');
  RAISE EXCEPTION 'unverified grant accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  DELETE FROM public.platform_admins WHERE user_id IN ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000006');
  RAISE EXCEPTION 'last verified grants removed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT count(*) FROM public.platform_admins)<>3 THEN RAISE EXCEPTION 'grant data changed'; END IF;
END$$;
RESET ROLE;
SELECT 'Recovered: 8 synthetic users, 3 grants, acceptance, 3 triggers and restricted ACL intact' AS result;
