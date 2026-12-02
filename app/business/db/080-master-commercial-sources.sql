-- 080: Master-owned source-specific decisions. Existing manual institution_modules is unchanged.
-- Pilot restricted to AnnA Display institutional rights. No implicit individual grants.
CREATE TABLE IF NOT EXISTS business.master_commercial_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 allocation_id uuid NOT NULL,
 institution_id uuid NOT NULL,
 module_id uuid NOT NULL,
 operation_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('approve','revoke')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 300),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS master_commercial_decisions_source_idx ON business.master_commercial_decisions(allocation_id,created_at DESC,id DESC);
REVOKE ALL ON business.master_commercial_decisions FROM PUBLIC,anna_business_runtime,authenticated;
-- Owner view intentionally exposes only eligible institutional source keys to the existing Master server.
CREATE OR REPLACE VIEW business.master_commercial_candidates AS
 SELECT a.id AS allocation_id,a.tenant_id,a.institution_id,r.module_id,r.module_code,
 c.id AS contract_id,r.id AS right_id,LEAST(r.valid_until,c.valid_until,c.ended_on) AS valid_until
 FROM business.license_allocations a
 JOIN business.license_rights r ON r.tenant_id=a.tenant_id AND r.id=a.right_id
 JOIN business.contracts c ON c.tenant_id=r.tenant_id AND c.id=r.contract_id
 JOIN business.commercial_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id
 JOIN business.offer_proposal_links ol ON ol.tenant_id=o.tenant_id AND ol.proposal_id=o.proposal_id AND ol.customer_id=c.customer_id
 JOIN business.tenants t ON t.id=a.tenant_id AND t.kind='internal' AND t.status='active'
 JOIN public.institutions i ON i.id=a.institution_id AND i.status='active'
 JOIN public.modules m ON m.id=r.module_id AND m.code=r.module_code AND m.code='anna-display' AND m.status='available'
 CROSS JOIN (SELECT (now() AT TIME ZONE 'America/Fortaleza')::date AS today) clock
 WHERE a.beneficiary_kind='institution' AND a.status='allocated' AND a.quantity=1
 AND r.status='registered' AND r.commercial_unit='institution' AND r.capacity IS NOT NULL
 AND c.status='active' AND c.signed_on IS NOT NULL AND c.contract_kind IN ('license','mixed')
 AND c.valid_from<=clock.today AND r.valid_from<=clock.today
 AND (LEAST(r.valid_until,c.valid_until,c.ended_on) IS NULL OR LEAST(r.valid_until,c.valid_until,c.ended_on)>=clock.today)
 AND ol.offer_snapshot->>'scope_unit'='institution'
 AND r.instrument_ref='commercial-offer:'||ol.offer_id::text||':line:'||r.proposal_line_id::text
 AND a.authorization_ref=r.instrument_ref
 AND EXISTS (SELECT 1 FROM business.connect_events e WHERE e.tenant_id=a.tenant_id AND e.source='business' AND e.event_type='commercial-entitlement.review.v1' AND e.event_key='commercial-entitlement.review.v1:'||a.id::text AND e.entity_id=a.id)
 AND (SELECT COALESCE(sum(z.quantity),0) FROM business.license_allocations z WHERE z.tenant_id=r.tenant_id AND z.right_id=r.id AND z.status='allocated')<=r.capacity
 AND EXISTS(SELECT 1 FROM core.institution_links z WHERE z.tenant_id=c.tenant_id AND z.party_id=c.customer_id AND z.institution_id=a.institution_id AND z.valid_from<=clock.today AND (z.valid_until IS NULL OR z.valid_until>clock.today))
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ol.offer_snapshot->'items')='array' THEN ol.offer_snapshot->'items' ELSE '[]'::jsonb END) x WHERE x->>'item_id'=r.item_id::text AND x->>'module_id'=r.module_id::text AND x->>'module_code'=r.module_code AND x->'quantity'=to_jsonb(r.commercial_quantity))
 AND ((o.total=0 AND EXISTS(SELECT 1 FROM business.commercial_offer_promotions p WHERE p.tenant_id=ol.tenant_id AND p.id=ol.promotion_id AND p.offer_id=ol.offer_id AND p.kind='courtesy' AND p.discount_bp=10000))
 OR (o.total>0 AND EXISTS(SELECT 1 FROM business.infinitepay_checkouts k JOIN business.infinitepay_confirmations v ON v.tenant_id=k.tenant_id AND v.checkout_id=k.id WHERE k.tenant_id=o.tenant_id AND k.order_id=o.id AND k.proposal_id=o.proposal_id AND k.seller_id=c.seller_id AND k.amount_cents=o.total*100 AND v.amount_cents=k.amount_cents AND v.paid_cents>=v.amount_cents)));
CREATE OR REPLACE VIEW business.master_commercial_active AS
 SELECT c.allocation_id,c.institution_id,c.module_id
 FROM business.master_commercial_candidates c
 JOIN LATERAL (SELECT d.action,d.institution_id,d.module_id FROM business.master_commercial_decisions d WHERE d.allocation_id=c.allocation_id ORDER BY d.created_at DESC,d.id DESC LIMIT 1) decision ON decision.action='approve' AND decision.institution_id=c.institution_id AND decision.module_id=c.module_id;
CREATE OR REPLACE VIEW business.master_effective_institution_modules AS
 SELECT institution_id,module_id,bool_or(manual_enabled) AS manual_enabled,bool_or(commercial_enabled) AS commercial_enabled,bool_or(manual_enabled OR commercial_enabled) AS enabled
 FROM (SELECT institution_id,module_id,enabled AS manual_enabled,false AS commercial_enabled FROM public.institution_modules
 UNION ALL SELECT institution_id,module_id,false,true FROM business.master_commercial_active) s
 GROUP BY institution_id,module_id;
REVOKE ALL ON business.master_commercial_candidates,business.master_commercial_active,business.master_effective_institution_modules FROM PUBLIC,anna_business_runtime,authenticated;
-- Invoker: callable only by existing Master DB owner, with verified actor checked again in SQL.
CREATE OR REPLACE FUNCTION business.master_decide_commercial(p_actor uuid,p_allocation uuid,p_institution uuid,p_action text,p_reason text,p_operation uuid)
RETURNS TABLE(decision_id uuid,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,business,public AS $$
DECLARE old business.master_commercial_decisions%ROWTYPE; module uuid; result_id uuid;
BEGIN
 IF p_actor IS NULL OR p_allocation IS NULL OR p_institution IS NULL OR p_operation IS NULL OR p_action IS NULL OR p_action NOT IN ('approve','revoke') OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 300 OR NOT EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=p_actor) THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_allocation::text,0));
 SELECT * INTO old FROM business.master_commercial_decisions d WHERE d.operation_id=p_operation;
 IF FOUND THEN
  IF old.actor_id=p_actor AND old.allocation_id=p_allocation AND old.institution_id=p_institution AND old.action=p_action AND old.reason=btrim(p_reason) THEN RETURN QUERY SELECT old.id,true; END IF;
  RETURN;
 END IF;
 IF p_action='approve' THEN
  SELECT c.module_id INTO module FROM business.master_commercial_candidates c WHERE c.allocation_id=p_allocation AND c.institution_id=p_institution;
 ELSE
  SELECT d.module_id INTO module FROM business.master_commercial_decisions d WHERE d.allocation_id=p_allocation AND d.institution_id=p_institution AND d.action='approve' ORDER BY d.created_at DESC,d.id DESC LIMIT 1;
 END IF;
 IF module IS NULL THEN RETURN; END IF;
 INSERT INTO business.master_commercial_decisions(allocation_id,institution_id,module_id,operation_id,actor_id,action,reason) VALUES(p_allocation,p_institution,module,p_operation,p_actor,p_action,btrim(p_reason)) RETURNING id INTO result_id;
 RETURN QUERY SELECT result_id,false;
END;
$$;
REVOKE EXECUTE ON FUNCTION business.master_decide_commercial(uuid,uuid,uuid,text,text,uuid) FROM PUBLIC,anna_business_runtime,authenticated;
