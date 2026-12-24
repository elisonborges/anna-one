-- 086: recibos idempotentes do ciclo financeiro. Não altera registros anteriores.
-- Payload normalizado recebe apenas hash; resposta preserva IDs/revisões/códigos, não PII ou valores.
CREATE TABLE business.financial_command_receipts (
 tenant_id uuid NOT NULL REFERENCES business.tenants(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN ('obligation_create','settlement_create','settlement_reverse','account_create','transfer_create','settlement_link','renegotiate','recurring_create','recurring_generate','recurring_close','reconcile','reconciliation_void')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE business.financial_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.financial_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY financial_receipt_read ON business.financial_command_receipts FOR SELECT TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true)
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=financial_command_receipts.tenant_id AND m.user_id=financial_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
);
CREATE POLICY financial_receipt_insert ON business.financial_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=financial_command_receipts.tenant_id AND m.user_id=financial_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
);
CREATE POLICY financial_receipt_finish ON business.financial_command_receipts FOR UPDATE TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=financial_command_receipts.tenant_id AND m.user_id=financial_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
) WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=financial_command_receipts.tenant_id AND m.user_id=financial_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
);
REVOKE ALL ON business.financial_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.financial_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.financial_command_receipts TO anna_business_runtime;

-- Dispatcher explícito (sem SQL dinâmico). Reserva, operação nativa, auditoria e recibo são atômicos.
CREATE FUNCTION business.run_financial_command(p_kind text,p_request uuid,p_payload jsonb)
RETURNS TABLE(item jsonb,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE
 v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;
 v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_fingerprint text;
 v_role text;
 v_count integer;
 v_old business.financial_command_receipts%ROWTYPE;
 v_result jsonb;
BEGIN
 SELECT m.role INTO v_role FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=v_tenant AND m.user_id=v_actor AND m.active AND t.kind='internal' AND t.status='active';
 IF v_role IS DISTINCT FROM 'owner'
 THEN RAISE EXCEPTION 'Comando financeiro não autorizado' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação financeira exige transação serializável' USING ERRCODE='40001'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('obligation_create','settlement_create','settlement_reverse','account_create','transfer_create','settlement_link','renegotiate','recurring_create','recurring_generate','recurring_close','reconcile','reconciliation_void')
 OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>32768
 THEN RAISE EXCEPTION 'Comando financeiro inválido' USING ERRCODE='22023'; END IF;
 v_fingerprint:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.financial_command_receipts(tenant_id,actor_id,request_id,operation,fingerprint)
 VALUES(v_tenant,v_actor,p_request,p_kind,v_fingerprint) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.financial_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Operação concorrente; consulte o cadastro' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.fingerprint<>v_fingerprint THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0861'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind
 WHEN 'obligation_create' THEN
  SELECT jsonb_build_object('obligation_id',x.obligation_id,'obligation_code',x.obligation_code::text) INTO v_result FROM business.create_financial_obligation(p_payload->>'direction',(p_payload->>'company_id')::uuid,(p_payload->>'counterparty_id')::uuid,(p_payload->>'contract_id')::uuid,(p_payload->>'revision')::integer,p_payload->>'title',p_payload->>'reference',(p_payload->>'amount')::numeric,(p_payload->>'issued_on')::date,(p_payload->>'first_due')::date,(p_payload->>'count')::integer,p_request) x;
 WHEN 'settlement_create' THEN
  SELECT jsonb_build_object('settlement_id',x.settlement_id,'settlement_code',x.settlement_code::text) INTO v_result FROM business.settle_financial_installment((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,(p_payload->>'principal')::numeric,(p_payload->>'discount')::numeric,(p_payload->>'interest')::numeric,(p_payload->>'fine')::numeric,(p_payload->>'settled_on')::date,p_payload->>'method',p_payload->>'reference',p_request) x;
 WHEN 'settlement_reverse' THEN
  SELECT jsonb_build_object('reversal_id',x.reversal_id) INTO v_result FROM business.reverse_financial_settlement((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,(p_payload->>'reversed_on')::date,p_payload->>'reason',p_request) x;
 WHEN 'account_create' THEN
  SELECT jsonb_build_object('account_id',x.account_id,'account_code',x.account_code::text) INTO v_result FROM business.create_treasury_account((p_payload->>'company_id')::uuid,p_payload->>'name',p_payload->>'kind',(p_payload->>'opening_on')::date,(p_payload->>'opening_balance')::numeric,p_payload->>'reference',p_request) x;
 WHEN 'transfer_create' THEN
  SELECT jsonb_build_object('transfer_id',x.transfer_id) INTO v_result FROM business.record_treasury_transfer((p_payload->>'source_id')::uuid,(p_payload->>'destination_id')::uuid,(p_payload->>'amount')::numeric,(p_payload->>'occurred_on')::date,p_payload->>'reference',p_request) x;
 WHEN 'settlement_link' THEN
  SELECT jsonb_build_object('link_id',x.link_id) INTO v_result FROM business.link_treasury_settlement((p_payload->>'settlement_id')::uuid,(p_payload->>'account_id')::uuid,p_request) x;
 WHEN 'renegotiate' THEN
  SELECT jsonb_build_object('obligation_id',x.obligation_id,'obligation_code',x.obligation_code::text) INTO v_result FROM business.renegotiate_financial_obligation((p_payload->>'obligation_id')::uuid,(p_payload->>'expected')::numeric,(p_payload->>'first_due')::date,(p_payload->>'count')::integer,p_payload->>'reason',p_payload->>'reference',p_request) x;
 WHEN 'recurring_create' THEN
  SELECT jsonb_build_object('rule_id',x.rule_id,'rule_code',x.rule_code::text) INTO v_result FROM business.create_financial_recurring_rule(p_payload->>'direction',(p_payload->>'company_id')::uuid,(p_payload->>'counterparty_id')::uuid,p_payload->>'title',p_payload->>'reference',(p_payload->>'amount')::numeric,(p_payload->>'first_due')::date,(p_payload->>'periods')::integer,p_request) x;
 WHEN 'recurring_generate' THEN
  SELECT jsonb_build_object('obligation_id',x.obligation_id,'obligation_code',x.obligation_code::text) INTO v_result FROM business.generate_financial_occurrence((p_payload->>'rule_id')::uuid,(p_payload->>'period_no')::integer,(p_payload->>'issued_on')::date,p_request) x;
 WHEN 'recurring_close' THEN
  SELECT jsonb_build_object('rule_id',x.rule_id) INTO v_result FROM business.close_financial_recurring_rule((p_payload->>'rule_id')::uuid,p_payload->>'reason',p_request) x;
 WHEN 'reconcile' THEN
  SELECT jsonb_build_object('reconciliation_id',x.reconciliation_id) INTO v_result FROM business.reconcile_treasury_movement((p_payload->>'account_id')::uuid,(p_payload->>'source_id')::uuid,p_payload->>'kind',(p_payload->>'statement_date')::date,(p_payload->>'statement_amount')::numeric,p_payload->>'statement_ref',p_payload->>'note',p_request) x;
 WHEN 'reconciliation_void' THEN
  SELECT jsonb_build_object('void_id',x.void_id) INTO v_result FROM business.void_treasury_reconciliation((p_payload->>'reconciliation_id')::uuid,p_payload->>'reason',p_request) x;
 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras financeiras' USING ERRCODE='P0862'; END IF;
 UPDATE business.financial_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Não foi possível confirmar o recibo' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_financial_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_financial_command(text,uuid,jsonb) TO anna_business_runtime;
