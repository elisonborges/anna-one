\set ON_ERROR_STOP on
DO $$BEGIN
 IF (SELECT count(*) FROM public.platform_admins)<>4 THEN RAISE EXCEPTION 'restore Master count diverges'; END IF;
 IF (SELECT count(*) FROM public.app_users)<>8 THEN RAISE EXCEPTION 'restore central users count diverges'; END IF;
 IF (SELECT count(*) FROM public.master_invitations WHERE accepted_at IS NOT NULL)<>1 THEN RAISE EXCEPTION 'restore invitation count diverges'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.platform_admins'::regclass AND tgname='master_verified_identity_guard_v1' AND tgenabled='O') THEN RAISE EXCEPTION 'restore guard missing'; END IF;
 IF NOT has_function_privilege('anna_central_runtime','public.master_verified_identity_guard_v1()','EXECUTE') OR has_table_privilege('anna_central_runtime','neon_auth."user"','SELECT') THEN RAISE EXCEPTION 'restore rights diverge'; END IF;
END$$;
SET ROLE anna_central_runtime;
DO $$BEGIN
 BEGIN INSERT INTO public.platform_admins VALUES('00000000-0000-4000-8000-000000000003');RAISE EXCEPTION 'restore guard allowed unverified grant';EXCEPTION WHEN check_violation THEN NULL;END;
 IF (SELECT count(*) FROM public.platform_admins)<>4 THEN RAISE EXCEPTION 'restored grants modified';END IF;
END$$;
RESET ROLE;
SELECT 'Restored fictional backup: 8 users, 4 grants, 1 acceptance and security restrictions preserved' AS result;
