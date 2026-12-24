-- Scope-restricted historical window, source-specific. No new role or table grants.
CREATE OR REPLACE FUNCTION anna_audit_export.display_reconcile_v1(p_institution uuid,p_from timestamptz,p_to timestamptz,p_after bigint,p_limit integer)
RETURNS TABLE(source text,source_id text,action text,occurred_at timestamptz,institution_id uuid,actor_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $display$
BEGIN
 IF p_from IS NULL OR p_to IS NULL OR p_from>=p_to OR p_to-p_from>interval '48 hours' OR p_to>statement_timestamp() OR p_from<statement_timestamp()-interval '8 days' OR p_institution IS NULL OR p_after IS NULL OR p_after<0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
    OR NOT EXISTS(SELECT 1 FROM anna_audit_export.allowed_institutions g WHERE g.institution_id=p_institution)
 THEN RAISE EXCEPTION 'Source scope denied' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT 'display'::text,e.id::text,e.action,e.occurred_at,e.institution_id,e.actor_user_id
 FROM public.display_screen_events e WHERE e.institution_id=p_institution AND e.id>p_after AND e.occurred_at>=p_from AND e.occurred_at<p_to
 AND e.action IN ('credential_created','paired','rebound','revoked') ORDER BY e.id LIMIT p_limit;
END;
$display$;
REVOKE ALL ON FUNCTION anna_audit_export.display_reconcile_v1(uuid,timestamptz,timestamptz,bigint,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit_export.display_reconcile_v1(uuid,timestamptz,timestamptz,bigint,integer) TO anna_audit_display_reader;
