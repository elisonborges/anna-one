-- Flow database only. Owner creates role anna_audit_flow_reader separately; no direct table grants.
CREATE SCHEMA IF NOT EXISTS anna_audit_export;
CREATE TABLE IF NOT EXISTS anna_audit_export.allowed_institutions(institution_id uuid PRIMARY KEY);
ALTER TABLE anna_audit_export.allowed_institutions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SCHEMA anna_audit_export FROM PUBLIC;
REVOKE ALL ON TABLE anna_audit_export.allowed_institutions FROM PUBLIC,anna_audit_flow_reader;
GRANT USAGE ON SCHEMA anna_audit_export TO anna_audit_flow_reader;
CREATE OR REPLACE FUNCTION anna_audit_export.flow_v1(p_institution uuid,p_after bigint,p_limit integer)
RETURNS TABLE(source text,source_id text,action text,occurred_at timestamptz,institution_id uuid,actor_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $flow$
BEGIN
 IF p_institution IS NULL OR p_after IS NULL OR p_after<0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
    OR NOT EXISTS(SELECT 1 FROM anna_audit_export.allowed_institutions g WHERE g.institution_id=p_institution)
 THEN RAISE EXCEPTION 'Source scope denied' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT 'flow'::text,a.id::text,a.action::text,a.created_at,l.portal_institution_id,
 CASE WHEN a.action IN ('display_screen_link','display_screen_revoked') AND (a.details->>'actor') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (a.details->>'actor')::uuid
 WHEN a.action='portal_institution_projected' AND (a.details->>'portalUserId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (a.details->>'portalUserId')::uuid ELSE NULL END
 FROM public.flow_admin_audit a JOIN public.flow_portal_institution_links l ON l.client_id=a.client_id
 WHERE l.portal_institution_id=p_institution AND a.id>p_after AND a.created_at<=statement_timestamp()-interval '60 seconds'
 AND a.action IN ('portal_institution_projected','display_screen_link','display_screen_revoked','issue','call','finish') ORDER BY a.id LIMIT p_limit;
END;
$flow$;
REVOKE ALL ON FUNCTION anna_audit_export.flow_v1(uuid,bigint,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit_export.flow_v1(uuid,bigint,integer) TO anna_audit_flow_reader;
