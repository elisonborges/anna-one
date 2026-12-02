-- 079: atomic, idempotent commercial registration for explicitly selected institutional beneficiaries.
-- Existing manually registered rights/allocations are never appropriated. No Master permission writes.
CREATE OR REPLACE FUNCTION business.register_commercial_institution_right(
 p_contract uuid,p_line uuid,p_institution uuid,p_quantity integer,p_module uuid,p_module_code text,p_scope uuid[],p_operation uuid)
RETURNS TABLE(right_id uuid,allocation_id uuid,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,business,core AS $$
DECLARE
 t uuid:=nullif(current_setting('anna.tenant_id',true),'')::uuid;
 d date:=(now() AT TIME ZONE 'America/Fortaleza')::date;
 x record; r business.license_rights%ROWTYPE; a business.license_allocations%ROWTYPE;
 ref text; rid uuid; aid uuid; eid uuid; review_key text; was_reused boolean:=false;
BEGIN
 IF NOT COALESCE(business.hr_admin(t),false) OR p_operation IS NULL OR p_quantity IS NULL OR p_quantity<1 OR p_quantity>999999 OR p_institution IS NULL OR NOT COALESCE(p_institution=ANY(p_scope),false) THEN RETURN; END IF;
 -- Only institution-scoped frozen offers with an explicit, active customer link are supported here.
 SELECT c.id AS cid,c.valid_until,c.instrument_ref,l.id AS lid,l.quantity,l.unit,ol.offer_id
 INTO x
 FROM business.contracts c
 JOIN business.commercial_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id
 JOIN business.proposal_lines l ON l.tenant_id=o.tenant_id AND l.proposal_id=o.proposal_id AND l.id=p_line
 JOIN business.catalog_items ci ON ci.tenant_id=l.tenant_id AND ci.id=l.item_id AND ci.kind='license'
 JOIN business.offer_proposal_links ol ON ol.tenant_id=o.tenant_id AND ol.proposal_id=o.proposal_id AND ol.customer_id=c.customer_id
 WHERE c.tenant_id=t AND c.id=p_contract AND c.status='active' AND c.signed_on IS NOT NULL AND c.contract_kind IN ('license','mixed')
 AND c.valid_from<=d AND (c.valid_until IS NULL OR c.valid_until>=d) AND (c.ended_on IS NULL OR c.ended_on>=d)
 AND l.unit='institution' AND l.quantity=trunc(l.quantity) AND p_quantity=1 AND l.quantity>=p_quantity
 AND ol.offer_snapshot->>'scope_unit'='institution'
 AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ol.offer_snapshot->'items')='array' THEN ol.offer_snapshot->'items' ELSE '[]'::jsonb END) item
 WHERE item->>'item_id'=l.item_id::text AND item->>'module_id'=p_module::text AND item->>'module_code'=p_module_code AND item->'quantity'=to_jsonb(l.quantity))
 AND EXISTS (SELECT 1 FROM core.institution_links z WHERE z.tenant_id=t AND z.party_id=c.customer_id AND z.institution_id=p_institution AND z.valid_from<=d AND (z.valid_until IS NULL OR z.valid_until>d))
 AND (
 (o.total=0 AND EXISTS (SELECT 1 FROM business.commercial_offer_promotions cp WHERE cp.tenant_id=t AND cp.id=ol.promotion_id AND cp.offer_id=ol.offer_id AND cp.kind='courtesy' AND cp.discount_bp=10000))
 OR (o.total>0 AND EXISTS (SELECT 1 FROM business.infinitepay_checkouts k JOIN business.infinitepay_confirmations v ON v.tenant_id=k.tenant_id AND v.checkout_id=k.id WHERE k.tenant_id=t AND k.order_id=o.id AND k.proposal_id=o.proposal_id AND k.seller_id=c.seller_id AND k.amount_cents=o.total*100 AND v.amount_cents=k.amount_cents AND v.paid_cents>=v.amount_cents))
 );
 IF NOT FOUND THEN RETURN; END IF;
 ref:='commercial-offer:'||x.offer_id::text||':line:'||x.lid::text;
 SELECT * INTO r FROM business.license_rights lr WHERE lr.tenant_id=t AND lr.contract_id=p_contract AND lr.proposal_line_id=p_line;
 IF FOUND THEN
   IF r.instrument_ref IS DISTINCT FROM ref OR r.module_id IS DISTINCT FROM p_module OR r.module_code IS DISTINCT FROM p_module_code OR r.status<>'registered' OR r.valid_from>d OR (r.valid_until IS NOT NULL AND r.valid_until<d) OR r.valid_until IS DISTINCT FROM x.valid_until OR r.commercial_quantity<>x.quantity THEN RETURN; END IF;
   rid:=r.id;
 ELSE
   SELECT cr.right_id INTO rid FROM business.create_license_right(p_contract,p_line,p_module,p_module_code,'institution',d,x.valid_until,ref,p_operation) cr;
   IF rid IS NULL THEN RETURN; END IF;
 END IF;
 SELECT * INTO a FROM business.license_allocations la WHERE la.tenant_id=t AND la.right_id=rid AND la.beneficiary_kind='institution' AND la.institution_id=p_institution AND la.status='allocated';
 IF FOUND THEN
   IF a.authorization_ref IS DISTINCT FROM ref OR a.quantity<>p_quantity THEN RAISE EXCEPTION 'commercial allocation conflicts with an existing source' USING ERRCODE='23514'; END IF;
   aid:=a.id; was_reused:=true;
 ELSE
 -- A released allocation is historical evidence, not a request to silently restore access.
 IF EXISTS (SELECT 1 FROM business.license_allocations la WHERE la.tenant_id=t AND la.right_id=rid AND la.institution_id=p_institution AND la.beneficiary_kind='institution' AND la.status='released') THEN RAISE EXCEPTION 'released allocation requires reviewed amendment' USING ERRCODE='23514'; END IF;
 SELECT al.allocation_id INTO aid FROM business.allocate_license(rid,'institution',p_institution,NULL,p_quantity,ref,p_scope,p_operation) al;
 -- Error rolls back the right creation as well, so no partial allocation is committed.
 IF aid IS NULL THEN RAISE EXCEPTION 'commercial allocation unavailable' USING ERRCODE='23514'; END IF;
 END IF;
 -- Queue a source-specific request for review/reconciliation, never an effective permission.
 review_key:='commercial-entitlement.review.v1:'||aid::text;
 SELECT ce.id INTO eid FROM business.connect_events ce WHERE ce.tenant_id=t AND ce.source='business' AND ce.event_key=review_key AND ce.entity_id=aid AND ce.event_type='commercial-entitlement.review.v1';
 IF eid IS NULL THEN
   SELECT e.event_id INTO eid FROM business.enqueue_connect_event('business','commercial-entitlement.review.v1',review_key,aid,ref,p_operation) e;
   IF eid IS NULL THEN RAISE EXCEPTION 'commercial review event unavailable' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN QUERY SELECT rid,aid,was_reused;
END;
$$;
REVOKE EXECUTE ON FUNCTION business.register_commercial_institution_right(uuid,uuid,uuid,integer,uuid,text,uuid[],uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.register_commercial_institution_right(uuid,uuid,uuid,integer,uuid,text,uuid[],uuid) TO anna_business_runtime;
