-- AnnA Auditoria v1.1. Central Neon only. Creates an append-only guard without rewriting existing rows.
CREATE OR REPLACE FUNCTION anna_audit.protect_audit_log_history()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO pg_catalog
AS $guard$
BEGIN
  -- Preserve the established FK ON DELETE SET NULL for institutions only.
  -- Nested referential action may null the institution link, but cannot alter any other column.
  IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1
     AND OLD.institution_id IS NOT NULL AND NEW.institution_id IS NULL
     AND (to_jsonb(OLD) - 'institution_id') = (to_jsonb(NEW) - 'institution_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'AnnA Auditoria: historical rows are append-only';
END;
$guard$;
CREATE TRIGGER anna_audit_history_no_mutation
BEFORE UPDATE OR DELETE ON anna_audit.audit_logs
FOR EACH ROW EXECUTE FUNCTION anna_audit.protect_audit_log_history();
CREATE TRIGGER anna_audit_history_no_truncate
BEFORE TRUNCATE ON anna_audit.audit_logs
FOR EACH STATEMENT EXECUTE FUNCTION anna_audit.protect_audit_log_history();
ALTER TABLE anna_audit.audit_logs ENABLE ALWAYS TRIGGER anna_audit_history_no_mutation;
ALTER TABLE anna_audit.audit_logs ENABLE ALWAYS TRIGGER anna_audit_history_no_truncate;
