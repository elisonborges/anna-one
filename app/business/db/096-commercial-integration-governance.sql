-- Etapa 15: piloto AnnA One, proveniência dos eventos comerciais e decisões Master.
-- Nenhuma concessão, vínculo manual ou dado existente é modificado.
CREATE FUNCTION business.guard_commercial_connect_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.event_type NOT LIKE 'commercial-entitlement.%' AND lower(NEW.event_key) NOT LIKE 'commercial-entitlement.%' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF session_user='anna_business_runtime' OR OLD.event_type<>'commercial-entitlement.review.v1' OR NEW.status<>'reconciled' OR OLD.status NOT IN ('queued','failed')
   OR NOT EXISTS(SELECT 1 FROM business.master_commercial_decisions d WHERE d.allocation_id=OLD.entity_id AND NEW.result_reference='Master decision '||d.id::text AND d.actor_id::text=current_setting('anna.actor_id',true))
  THEN RAISE EXCEPTION 'Evento comercial exige decisão Master comprovada' USING ERRCODE='P0962'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.event_type='commercial-entitlement.review.v1' THEN
  IF NEW.source<>'business' OR NEW.event_key IS DISTINCT FROM 'commercial-entitlement.review.v1:'||NEW.entity_id::text
   OR NOT EXISTS(SELECT 1 FROM business.license_allocations a JOIN business.license_rights r ON r.tenant_id=a.tenant_id AND r.id=a.right_id
    JOIN business.contracts c ON c.tenant_id=r.tenant_id AND c.id=r.contract_id
    JOIN business.commercial_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id
    JOIN business.offer_proposal_links ol ON ol.tenant_id=o.tenant_id AND ol.proposal_id=o.proposal_id
    LEFT JOIN business.display_screen_allocations s ON s.tenant_id=a.tenant_id AND s.allocation_id=a.id
    WHERE a.tenant_id=NEW.tenant_id AND a.id=NEW.entity_id AND a.status='allocated' AND r.status='registered' AND r.module_code='anna-display'
    AND COALESCE(a.institution_id,s.institution_id)='2a17b944-5d32-426a-b73d-8ae2a870db86'::uuid
    AND r.instrument_ref='commercial-offer:'||ol.offer_id::text||':line:'||r.proposal_line_id::text AND a.authorization_ref=r.instrument_ref AND NEW.reference=r.instrument_ref
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(ol.offer_snapshot->'items')='array' THEN ol.offer_snapshot->'items' ELSE '[]'::jsonb END) x WHERE x->>'item_id'=r.item_id::text AND x->>'module_id'=r.module_id::text AND x->>'module_code'=r.module_code AND x->'quantity'=to_jsonb(r.commercial_quantity)))
  THEN RAISE EXCEPTION 'Origem comercial ou piloto incompatível' USING ERRCODE='P0962'; END IF;
 ELSIF NEW.event_type='commercial-entitlement.decision.v1' THEN
  IF session_user='anna_business_runtime' OR NEW.source<>'master' OR NOT EXISTS(SELECT 1 FROM business.master_commercial_decisions d JOIN business.license_allocations a ON a.id=d.allocation_id
   WHERE a.tenant_id=NEW.tenant_id AND d.allocation_id=NEW.entity_id AND d.actor_id=NEW.created_by AND NEW.event_key='commercial-entitlement.decision.v1:'||d.id::text AND NEW.reference=d.action||':'||d.id::text)
  THEN RAISE EXCEPTION 'Evento sem decisão Master autêntica' USING ERRCODE='P0962'; END IF;
 ELSE RAISE EXCEPTION 'Tipo de evento comercial reservado' USING ERRCODE='P0962';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_commercial_connect_event() FROM PUBLIC;
CREATE TRIGGER connect_commercial_origin_guard BEFORE INSERT OR UPDATE ON business.connect_events FOR EACH ROW EXECUTE FUNCTION business.guard_commercial_connect_event();

CREATE OR REPLACE FUNCTION business.capture_connect_local_receipt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,business AS $$
BEGIN
 IF NEW.status<>'queued' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN IF OLD.status='queued' AND OLD.attempt=NEW.attempt THEN RETURN NEW; END IF; END IF;
 IF NOT COALESCE(business.hr_admin(NEW.tenant_id),false) AND NOT (
 NEW.event_type='commercial-entitlement.decision.v1' AND NEW.source='master' AND session_user<>'anna_business_runtime'
 AND EXISTS(SELECT 1 FROM public.platform_admins p WHERE p.user_id=NEW.created_by)
 AND EXISTS(SELECT 1 FROM business.master_commercial_decisions d WHERE d.allocation_id=NEW.entity_id AND d.actor_id=NEW.created_by AND NEW.event_key='commercial-entitlement.decision.v1:'||d.id::text)
 ) THEN RAISE EXCEPTION 'Acesso Connect necessário' USING ERRCODE='42501'; END IF;
 INSERT INTO business.connect_local_receipts(tenant_id,event_id,attempt,processed_by,mode)
 VALUES(NEW.tenant_id,NEW.id,NEW.attempt,current_setting('anna.actor_id',true)::uuid,'automatic')
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;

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
 IF p_institution IS DISTINCT FROM '2a17b944-5d32-426a-b73d-8ae2a870db86'::uuid OR NOT COALESCE(business.hr_admin(t),false) OR p_operation IS NULL OR p_quantity IS NULL OR p_quantity<1 OR p_quantity>999999 OR p_institution IS NULL OR NOT COALESCE(p_institution=ANY(p_scope),false) THEN RETURN; END IF;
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
 IF p_institution IS DISTINCT FROM '2a17b944-5d32-426a-b73d-8ae2a870db86'::uuid OR NOT COALESCE(business.hr_admin(t),false) OR p_operation IS NULL OR p_quantity IS NULL OR p_quantity<1 OR p_quantity>999999 OR p_institution IS NULL OR p_channel IS NULL OR p_screen IS NULL OR p_module_code IS DISTINCT FROM 'anna-display' OR NOT COALESCE(p_institution=ANY(p_scope),false) THEN RETURN; END IF;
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

-- 082: append a versioned decision event in existing Connect queue; no external delivery assumed.
CREATE OR REPLACE FUNCTION business.master_decide_commercial(p_actor uuid,p_allocation uuid,p_institution uuid,p_action text,p_reason text,p_operation uuid)
RETURNS TABLE(decision_id uuid,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,business,public AS $$
DECLARE old business.master_commercial_decisions%ROWTYPE; previous_action text; module uuid; result_id uuid; tenant uuid; review_id uuid; event_id uuid;
BEGIN
 IF p_actor IS NULL OR p_allocation IS NULL OR p_institution IS NULL OR p_operation IS NULL OR p_action IS NULL OR p_action NOT IN ('approve','revoke') OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 300 OR NOT EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=p_actor) THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_allocation::text,0));
 SELECT * INTO old FROM business.master_commercial_decisions d WHERE d.operation_id=p_operation;
 IF FOUND THEN
  IF old.actor_id=p_actor AND old.allocation_id=p_allocation AND old.institution_id=p_institution AND old.action=p_action AND old.reason=btrim(p_reason) THEN RETURN QUERY SELECT old.id,true; END IF;
  RETURN;
 END IF;
 SELECT d.action INTO previous_action FROM business.master_commercial_decisions d WHERE d.allocation_id=p_allocation ORDER BY d.created_at DESC,d.id DESC LIMIT 1;
 IF previous_action=p_action THEN RETURN; END IF;
 IF p_action='approve' THEN
  IF p_institution IS DISTINCT FROM '2a17b944-5d32-426a-b73d-8ae2a870db86'::uuid THEN RETURN; END IF;
  SELECT c.module_id INTO module FROM business.master_commercial_candidates c WHERE c.allocation_id=p_allocation AND c.institution_id=p_institution;
 ELSE
  SELECT d.module_id INTO module FROM business.master_commercial_decisions d WHERE d.allocation_id=p_allocation AND d.institution_id=p_institution AND d.action='approve' ORDER BY d.created_at DESC,d.id DESC LIMIT 1;
 END IF;
 IF module IS NULL THEN RETURN; END IF;
 SELECT a.tenant_id INTO tenant FROM business.license_allocations a JOIN business.tenants t ON t.id=a.tenant_id AND t.kind='internal' WHERE a.id=p_allocation;
 IF tenant IS NULL THEN RETURN; END IF;
 INSERT INTO business.master_commercial_decisions(allocation_id,institution_id,module_id,operation_id,actor_id,action,reason) VALUES(p_allocation,p_institution,module,p_operation,p_actor,p_action,btrim(p_reason)) RETURNING id INTO result_id;
 PERFORM set_config('anna.tenant_id',tenant::text,true);
 PERFORM set_config('anna.actor_id',p_actor::text,true);
 SELECT e.event_id INTO event_id FROM business.enqueue_connect_event('master','commercial-entitlement.decision.v1','commercial-entitlement.decision.v1:'||result_id::text,p_allocation,p_action||':'||result_id::text,p_operation) e;
 IF event_id IS NULL THEN RAISE EXCEPTION 'decision outbox unavailable' USING ERRCODE='23514'; END IF;
 SELECT e.id INTO review_id FROM business.connect_events e WHERE e.tenant_id=tenant AND e.source='business' AND e.event_key='commercial-entitlement.review.v1:'||p_allocation::text AND e.status='queued';
 IF review_id IS NOT NULL THEN
  PERFORM * FROM business.transition_connect_event(review_id,'reconcile','Master decision '||result_id::text,gen_random_uuid());
 END IF;
 RETURN QUERY SELECT result_id,false;
END;
$$;

REVOKE EXECUTE ON FUNCTION business.master_decide_commercial(uuid,uuid,uuid,text,text,uuid) FROM PUBLIC,anna_business_runtime,authenticated;

-- Recibos de operações locais: reaproveita o registro de ações, sem nova fila ou envio.
CREATE FUNCTION business.manual_connect_enqueue(p_source text,p_type text,p_key text,p_entity uuid,p_reference text,p_op uuid)
RETURNS TABLE(event_id uuid,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid;a uuid:=current_setting('anna.actor_id',true)::uuid; old record; result uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Transação serializável necessária' USING ERRCODE='40001'; END IF;
 IF NOT COALESCE(business.hr_admin(t),false) THEN RAISE EXCEPTION 'Acesso Connect necessário' USING ERRCODE='42501'; END IF;
 IF p_op IS NULL OR p_source NOT IN ('master','service_desk','teamhub','accounting','payments','mail','other') OR p_type LIKE 'commercial-entitlement.%' OR lower(btrim(p_key)) LIKE 'commercial-entitlement.%' THEN RAISE EXCEPTION 'Origem reservada' USING ERRCODE='P0962'; END IF;
 SELECT x.event_id,x.actor_id,x.action,e.source,e.event_type,e.event_key,e.entity_id,e.reference INTO old
 FROM business.connect_event_actions x JOIN business.connect_events e ON e.tenant_id=x.tenant_id AND e.id=x.event_id WHERE x.tenant_id=t AND x.operation_id=p_op;
 IF FOUND THEN
  IF old.actor_id=a AND old.action='enqueue' AND (old.source,old.event_type,old.event_key,old.entity_id,old.reference) IS NOT DISTINCT FROM (p_source,p_type,btrim(p_key),p_entity,btrim(p_reference)) THEN RETURN QUERY SELECT old.event_id,true; RETURN; END IF;
  RAISE EXCEPTION 'Identificador usado com outro conteúdo' USING ERRCODE='P0961';
 END IF;
 SELECT e.event_id INTO result FROM business.enqueue_connect_event(p_source,p_type,p_key,p_entity,p_reference,p_op) e;
 IF result IS NOT NULL THEN RETURN QUERY SELECT result,false; END IF;
END $$;
REVOKE ALL ON FUNCTION business.manual_connect_enqueue(text,text,text,uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.manual_connect_enqueue(text,text,text,uuid,text,uuid) TO anna_business_runtime;
CREATE FUNCTION business.manual_connect_transition(p_id uuid,p_action text,p_note text,p_op uuid)
RETURNS TABLE(event_id uuid,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid;a uuid:=current_setting('anna.actor_id',true)::uuid; old record;result uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Transação serializável necessária' USING ERRCODE='40001'; END IF;
 IF NOT COALESCE(business.hr_admin(t),false) THEN RAISE EXCEPTION 'Acesso Connect necessário' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM business.connect_events e WHERE e.tenant_id=t AND e.id=p_id AND e.event_type NOT LIKE 'commercial-entitlement.%' AND lower(e.event_key) NOT LIKE 'commercial-entitlement.%') THEN RAISE EXCEPTION 'Evento reservado ao Master ou indisponível' USING ERRCODE='P0962'; END IF;
 SELECT x.event_id,x.actor_id,x.action,x.note INTO old FROM business.connect_event_actions x WHERE x.tenant_id=t AND x.operation_id=p_op;
 IF FOUND THEN
  IF (old.event_id,old.actor_id,old.action,old.note) IS NOT DISTINCT FROM (p_id,a,p_action,btrim(p_note)) THEN RETURN QUERY SELECT old.event_id,true; RETURN; END IF;
  RAISE EXCEPTION 'Identificador usado com outro conteúdo' USING ERRCODE='P0961';
 END IF;
 SELECT e.event_id INTO result FROM business.transition_connect_event(p_id,p_action,p_note,p_op) e;
 IF result IS NOT NULL THEN RETURN QUERY SELECT result,false; END IF;
END $$;
REVOKE ALL ON FUNCTION business.manual_connect_transition(uuid,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.manual_connect_transition(uuid,text,text,uuid) TO anna_business_runtime;
