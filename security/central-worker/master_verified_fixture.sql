\set ON_ERROR_STOP on
CREATE ROLE anna_central_runtime NOLOGIN;
CREATE SCHEMA neon_auth;
CREATE TABLE neon_auth."user"(id uuid PRIMARY KEY,email text NOT NULL,"emailVerified" boolean NOT NULL,banned boolean);
CREATE TABLE public.app_users(id uuid PRIMARY KEY,email text);
CREATE TABLE public.platform_admins(user_id uuid PRIMARY KEY REFERENCES public.app_users(id));
CREATE TABLE public.master_invitations(id uuid PRIMARY KEY,email text NOT NULL,accepted_at timestamptz,revoked_at timestamptz,expires_at timestamptz NOT NULL);
ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
CREATE POLICY central_app ON public.app_users FOR SELECT TO anna_central_runtime USING(true);
CREATE POLICY central_masters ON public.platform_admins FOR ALL TO anna_central_runtime USING(true) WITH CHECK(true);
GRANT USAGE ON SCHEMA public,neon_auth TO anna_central_runtime;
GRANT SELECT(id,email,"emailVerified",banned) ON neon_auth."user" TO anna_central_runtime;
GRANT SELECT ON public.app_users TO anna_central_runtime;
GRANT SELECT,INSERT,DELETE ON public.platform_admins TO anna_central_runtime;
GRANT SELECT,UPDATE ON public.master_invitations TO anna_central_runtime;
INSERT INTO neon_auth."user" VALUES
 ('00000000-0000-4000-8000-000000000001','legacy@example.invalid',false,false),
 ('00000000-0000-4000-8000-000000000002','verified@example.invalid',true,false),
 ('00000000-0000-4000-8000-000000000003','unverified@example.invalid',false,false),
 ('00000000-0000-4000-8000-000000000004','banned@example.invalid',true,true),
 ('00000000-0000-4000-8000-000000000005','changed@example.invalid',true,false),
 ('00000000-0000-4000-8000-000000000006','valid2@example.invalid',true,null),
 ('00000000-0000-4000-8000-000000000007','  uppercase@example.invalid  ',true,false);
INSERT INTO public.app_users SELECT id,email FROM neon_auth."user";
UPDATE public.app_users SET email='old@example.invalid' WHERE id='00000000-0000-4000-8000-000000000005';
UPDATE public.app_users SET email='UPPERCASE@example.invalid' WHERE id='00000000-0000-4000-8000-000000000007';
INSERT INTO public.app_users VALUES ('00000000-0000-4000-8000-000000000008','absent@example.invalid');
INSERT INTO public.platform_admins VALUES ('00000000-0000-4000-8000-000000000001');
INSERT INTO public.master_invitations VALUES
 ('00000000-0000-4000-8000-000000000011','verified@example.invalid',NULL,NULL,now()+interval '7 days'),
 ('00000000-0000-4000-8000-000000000012','unverified@example.invalid',NULL,NULL,now()+interval '7 days');
\ir 003_master_verified_identity_guard.sql
DO $$BEGIN
 IF (SELECT count(*) FROM public.platform_admins)<>1 THEN RAISE EXCEPTION 'existing Master changed'; END IF;
 IF (SELECT prosecdef FROM pg_proc WHERE oid='public.master_verified_identity_guard_v1()'::regprocedure) THEN RAISE EXCEPTION 'unexpected definer'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='public.master_verified_identity_guard_v1()'::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'public execute'; END IF;
 IF NOT has_function_privilege('anna_central_runtime','public.master_verified_identity_guard_v1()','EXECUTE') THEN RAISE EXCEPTION 'runtime missing'; END IF;
END$$;
SET ROLE anna_central_runtime;
-- Reproduce the central Worker's accepted/granted CTE against disposable identities.
WITH accepted AS (UPDATE public.master_invitations SET accepted_at=now() WHERE id='00000000-0000-4000-8000-000000000011' AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now() RETURNING id),
granted AS (INSERT INTO public.platform_admins(user_id) SELECT '00000000-0000-4000-8000-000000000002'::uuid FROM accepted ON CONFLICT DO NOTHING RETURNING user_id)
SELECT count(*) FROM accepted;
DO $$DECLARE dummy bigint; BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id='00000000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'verified grant missing'; END IF;
 BEGIN
 WITH accepted AS (UPDATE public.master_invitations SET accepted_at=now() WHERE id='00000000-0000-4000-8000-000000000012' RETURNING id),
 granted AS (INSERT INTO public.platform_admins(user_id) SELECT '00000000-0000-4000-8000-000000000003'::uuid FROM accepted ON CONFLICT DO NOTHING RETURNING user_id)
 SELECT count(*) INTO STRICT dummy FROM accepted;
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id='00000000-0000-4000-8000-000000000003') OR EXISTS(SELECT 1 FROM public.master_invitations WHERE id='00000000-0000-4000-8000-000000000012' AND accepted_at IS NOT NULL) THEN RAISE EXCEPTION 'atomic rejection failed'; END IF;
END$$;

-- Existing legacy Master remains available and idempotency does not force a new grant.
INSERT INTO public.platform_admins VALUES ('00000000-0000-4000-8000-000000000001') ON CONFLICT DO NOTHING;
DO $$DECLARE x uuid; BEGIN
 FOR x IN SELECT unnest(ARRAY['00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000008']::uuid[]) LOOP
 BEGIN INSERT INTO public.platform_admins VALUES(x);RAISE EXCEPTION 'unsafe grant succeeded'; EXCEPTION WHEN check_violation THEN NULL; END;
 END LOOP;
 IF (SELECT count(*) FROM public.platform_admins)<>2 THEN RAISE EXCEPTION 'unexpected grant count'; END IF;
END$$;
INSERT INTO public.platform_admins VALUES('00000000-0000-4000-8000-000000000006'),('00000000-0000-4000-8000-000000000007');
DO $$BEGIN
 IF (SELECT count(*) FROM public.platform_admins)<>4 THEN RAISE EXCEPTION 'verified identities missing'; END IF;
END$$;
RESET ROLE;
DO $$BEGIN
 BEGIN UPDATE public.platform_admins SET user_id='00000000-0000-4000-8000-000000000004' WHERE user_id='00000000-0000-4000-8000-000000000002';RAISE EXCEPTION 'unsafe replacement succeeded';EXCEPTION WHEN check_violation THEN NULL;END;
 IF NOT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id='00000000-0000-4000-8000-000000000001') OR NOT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id='00000000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'existing Masters changed';END IF;
END$$;
SELECT 'Master: verified, unverified, banned, missing, mismatched, normalized, legacy, atomic CTE and update guarded' AS result;
