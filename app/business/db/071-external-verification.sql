-- 071: proveniência de vínculos externos e diagnóstico de integrações.
BEGIN;
ALTER TABLE business.external_work_links ADD COLUMN verification_method text NOT NULL DEFAULT 'legacy';
ALTER TABLE business.external_work_links ADD COLUMN verified_at timestamptz;
ALTER TABLE business.external_work_links ADD CONSTRAINT external_work_verification_check CHECK (
 (verification_method='legacy' AND verified_at IS NULL) OR
 (verification_method='manual' AND provider='service_desk' AND verified_at IS NULL) OR
 (verification_method='api' AND verified_at IS NOT NULL AND verified_at<=created_at AND
 external_scope ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND
 external_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'));
CREATE FUNCTION business.guard_external_verification() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,business AS $fn$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.verification_method IS DISTINCT FROM OLD.verification_method OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
   RAISE EXCEPTION 'Proveniência do vínculo imutável' USING ERRCODE='42501';
  END IF;
 ELSE
  IF NEW.verification_method='api' THEN NEW.verified_at:=NEW.created_at;
  ELSE NEW.verified_at:=NULL; END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION business.guard_external_verification() FROM PUBLIC;
CREATE TRIGGER external_work_verification_guard BEFORE INSERT OR UPDATE ON business.external_work_links FOR EACH ROW EXECUTE FUNCTION business.guard_external_verification();
COMMIT;
