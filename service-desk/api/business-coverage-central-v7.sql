-- Read-only operational Business projection. Never grants module access or writes commercial/financial data.
CREATE FUNCTION anna_sd_bridge.business_contract_rows_v7(p_org uuid)
RETURNS TABLE(contract_id uuid,contract_code text,title text,provider_id uuid,provider_name text,valid_from date,valid_until date,revision integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,business,core,pg_temp
AS $$ WITH clock AS (SELECT (now() AT TIME ZONE 'America/Fortaleza')::date today)
 SELECT c.id,c.code::text,c.title,c.seller_id,c.seller_name,c.valid_from,LEAST(c.valid_until,c.ended_on),c.revision
 FROM business.contracts c JOIN business.tenants t ON t.id=c.tenant_id AND t.kind='internal' AND t.status='active'
 JOIN business.commercial_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id
 JOIN public.institutions i ON i.id=p_org AND i.status='active'
 CROSS JOIN clock
 WHERE c.status='active' AND c.signed_on IS NOT NULL AND c.contract_kind IN ('service','mixed') AND c.valid_from<=clock.today AND (LEAST(c.valid_until,c.ended_on) IS NULL OR LEAST(c.valid_until,c.ended_on)>=clock.today)
 AND EXISTS(SELECT 1 FROM core.institution_links l WHERE l.tenant_id=c.tenant_id AND l.party_id=c.customer_id AND l.institution_id=p_org AND l.valid_from<=clock.today AND (l.valid_until IS NULL OR l.valid_until>clock.today))
 AND EXISTS(SELECT 1 FROM business.proposal_lines pl JOIN business.catalog_items ci ON ci.tenant_id=pl.tenant_id AND ci.id=pl.item_id WHERE pl.tenant_id=o.tenant_id AND pl.proposal_id=o.proposal_id AND ci.kind='service')
 ORDER BY c.code,c.id
$$;
REVOKE ALL ON FUNCTION anna_sd_bridge.business_contract_rows_v7(uuid) FROM PUBLIC;
CREATE FUNCTION anna_sd_bridge.business_contract_candidates_v7(p_actor uuid,p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,business,core,pg_temp
AS $$ WITH auth AS (SELECT anna_sd_bridge.context_v2(p_actor) ctx)
 SELECT CASE WHEN ctx IS NOT NULL AND EXISTS(SELECT 1 FROM public.institutions i WHERE i.id=p_org AND i.status='active' AND (i.parent_institution_id IS NULL OR EXISTS(SELECT 1 FROM public.institutions p WHERE p.id=i.parent_institution_id AND p.status='active'))) AND ((ctx->>'master')::boolean OR EXISTS(SELECT 1 FROM jsonb_to_recordset(ctx->'scopes') s(id uuid,role text) WHERE s.id=p_org AND s.role='institution_admin'))
 THEN COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.contract_code) FROM (SELECT * FROM anna_sd_bridge.business_contract_rows_v7(p_org) LIMIT 100)c),'[]'::jsonb) ELSE NULL END FROM auth $$;
REVOKE ALL ON FUNCTION anna_sd_bridge.business_contract_candidates_v7(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd_bridge.business_contract_candidates_v7(uuid,uuid) TO anna_sd_portal_reader;
-- Used internally only for a contract previously selected by an authorized manager for a service.
CREATE FUNCTION anna_sd_bridge.business_contract_check_v7(p_actor uuid,p_org uuid,p_contract uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,business,core,pg_temp
AS $$ WITH auth AS (SELECT anna_sd_bridge.context_v2(p_actor) ctx)
 SELECT CASE WHEN ctx IS NOT NULL AND EXISTS(SELECT 1 FROM public.institutions i WHERE i.id=p_org AND i.status='active' AND (i.parent_institution_id IS NULL OR EXISTS(SELECT 1 FROM public.institutions p WHERE p.id=i.parent_institution_id AND p.status='active'))) AND ((ctx->>'master')::boolean OR EXISTS(SELECT 1 FROM jsonb_to_recordset(ctx->'scopes') s(id uuid) WHERE s.id=p_org))
 THEN jsonb_build_object('authorized',true,'contract',(SELECT to_jsonb(c) FROM anna_sd_bridge.business_contract_rows_v7(p_org) c WHERE c.contract_id=p_contract)) ELSE jsonb_build_object('authorized',false,'contract',NULL) END FROM auth $$;
REVOKE ALL ON FUNCTION anna_sd_bridge.business_contract_check_v7(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd_bridge.business_contract_check_v7(uuid,uuid,uuid) TO anna_sd_portal_reader;
