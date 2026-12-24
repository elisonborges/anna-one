-- 084: recibo idempotente do ciclo comercial. Não altera registros anteriores.
-- Payload normalizado recebe apenas hash; resposta preserva IDs/revisões/códigos, não PII ou valores.
CREATE TABLE business.commercial_command_receipts (
 tenant_id uuid NOT NULL REFERENCES business.tenants(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN ('category_create','item_create','item_update','list_create','price_create','price_close','opportunity_create','opportunity_update','interaction_create','proposal_create','proposal_advance')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE business.commercial_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.commercial_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY commercial_receipt_read ON business.commercial_command_receipts FOR SELECT TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true)
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=commercial_command_receipts.tenant_id AND m.user_id=commercial_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
);
CREATE POLICY commercial_receipt_insert ON business.commercial_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=commercial_command_receipts.tenant_id AND m.user_id=commercial_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
);
CREATE POLICY commercial_receipt_finish ON business.commercial_command_receipts FOR UPDATE TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=commercial_command_receipts.tenant_id AND m.user_id=commercial_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
) WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=commercial_command_receipts.tenant_id AND m.user_id=commercial_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
);
REVOKE ALL ON business.commercial_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.commercial_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.commercial_command_receipts TO anna_business_runtime;

-- Dispatcher explícito (sem SQL dinâmico). Reserva, operação nativa, auditoria e recibo são atômicos.
CREATE FUNCTION business.run_commercial_command(p_kind text,p_request uuid,p_payload jsonb)
RETURNS TABLE(item jsonb,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE
 v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;
 v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_fingerprint text;
 v_role text;
 v_count integer;
 v_old business.commercial_command_receipts%ROWTYPE;
 v_result jsonb;
BEGIN
 SELECT m.role INTO v_role FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=v_tenant AND m.user_id=v_actor AND m.active AND t.kind='internal' AND t.status='active';
 IF v_role IS NULL OR v_role NOT IN ('owner','registry_editor') OR
  (p_kind='proposal_advance' AND p_payload->>'status' IN ('approved','rejected','converted') AND v_role<>'owner')
 THEN RAISE EXCEPTION 'Comando comercial não autorizado' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('category_create','item_create','item_update','list_create','price_create','price_close','opportunity_create','opportunity_update','interaction_create','proposal_create','proposal_advance')
 OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>32768
 THEN RAISE EXCEPTION 'Comando comercial inválido' USING ERRCODE='22023'; END IF;
 v_fingerprint:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.commercial_command_receipts(tenant_id,actor_id,request_id,operation,fingerprint)
 VALUES(v_tenant,v_actor,p_request,p_kind,v_fingerprint) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.commercial_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Operação concorrente; consulte o cadastro' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.fingerprint<>v_fingerprint THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0841'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind
 WHEN 'category_create' THEN
  SELECT jsonb_build_object('category_id',x.category_id) INTO v_result FROM business.create_catalog_category(p_payload->>'name',p_request) x;
 WHEN 'item_create' THEN
  SELECT jsonb_build_object('item_id',x.item_id,'item_code',x.item_code::text) INTO v_result FROM business.create_catalog_item((p_payload->>'category_id')::uuid,p_payload->>'kind',p_payload->>'name',p_payload->>'description',p_payload->>'unit',p_request) x;
 WHEN 'item_update' THEN
  SELECT jsonb_build_object('item_id',x.item_id,'new_revision',x.new_revision) INTO v_result FROM business.update_catalog_item((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,(p_payload->>'category_id')::uuid,p_payload->>'name',p_payload->>'description',p_payload->>'unit',p_payload->>'status',p_request) x;
 WHEN 'list_create' THEN
  SELECT jsonb_build_object('list_id',x.list_id) INTO v_result FROM business.create_price_list((p_payload->>'seller_id')::uuid,p_payload->>'name',p_payload->>'segment',p_payload->>'payment_terms',p_request) x;
 WHEN 'price_create' THEN
  SELECT jsonb_build_object('entry_id',x.entry_id) INTO v_result FROM business.add_price_entry((p_payload->>'list_id')::uuid,(p_payload->>'item_id')::uuid,(p_payload->>'unit_price')::numeric,(p_payload->>'valid_from')::date,(p_payload->>'valid_until')::date,p_request) x;
 WHEN 'price_close' THEN
  SELECT jsonb_build_object('entry_id',x.entry_id) INTO v_result FROM business.close_price_entry((p_payload->>'id')::uuid,(p_payload->>'valid_until')::date,p_payload->>'reason',p_request) x;
 WHEN 'opportunity_create' THEN
  SELECT jsonb_build_object('opportunity_id',x.opportunity_id) INTO v_result FROM business.create_opportunity((p_payload->>'party_id')::uuid,p_payload->>'title',(p_payload->>'estimated_value')::numeric,(p_payload->>'expected_close')::date,(p_payload->>'next_followup')::date,p_request) x;
 WHEN 'opportunity_update' THEN
  SELECT jsonb_build_object('opportunity_id',x.opportunity_id,'new_revision',x.new_revision) INTO v_result FROM business.update_opportunity((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,p_payload->>'title',p_payload->>'stage',(p_payload->>'estimated_value')::numeric,(p_payload->>'expected_close')::date,(p_payload->>'next_followup')::date,p_payload->>'loss_reason',p_request) x;
 WHEN 'interaction_create' THEN
  SELECT jsonb_build_object('interaction_id',x.interaction_id) INTO v_result FROM business.add_crm_interaction((p_payload->>'id')::uuid,p_payload->>'channel',(p_payload->>'interaction_date')::date,p_payload->>'summary',p_request) x;
 WHEN 'proposal_create' THEN
  SELECT jsonb_build_object('proposal_id',x.proposal_id,'proposal_code',x.proposal_code::text) INTO v_result FROM business.create_proposal((p_payload->>'customer_id')::uuid,(p_payload->>'list_id')::uuid,(p_payload->>'opportunity_id')::uuid,p_payload->>'title',(p_payload->>'valid_until')::date,p_payload->>'payment_terms',p_payload->>'notes',p_payload->'lines',p_request) x;
 WHEN 'proposal_advance' THEN
  SELECT jsonb_build_object('proposal_id',x.proposal_id,'new_status',x.new_status,'new_revision',x.new_revision,'order_id',x.order_id,'order_code',x.order_code::text) INTO v_result FROM business.advance_proposal((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,p_payload->>'status',p_payload->>'reference',p_request) x;
 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras comerciais' USING ERRCODE='P0842'; END IF;
 UPDATE business.commercial_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Não foi possível confirmar o recibo' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_commercial_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_commercial_command(text,uuid,jsonb) TO anna_business_runtime;
