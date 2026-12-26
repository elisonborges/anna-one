-- Stage 7: protect the last verified, non-banned Master grant from removal.
-- Existing human grants are not modified. Serialize removals using a private
-- singleton row (including REPEATABLE READ, where a concurrent update aborts).
-- The guard protects the platform_admins grant, not changes made by Neon Auth.
DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.platform_admins m
    JOIN public.app_users p ON p.id=m.user_id
    JOIN neon_auth."user" u ON u.id=m.user_id
    WHERE u."emailVerified" IS TRUE AND COALESCE(u.banned,false) IS FALSE
      AND NULLIF(btrim(u.email),'') IS NOT NULL
      AND lower(btrim(p.email))=lower(btrim(u.email))
  ) THEN RAISE EXCEPTION 'No verified Master; regularize identity before applying'; END IF;

  CREATE TABLE public.master_grant_removal_mutex_v1 (
    singleton boolean PRIMARY KEY CHECK (singleton)
  );
  INSERT INTO public.master_grant_removal_mutex_v1 VALUES (true);
  REVOKE ALL ON TABLE public.master_grant_removal_mutex_v1 FROM PUBLIC;
  REVOKE ALL ON TABLE public.master_grant_removal_mutex_v1 FROM anna_central_runtime;

  EXECUTE $ddl$
    CREATE FUNCTION public.master_grant_removal_guard_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,pg_temp AS $body$
    BEGIN
      IF TG_RELID <> 'public.platform_admins'::regclass
         OR TG_LEVEL <> 'STATEMENT'
         OR TG_OP NOT IN ('DELETE','UPDATE') THEN
        RAISE EXCEPTION 'Invalid Master guard context';
      END IF;
      IF TG_WHEN='BEFORE' THEN
        UPDATE public.master_grant_removal_mutex_v1
          SET singleton=true WHERE singleton=true;
        IF NOT FOUND THEN RAISE EXCEPTION 'Master removal lock unavailable'; END IF;
      ELSIF TG_WHEN='AFTER' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.platform_admins m
          JOIN public.app_users p ON p.id=m.user_id
          JOIN neon_auth."user" u ON u.id=m.user_id
          WHERE u."emailVerified" IS TRUE AND COALESCE(u.banned,false) IS FALSE
            AND NULLIF(btrim(u.email),'') IS NOT NULL
            AND lower(btrim(p.email))=lower(btrim(u.email))
        ) THEN
          RAISE EXCEPTION USING ERRCODE='23514',
            MESSAGE='At least one verified active Master grant must remain';
        END IF;
      ELSE RAISE EXCEPTION 'Invalid Master guard phase';
      END IF;
      RETURN NULL;
    END;
    $body$
  $ddl$;
  REVOKE ALL ON FUNCTION public.master_grant_removal_guard_v1() FROM PUBLIC;
  -- Direct execution is not needed by the restricted runtime; trigger
  -- invocation uses the trusted function registered by the migration owner.
  REVOKE ALL ON FUNCTION public.master_grant_removal_guard_v1() FROM anna_central_runtime;
  CREATE TRIGGER master_grant_removal_lock_v1
    BEFORE DELETE OR UPDATE OF user_id ON public.platform_admins
    FOR EACH STATEMENT EXECUTE FUNCTION public.master_grant_removal_guard_v1();
  CREATE TRIGGER master_grant_removal_check_v1
    AFTER DELETE OR UPDATE OF user_id ON public.platform_admins
    FOR EACH STATEMENT EXECUTE FUNCTION public.master_grant_removal_guard_v1();
END;
$migration$;
