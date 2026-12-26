-- AnnA Master stage 5: enforce verified central identity on every new Master grant.
-- Additive, atomic; no existing user, grant, invitation or records are changed.
-- The trigger runs as the calling role, not a SECURITY DEFINER.
DO $migration$
BEGIN
  IF to_regprocedure('public.master_verified_identity_guard_v1()') IS NOT NULL OR
     EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.platform_admins'::regclass
       AND tgname='master_verified_identity_guard_v1' AND NOT tgisinternal)
  THEN RAISE EXCEPTION 'Master verified identity guard already exists; inspect before applying'; END IF;
  EXECUTE $ddl$
    CREATE FUNCTION public.master_verified_identity_guard_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog,pg_temp AS $body$
    BEGIN
      IF TG_OP = 'UPDATE' AND NEW.user_id = OLD.user_id THEN RETURN NEW; END IF;
      IF NOT EXISTS (
        SELECT 1 FROM neon_auth."user" u
        JOIN public.app_users p ON p.id=u.id
        WHERE u.id=NEW.user_id
          AND u."emailVerified" IS TRUE
          AND COALESCE(u.banned,false) IS FALSE
          AND NULLIF(btrim(u.email),'') IS NOT NULL
          AND lower(btrim(p.email))=lower(btrim(u.email))
      ) THEN
        RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Master grant requires a verified active central identity';
      END IF;
      RETURN NEW;
    END;
    $body$
  $ddl$;
  REVOKE ALL ON FUNCTION public.master_verified_identity_guard_v1() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.master_verified_identity_guard_v1() TO anna_central_runtime;
  CREATE TRIGGER master_verified_identity_guard_v1
    AFTER INSERT OR UPDATE OF user_id ON public.platform_admins
    FOR EACH ROW EXECUTE FUNCTION public.master_verified_identity_guard_v1();
END;
$migration$;
