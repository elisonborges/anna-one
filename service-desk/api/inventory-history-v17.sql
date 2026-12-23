-- Read-only maintenance projection for one verified Inventory asset.
-- No duplication, no direct grants on tickets, references, or audit tables.
CREATE INDEX IF NOT EXISTS sd_asset_history_v17
 ON anna_sd.ticket_asset_ref_v6(central_organization_id,asset_id,unit_id)
 WHERE state='verified';

CREATE OR REPLACE FUNCTION anna_sd.inventory_history_v17(p_org uuid,p_asset uuid,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $fn$
DECLARE s record; actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid; result jsonb;
BEGIN
 IF p_org IS NULL OR p_asset IS NULL OR p_offset IS NULL OR p_offset<0 OR p_offset>100000 THEN
  RAISE EXCEPTION 'invalid scope' USING ERRCODE='22023';
 END IF;
 SELECT o.* INTO s FROM anna_sd.scope_options_v3() o
 JOIN anna_sd.portal_active_units_v2 l ON l.unit_id=o.unit_id AND l.tenant_id=o.tenant_id
 WHERE l.central_institution_id=p_org;
 IF s.unit_id IS NULL OR actor IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM anna_sd.evidence_settings_v6 e WHERE e.unit_id=s.unit_id AND e.inventory_enabled) THEN
  RETURN jsonb_build_object('enabled',false,'items','[]'::jsonb,'has_more',false);
 END IF;
 SELECT COALESCE(jsonb_agg(to_jsonb(h) ORDER BY h.created_at DESC,h.protocol),'[]'::jsonb) INTO result
 FROM (
  SELECT a.client_protocol AS protocol,t.status,t.category_label AS category,t.created_at,r.verified_at AS linked_at
  FROM anna_sd.ticket_asset_ref_v6 r
  JOIN anna_sd.tickets t ON t.id=r.ticket_id AND t.unit_id=r.unit_id AND t.tenant_id=s.tenant_id
  JOIN anna_sd.ticket_aliases_v13 a ON a.ticket_id=t.id
  WHERE r.central_organization_id=p_org AND r.asset_id=p_asset AND r.unit_id=s.unit_id AND r.state='verified'
   AND (s.role IN ('master','manager','supervisor') OR t.requester_id=actor
     OR (s.role='technician' AND EXISTS(SELECT 1 FROM anna_sd.ticket_assignments ta WHERE ta.ticket_id=t.id AND ta.tenant_id=t.tenant_id AND ta.technician_id=actor)))
  ORDER BY t.created_at DESC,a.client_protocol LIMIT 21 OFFSET p_offset
 ) h;
 RETURN jsonb_build_object('enabled',true,'items',CASE WHEN jsonb_array_length(result)>20 THEN result-20 ELSE result END,'has_more',jsonb_array_length(result)>20);
END
$fn$;
REVOKE ALL ON FUNCTION anna_sd.inventory_history_v17(uuid,uuid,integer) FROM PUBLIC,anna_sd_identity_runtime;
GRANT EXECUTE ON FUNCTION anna_sd.inventory_history_v17(uuid,uuid,integer) TO anna_sd_api_runtime;
