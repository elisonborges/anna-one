-- Apply to Service Desk database; no existing ticket, account or membership is removed.
CREATE TABLE anna_sd.portal_identity_links(
 central_user_id uuid PRIMARY KEY,
 local_user_id uuid NOT NULL UNIQUE REFERENCES anna_sd.platform_users(id),
 active boolean NOT NULL DEFAULT true,
 linked_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE anna_sd.central_tenant_links(
 tenant_id uuid PRIMARY KEY REFERENCES anna_sd.tenants(id),
 central_institution_id uuid NOT NULL UNIQUE,
 active boolean NOT NULL DEFAULT true,
 linked_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON anna_sd.portal_identity_links, anna_sd.central_tenant_links FROM PUBLIC;
CREATE FUNCTION anna_sd.portal_principal_v1(p_central uuid,p_master boolean,p_scopes jsonb)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, anna_sd, pg_temp
AS $$
 SELECT l.local_user_id FROM anna_sd.portal_identity_links l
 WHERE l.central_user_id=p_central AND l.active AND jsonb_typeof(p_scopes)='array'
 AND (
  (p_master AND EXISTS(SELECT 1 FROM anna_sd.platform_admins p WHERE p.user_id=l.local_user_id AND p.active))
  OR (NOT p_master AND NOT EXISTS(SELECT 1 FROM anna_sd.platform_admins p WHERE p.user_id=l.local_user_id)
      AND EXISTS(SELECT 1 FROM anna_sd.memberships m WHERE m.user_id=l.local_user_id AND m.status='active' AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id))
      AND NOT EXISTS(
        SELECT 1 FROM anna_sd.memberships m
        WHERE m.user_id=l.local_user_id AND m.status='active' AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id)
          AND NOT EXISTS(SELECT 1 FROM anna_sd.central_tenant_links t
            WHERE t.tenant_id=m.tenant_id AND t.active AND p_scopes ? t.central_institution_id::text)
      )
  )
 )
$$;
REVOKE ALL ON FUNCTION anna_sd.portal_principal_v1(uuid,boolean,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.portal_principal_v1(uuid,boolean,jsonb) TO anna_sd_identity_runtime;
-- The old unit listing ignored the operational suspension guard.
CREATE OR REPLACE FUNCTION anna_sd.available_ticket_units_v1()
RETURNS TABLE(id uuid,name text,tenant_code text)
LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd SET row_security TO 'on'
AS $$
 SELECT DISTINCT u.id,u.name,t.code FROM anna_sd.units u
 JOIN anna_sd.tenants t ON t.id=u.tenant_id AND t.active
 JOIN anna_sd.memberships m ON m.tenant_id=t.id AND m.user_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid AND m.status='active' AND (m.unit_id IS NULL OR m.unit_id=u.id)
 WHERE anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id)
 ORDER BY t.code,u.name,u.id
$$;
