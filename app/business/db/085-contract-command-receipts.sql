-- 085: recibos contratuais e vinculação de licença à oferta congelada. Sem alterações de linhas anteriores.
-- Somente hash e recibo mínimo (IDs/códigos e, para proposta de oferta, total comercial).
CREATE TABLE business.contract_command_receipts (
 tenant_id uuid NOT NULL REFERENCES business.tenants(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN ('contract_create','contract_advance','amendment_create','amendment_decide','right_create','right_revoke','allocation_create','allocation_release','offer_create','offer_propose','offer_promotion','offer_revoke')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE business.contract_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.contract_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY contract_receipt_read ON business.contract_command_receipts FOR SELECT TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true)
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=contract_command_receipts.tenant_id AND m.user_id=contract_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
);
CREATE POLICY contract_receipt_insert ON business.contract_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=contract_command_receipts.tenant_id AND m.user_id=contract_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
);
CREATE POLICY contract_receipt_finish ON business.contract_command_receipts FOR UPDATE TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=contract_command_receipts.tenant_id AND m.user_id=contract_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
) WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=contract_command_receipts.tenant_id AND m.user_id=contract_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
);
REVOKE ALL ON business.contract_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.contract_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.contract_command_receipts TO anna_business_runtime;

-- Dispatcher explícito (sem SQL dinâmico). Reserva, operação nativa, auditoria e recibo são atômicos.
CREATE FUNCTION business.run_contract_command(p_kind text,p_request uuid,p_payload jsonb)
RETURNS TABLE(item jsonb,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE
 v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;
 v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_fingerprint text;
 v_role text;
 v_count integer;
 v_old business.contract_command_receipts%ROWTYPE;
 v_result jsonb;
BEGIN
 SELECT m.role INTO v_role FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=v_tenant AND m.user_id=v_actor AND m.active AND t.kind='internal' AND t.status='active';
 IF v_role IS NULL OR v_role NOT IN ('owner','registry_editor') OR
  (v_role<>'owner' AND NOT (p_kind IN ('contract_create','amendment_create') OR (p_kind='contract_advance' AND p_payload->>'status'='submitted')))
 THEN RAISE EXCEPTION 'Comando contratual não autorizado' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('contract_create','contract_advance','amendment_create','amendment_decide','right_create','right_revoke','allocation_create','allocation_release','offer_create','offer_propose','offer_promotion','offer_revoke')
 OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>32768
 THEN RAISE EXCEPTION 'Comando contratual inválido' USING ERRCODE='22023'; END IF;
 v_fingerprint:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.contract_command_receipts(tenant_id,actor_id,request_id,operation,fingerprint)
 VALUES(v_tenant,v_actor,p_request,p_kind,v_fingerprint) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.contract_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Operação concorrente; consulte o cadastro' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.fingerprint<>v_fingerprint THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0841'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind
 WHEN 'contract_create' THEN
  SELECT jsonb_build_object('contract_id',x.contract_id,'contract_code',x.contract_code::text) INTO v_result FROM business.create_contract((p_payload->>'order_id')::uuid,(p_payload->>'payer_id')::uuid,p_payload->>'title',p_payload->>'contract_kind',(p_payload->>'valid_from')::date,(p_payload->>'valid_until')::date,p_payload->>'payment_terms',p_payload->>'instrument_ref',p_payload->>'notes',p_request) x;
 WHEN 'contract_advance' THEN
  SELECT jsonb_build_object('contract_id',x.contract_id,'new_status',x.new_status,'new_revision',x.new_revision) INTO v_result FROM business.advance_contract((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,p_payload->>'status',p_payload->>'reference',(p_payload->>'signed_on')::date,p_request) x;
 WHEN 'amendment_create' THEN
  SELECT jsonb_build_object('amendment_id',x.amendment_id,'amendment_code',x.amendment_code::text) INTO v_result FROM business.create_contract_amendment((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,p_payload->>'kind',(p_payload->>'total')::numeric,p_payload->>'terms',(p_payload->>'until')::date,p_payload->>'reason',p_request) x;
 WHEN 'amendment_decide' THEN
  SELECT jsonb_build_object('amendment_id',x.amendment_id,'new_status',x.new_status,'contract_id',x.contract_id) INTO v_result FROM business.decide_contract_amendment((p_payload->>'id')::uuid,p_payload->>'decision',p_payload->>'reference',(p_payload->>'signed_on')::date,p_request) x;
 WHEN 'right_create' THEN
  SELECT jsonb_build_object('right_id',x.right_id,'right_code',x.right_code::text) INTO v_result FROM business.create_license_right((p_payload->>'contract_id')::uuid,(p_payload->>'line_id')::uuid,(p_payload->>'module_id')::uuid,p_payload->>'module_code',p_payload->>'scope_label',(p_payload->>'valid_from')::date,(p_payload->>'valid_until')::date,p_payload->>'reference',p_request) x;
 WHEN 'right_revoke' THEN
  SELECT jsonb_build_object('right_id',x.right_id) INTO v_result FROM business.revoke_license_right((p_payload->>'id')::uuid,p_payload->>'reason',p_request) x;
 WHEN 'allocation_create' THEN
  SELECT jsonb_build_object('allocation_id',x.allocation_id,'allocation_code',x.allocation_code::text) INTO v_result FROM business.allocate_license((p_payload->>'right_id')::uuid,p_payload->>'kind',(p_payload->>'target_id')::uuid,p_payload->>'ref',(p_payload->>'quantity')::integer,p_payload->>'authorization',ARRAY(SELECT jsonb_array_elements_text(p_payload->'scope')::uuid),p_request) x;
 WHEN 'allocation_release' THEN
  SELECT jsonb_build_object('allocation_id',x.allocation_id) INTO v_result FROM business.release_license_allocation((p_payload->>'id')::uuid,p_payload->>'reason',ARRAY(SELECT jsonb_array_elements_text(p_payload->'scope')::uuid),p_request) x;
 WHEN 'offer_create' THEN
  SELECT jsonb_build_object('offer_id',x.offer_id) INTO v_result FROM business.create_commercial_offer((p_payload->>'seller_id')::uuid,(p_payload->>'list_id')::uuid,p_payload->>'code',p_payload->>'name',p_payload->>'kind',p_payload->>'scope_unit',(p_payload->>'min_quantity')::integer,(p_payload->>'max_quantity')::integer,(p_payload->>'valid_from')::date,(p_payload->>'valid_until')::date,(p_payload->>'discount_bp')::integer,p_payload->'items',p_request) x;
 WHEN 'offer_propose' THEN
  SELECT jsonb_build_object('proposal_id',x.proposal_id,'proposal_code',x.proposal_code::text,'total',x.total::text) INTO v_result FROM business.create_offer_proposal((p_payload->>'id')::uuid,(p_payload->>'customer_id')::uuid,(p_payload->>'quantity')::integer,p_payload->>'coupon',p_request) x;
 WHEN 'offer_promotion' THEN
  SELECT jsonb_build_object('promotion_id',x.promotion_id) INTO v_result FROM business.add_offer_promotion((p_payload->>'id')::uuid,p_payload->>'code',p_payload->>'kind',(p_payload->>'discount_bp')::integer,(p_payload->>'valid_from')::date,(p_payload->>'valid_until')::date,p_payload->>'reason',p_request) x;
 WHEN 'offer_revoke' THEN
  SELECT jsonb_build_object('offer_id',x.offer_id) INTO v_result FROM business.revoke_commercial_offer((p_payload->>'id')::uuid,p_payload->>'reason',p_request) x;
 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras contratuais' USING ERRCODE='P0842'; END IF;
 UPDATE business.contract_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Não foi possível confirmar o recibo' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_contract_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_contract_command(text,uuid,jsonb) TO anna_business_runtime;

-- Licença derivada de oferta deve manter módulo/código e quantidade congelados.
-- Mantém licenças antigas intactas; direitos manuais de propostas sem oferta continuam possíveis.
CREATE FUNCTION business.enforce_frozen_offer_license()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE snapshot jsonb; matched boolean;
BEGIN
 SELECT ol.offer_snapshot INTO snapshot FROM business.contracts c
 JOIN business.commercial_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id
 JOIN business.offer_proposal_links ol ON ol.tenant_id=o.tenant_id AND ol.proposal_id=o.proposal_id
 WHERE c.tenant_id=NEW.tenant_id AND c.id=NEW.contract_id;
 IF FOUND THEN
  SELECT EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(snapshot->'items')='array' THEN snapshot->'items' ELSE '[]'::jsonb END) x
   WHERE x->>'item_id'=NEW.item_id::text AND x->>'module_id' IS NOT DISTINCT FROM NEW.module_id::text
   AND x->>'module_code' IS NOT DISTINCT FROM NEW.module_code AND x->'quantity'=to_jsonb(NEW.commercial_quantity)) INTO matched;
  IF NOT matched THEN RAISE EXCEPTION 'Licença incompatível com a oferta contratada' USING ERRCODE='P0842'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.enforce_frozen_offer_license() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.enforce_frozen_offer_license() TO anna_business_runtime;
CREATE TRIGGER license_frozen_offer_guard BEFORE INSERT ON business.license_rights FOR EACH ROW EXECUTE FUNCTION business.enforce_frozen_offer_license();

-- Corrige coluna created_by sem valor no INSERT original de 074.
CREATE OR REPLACE FUNCTION business.create_commercial_offer(p_seller uuid,p_list uuid,p_code text,p_name text,p_kind text,p_scope text,p_min integer,p_max integer,p_from date,p_until date,p_discount integer,p_items jsonb,p_op uuid)
RETURNS TABLE(offer_id uuid) LANGUAGE plpgsql SECURITY INVOKER AS $fn$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid; a uuid:=current_setting('anna.actor_id',true)::uuid; new_id uuid; n integer; inserted integer;
BEGIN
 IF NOT COALESCE(business.hr_admin(t),false) THEN RETURN; END IF;
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RETURN; END IF;
 n:=jsonb_array_length(p_items);
 IF n NOT BETWEEN 1 AND 20 OR (p_kind='plan' AND n<>1) OR (p_kind='bundle' AND n<2) THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM business.price_lists l JOIN core.parties p ON p.tenant_id=l.tenant_id AND p.id=l.seller_id WHERE l.tenant_id=t AND l.id=p_list AND l.seller_id=p_seller AND p.status='active') THEN RETURN; END IF;
 INSERT INTO business.commercial_offers(tenant_id,seller_id,list_id,code,name,kind,scope_unit,min_quantity,max_quantity,valid_from,valid_until,discount_bp,operation_id,created_by)
 VALUES(t,p_seller,p_list,p_code,btrim(p_name),p_kind,p_scope,p_min,p_max,p_from,p_until,p_discount,p_op,a) ON CONFLICT DO NOTHING RETURNING id INTO new_id;
 IF new_id IS NULL THEN RETURN; END IF;
 INSERT INTO business.commercial_offer_items(tenant_id,offer_id,item_id,list_id,price_from,quantity,module_id,module_code)
 SELECT t,new_id,i.id,p_list,e.valid_from,x.quantity,x.module_id,x.module_code
 FROM jsonb_to_recordset(p_items) AS x(item_id uuid,price_from date,quantity integer,module_id uuid,module_code text)
 JOIN business.catalog_items i ON i.tenant_id=t AND i.id=x.item_id AND i.status='active'
 JOIN business.price_entries e ON e.tenant_id=t AND e.list_id=p_list AND e.item_id=i.id AND e.valid_from=x.price_from AND e.unit=i.unit
 WHERE e.valid_from<=p_from AND (e.valid_until IS NULL OR e.valid_until>=p_until) AND (x.module_id IS NULL OR i.kind='license');
 GET DIAGNOSTICS inserted=ROW_COUNT;
 IF inserted<>n THEN RAISE EXCEPTION 'offer_items_invalid' USING ERRCODE='23514'; END IF;
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 VALUES(t,a,'commercial_offer',new_id,'create',p_op,jsonb_build_object('code',p_code,'items',n));
 RETURN QUERY SELECT new_id;
END $fn$;
