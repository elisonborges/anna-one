-- 081 — AnnA Display: explicit screen-scoped commercial allocations. No device secrets or duplicate financial data.
CREATE TABLE IF NOT EXISTS business.display_screen_allocations(
 allocation_id uuid PRIMARY KEY REFERENCES business.license_allocations(id) ON DELETE RESTRICT,
 tenant_id uuid NOT NULL REFERENCES business.tenants(id) ON DELETE RESTRICT,
 institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
 channel_id uuid NOT NULL,
 screen_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS display_screen_allocations_scope_idx ON business.display_screen_allocations(tenant_id,institution_id,channel_id,screen_id);
ALTER TABLE business.display_screen_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.display_screen_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY display_screen_owner_select ON business.display_screen_allocations FOR SELECT TO anna_business_runtime USING(tenant_id=nullif(current_setting('anna.tenant_id',true),'')::uuid AND business.hr_admin(tenant_id));
CREATE POLICY display_screen_owner_insert ON business.display_screen_allocations FOR INSERT TO anna_business_runtime WITH CHECK(tenant_id=nullif(current_setting('anna.tenant_id',true),'')::uuid AND business.hr_admin(tenant_id));
REVOKE ALL ON business.display_screen_allocations FROM PUBLIC,authenticated;
GRANT SELECT,INSERT ON business.display_screen_allocations TO anna_business_runtime;
CREATE OR REPLACE FUNCTION business.register_commercial_display_screen(
 p_contract uuid,p_line uuid,p_institution uuid,p_channel uuid,p_screen uuid,p_quantity integer,p_module uuid,p_module_code text,p_scope uuid[],p_operation uuid)
RETURNS TABLE(right_id uuid,allocation_id uuid,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,business,core AS $$
DECLARE
 t uuid:=nullif(current_setting('anna.tenant_id',true),'')::uuid;
 d date:=(now() AT TIME ZONE 'America/Fortaleza')::date;
 x record; r business.license_rights%ROWTYPE; a business.license_allocations%ROWTYPE;
 ref text; device_ref text; rid uuid; aid uuid; eid uuid; review_key text; was_reused boolean:=false;
BEGIN
 IF NOT COALESCE(business.hr_admin(t),false) OR p_operation IS NULL OR p_quantity IS NULL OR p_quantity<1 OR p_quantity>999999 OR p_institution IS NULL OR p_channel IS NULL OR p_screen IS NULL OR p_module_code IS DISTINCT FROM 'anna-display' OR NOT COALESCE(p_institution=ANY(p_scope),false) THEN RETURN; END IF;
 -- Screen offers use device units and an exact institution/channel/screen tuple.
 SELECT c.id AS cid,c.valid_until,c.instrument_ref,l.id AS lid,l.quantity,l.unit,ol.offer_id
 INTO x
 FROM business.contracts c
 JOIN business.commercial_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id
 JOIN business.proposal_lines l ON l.tenant_id=o.tenant_id AND l.proposal_id=o.proposal_id AND l.id=p_line
 JOIN business.catalog_items ci ON ci.tenant_id=l.tenant_id AND ci.id=l.item_id AND ci.kind='license'
 JOIN business.offer_proposal_links ol ON ol.tenant_id=o.tenant_id AND ol.proposal_id=o.proposal_id AND ol.customer_id=c.customer_id
 WHERE c.tenant_id=t AND c.id=p_contract AND c.status='active' AND c.signed_on IS NOT NULL AND c.contract_kind IN ('license','mixed')
 AND c.valid_from<=d AND (c.valid_until IS NULL OR c.valid_until>=d) AND (c.ended_on IS NULL OR c.ended_on>=d)
 AND l.unit='device' AND l.quantity=trunc(l.quantity) AND p_quantity=1 AND l.quantity>=p_quantity
 AND ol.offer_snapshot->>'scope_unit'='screen'
 AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ol.offer_snapshot->'items')='array' THEN ol.offer_snapshot->'items' ELSE '[]'::jsonb END) item
 WHERE item->>'item_id'=l.item_id::text AND item->>'module_id'=p_module::text AND item->>'module_code'=p_module_code AND item->'quantity'=to_jsonb(l.quantity))
 AND EXISTS (SELECT 1 FROM core.institution_links z WHERE z.tenant_id=t AND z.party_id=c.customer_id AND z.institution_id=p_institution AND z.valid_from<=d AND (z.valid_until IS NULL OR z.valid_until>d))
 AND (
 (o.total=0 AND EXISTS (SELECT 1 FROM business.commercial_offer_promotions cp WHERE cp.tenant_id=t AND cp.id=ol.promotion_id AND cp.offer_id=ol.offer_id AND cp.kind='courtesy' AND cp.discount_bp=10000))
 OR (o.total>0 AND EXISTS (SELECT 1 FROM business.infinitepay_checkouts k JOIN business.infinitepay_confirmations v ON v.tenant_id=k.tenant_id AND v.checkout_id=k.id WHERE k.tenant_id=t AND k.order_id=o.id AND k.proposal_id=o.proposal_id AND k.seller_id=c.seller_id AND k.amount_cents=o.total*100 AND v.amount_cents=k.amount_cents AND v.paid_cents>=v.amount_cents))
 );
 IF NOT FOUND THEN RETURN; END IF;
 device_ref:='display:'||p_institution::text||':'||p_channel::text||':'||p_screen::text;
 ref:='commercial-offer:'||x.offer_id::text||':line:'||x.lid::text;
 SELECT * INTO r FROM business.license_rights lr WHERE lr.tenant_id=t AND lr.contract_id=p_contract AND lr.proposal_line_id=p_line;
 IF FOUND THEN
   IF r.instrument_ref IS DISTINCT FROM ref OR r.module_id IS DISTINCT FROM p_module OR r.module_code IS DISTINCT FROM p_module_code OR r.status<>'registered' OR r.valid_from>d OR (r.valid_until IS NOT NULL AND r.valid_until<d) OR r.valid_until IS DISTINCT FROM x.valid_until OR r.commercial_quantity<>x.quantity THEN RETURN; END IF;
   rid:=r.id;
 ELSE
   SELECT cr.right_id INTO rid FROM business.create_license_right(p_contract,p_line,p_module,p_module_code,'screen',d,x.valid_until,ref,p_operation) cr;
   IF rid IS NULL THEN RETURN; END IF;
 END IF;
 SELECT * INTO a FROM business.license_allocations la WHERE la.tenant_id=t AND la.right_id=rid AND la.beneficiary_kind='device' AND la.beneficiary_ref=device_ref AND la.status='allocated';
 IF FOUND THEN
   IF a.authorization_ref IS DISTINCT FROM ref OR a.quantity<>p_quantity THEN RAISE EXCEPTION 'commercial allocation conflicts with an existing source' USING ERRCODE='23514'; END IF;
   aid:=a.id; was_reused:=true;
 ELSE
 -- A released allocation is historical evidence, not a request to silently restore access.
 IF EXISTS (SELECT 1 FROM business.license_allocations la WHERE la.tenant_id=t AND la.right_id=rid AND la.beneficiary_ref=device_ref AND la.beneficiary_kind='device' AND la.status='released') THEN RAISE EXCEPTION 'released allocation requires reviewed amendment' USING ERRCODE='23514'; END IF;
 SELECT al.allocation_id INTO aid FROM business.allocate_license(rid,'device',NULL,device_ref,p_quantity,ref,p_scope,p_operation) al;
 -- Error rolls back the right creation as well, so no partial allocation is committed.
 IF aid IS NULL THEN RAISE EXCEPTION 'commercial allocation unavailable' USING ERRCODE='23514'; END IF;
 END IF;
 INSERT INTO business.display_screen_allocations(tenant_id,allocation_id,institution_id,channel_id,screen_id) VALUES(t,aid,p_institution,p_channel,p_screen) ON CONFLICT ON CONSTRAINT display_screen_allocations_pkey DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM business.display_screen_allocations s WHERE s.tenant_id=t AND s.allocation_id=aid AND s.institution_id=p_institution AND s.channel_id=p_channel AND s.screen_id=p_screen) THEN RAISE EXCEPTION 'screen binding mismatch' USING ERRCODE='23514'; END IF;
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
REVOKE EXECUTE ON FUNCTION business.register_commercial_display_screen(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,uuid[],uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.register_commercial_display_screen(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,uuid[],uuid) TO anna_business_runtime;

CREATE OR REPLACE VIEW business.master_commercial_candidates AS
 SELECT a.id AS allocation_id,a.tenant_id,COALESCE(a.institution_id,s.institution_id) AS institution_id,r.module_id,r.module_code,
 c.id AS contract_id,r.id AS right_id,LEAST(r.valid_until,c.valid_until,c.ended_on) AS valid_until,CASE WHEN a.beneficiary_kind='device' THEN 'screen' ELSE 'institution' END AS scope_kind,s.channel_id,s.screen_id
 FROM business.license_allocations a
 LEFT JOIN business.display_screen_allocations s ON s.allocation_id=a.id AND s.tenant_id=a.tenant_id
 JOIN business.license_rights r ON r.tenant_id=a.tenant_id AND r.id=a.right_id
 JOIN business.contracts c ON c.tenant_id=r.tenant_id AND c.id=r.contract_id
 JOIN business.commercial_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id
 JOIN business.offer_proposal_links ol ON ol.tenant_id=o.tenant_id AND ol.proposal_id=o.proposal_id AND ol.customer_id=c.customer_id
 JOIN business.tenants t ON t.id=a.tenant_id AND t.kind='internal' AND t.status='active'
 JOIN public.institutions i ON i.id=COALESCE(a.institution_id,s.institution_id) AND i.status='active'
 JOIN public.modules m ON m.id=r.module_id AND m.code=r.module_code AND m.code='anna-display' AND m.status='available'
 CROSS JOIN (SELECT (now() AT TIME ZONE 'America/Fortaleza')::date AS today) clock
 WHERE ((a.beneficiary_kind='institution' AND a.institution_id IS NOT NULL AND s.allocation_id IS NULL AND r.commercial_unit='institution' AND ol.offer_snapshot->>'scope_unit'='institution') OR (a.beneficiary_kind='device' AND s.allocation_id IS NOT NULL AND a.beneficiary_ref='display:'||s.institution_id::text||':'||s.channel_id::text||':'||s.screen_id::text AND r.commercial_unit='device' AND ol.offer_snapshot->>'scope_unit'='screen')) AND a.status='allocated' AND a.quantity=1
 AND r.status='registered' AND r.capacity IS NOT NULL
 AND c.status='active' AND c.signed_on IS NOT NULL AND c.contract_kind IN ('license','mixed')
 AND c.valid_from<=clock.today AND r.valid_from<=clock.today
 AND (LEAST(r.valid_until,c.valid_until,c.ended_on) IS NULL OR LEAST(r.valid_until,c.valid_until,c.ended_on)>=clock.today)
 AND r.instrument_ref='commercial-offer:'||ol.offer_id::text||':line:'||r.proposal_line_id::text
 AND a.authorization_ref=r.instrument_ref
 AND EXISTS (SELECT 1 FROM business.connect_events e WHERE e.tenant_id=a.tenant_id AND e.source='business' AND e.event_type='commercial-entitlement.review.v1' AND e.event_key='commercial-entitlement.review.v1:'||a.id::text AND e.entity_id=a.id)
 AND (SELECT COALESCE(sum(z.quantity),0) FROM business.license_allocations z WHERE z.tenant_id=r.tenant_id AND z.right_id=r.id AND z.status='allocated')<=r.capacity
 AND EXISTS(SELECT 1 FROM core.institution_links z WHERE z.tenant_id=c.tenant_id AND z.party_id=c.customer_id AND z.institution_id=COALESCE(a.institution_id,s.institution_id) AND z.valid_from<=clock.today AND (z.valid_until IS NULL OR z.valid_until>clock.today))
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ol.offer_snapshot->'items')='array' THEN ol.offer_snapshot->'items' ELSE '[]'::jsonb END) x WHERE x->>'item_id'=r.item_id::text AND x->>'module_id'=r.module_id::text AND x->>'module_code'=r.module_code AND x->'quantity'=to_jsonb(r.commercial_quantity))
 AND ((o.total=0 AND EXISTS(SELECT 1 FROM business.commercial_offer_promotions p WHERE p.tenant_id=ol.tenant_id AND p.id=ol.promotion_id AND p.offer_id=ol.offer_id AND p.kind='courtesy' AND p.discount_bp=10000))
 OR (o.total>0 AND EXISTS(SELECT 1 FROM business.infinitepay_checkouts k JOIN business.infinitepay_confirmations v ON v.tenant_id=k.tenant_id AND v.checkout_id=k.id WHERE k.tenant_id=o.tenant_id AND k.order_id=o.id AND k.proposal_id=o.proposal_id AND k.seller_id=c.seller_id AND k.amount_cents=o.total*100 AND v.amount_cents=k.amount_cents AND v.paid_cents>=v.amount_cents)));
CREATE OR REPLACE VIEW business.master_commercial_active AS
 SELECT c.allocation_id,c.institution_id,c.module_id,c.scope_kind,c.channel_id,c.screen_id
 FROM business.master_commercial_candidates c
 JOIN LATERAL (SELECT d.action,d.institution_id,d.module_id FROM business.master_commercial_decisions d WHERE d.allocation_id=c.allocation_id ORDER BY d.created_at DESC,d.id DESC LIMIT 1) decision ON decision.action='approve' AND decision.institution_id=c.institution_id AND decision.module_id=c.module_id;
CREATE OR REPLACE VIEW business.master_effective_institution_modules AS
 SELECT institution_id,module_id,bool_or(manual_enabled) AS manual_enabled,bool_or(commercial_enabled) AS commercial_enabled,bool_or(manual_enabled OR commercial_enabled) AS enabled
 FROM (SELECT institution_id,module_id,enabled AS manual_enabled,false AS commercial_enabled FROM public.institution_modules
 UNION ALL SELECT institution_id,module_id,false,true FROM business.master_commercial_active) s
 GROUP BY institution_id,module_id;
REVOKE ALL ON business.master_commercial_candidates,business.master_commercial_active,business.master_effective_institution_modules FROM PUBLIC,anna_business_runtime,authenticated;

-- Existing manual or institution-wide grants permit all screens in that institution. Screen-only rights permit exact tuples.
CREATE OR REPLACE FUNCTION business.master_display_screen_allowed(p_institution uuid,p_channel uuid,p_screen uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,business,public AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.institutions i JOIN public.modules m ON m.code='anna-display' AND m.status='available'
  WHERE i.id=p_institution AND i.status='active'
  AND (i.parent_institution_id IS NULL OR EXISTS(
   SELECT 1 FROM public.institutions p JOIN business.master_effective_institution_modules e ON e.institution_id=p.id AND e.module_id=m.id AND e.enabled WHERE p.id=i.parent_institution_id AND p.status='active'))
  AND (EXISTS(SELECT 1 FROM public.institution_modules im WHERE im.institution_id=i.id AND im.module_id=m.id AND im.enabled)
   OR EXISTS(SELECT 1 FROM business.master_commercial_active a WHERE a.institution_id=i.id AND a.module_id=m.id AND (a.scope_kind='institution' OR (a.scope_kind='screen' AND a.channel_id=p_channel AND a.screen_id=p_screen))))
 );
$$;
REVOKE EXECUTE ON FUNCTION business.master_display_screen_allowed(uuid,uuid,uuid) FROM PUBLIC,anna_business_runtime,authenticated;
