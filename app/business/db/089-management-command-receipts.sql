-- 089: recibos idempotentes em controladoria e diário gerencial.
-- Payload normalizado recebe apenas hash; resposta preserva IDs/revisões/códigos, não PII ou valores.
CREATE TABLE business.management_command_receipts (
 tenant_id uuid NOT NULL REFERENCES business.tenants(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN ('dimension_create','dimension_deactivate','allocation_create','budget_create','period_change','ledger_account','ledger_entry','ledger_reverse')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE business.management_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.management_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY management_receipt_read ON business.management_command_receipts FOR SELECT TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true)
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=management_command_receipts.tenant_id AND m.user_id=management_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
);
CREATE POLICY management_receipt_insert ON business.management_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=management_command_receipts.tenant_id AND m.user_id=management_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
);
CREATE POLICY management_receipt_finish ON business.management_command_receipts FOR UPDATE TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=management_command_receipts.tenant_id AND m.user_id=management_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
) WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=management_command_receipts.tenant_id AND m.user_id=management_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
);
REVOKE ALL ON business.management_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.management_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.management_command_receipts TO anna_business_runtime;

-- O fechamento preserva uma fotografia do diário da competência (movimentos, não saldo inicial).
-- A trava existente 069 serializa o fechamento e o diário; as apropriações e orçamentos
-- também devem executar em transação serializável para impedir alterações concorrentes.
CREATE TRIGGER management_allocation_serial BEFORE INSERT ON business.management_allocations
 FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER management_budget_serial BEFORE INSERT ON business.management_budgets
 FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE FUNCTION business.capture_management_ledger() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE totals jsonb;
BEGIN
 IF NEW.status='closed' THEN
  WITH entries AS (
    SELECT e.id,e.lines,e.reversal_of FROM business.ledger_entries e
    WHERE e.tenant_id=NEW.tenant_id AND e.company_id=NEW.company_id
      AND e.posted_on>=NEW.period_on AND e.posted_on<NEW.period_on+interval '1 month'
  ), movements AS (
    SELECT l->>'account_id' account_id,
      COALESCE(sum((l->>'amount')::numeric) FILTER(WHERE l->>'side'='debit'),0) debit,
      COALESCE(sum((l->>'amount')::numeric) FILTER(WHERE l->>'side'='credit'),0) credit
    FROM entries CROSS JOIN LATERAL jsonb_array_elements(lines) l GROUP BY l->>'account_id'
  )
  SELECT jsonb_build_object('entry_count',(SELECT count(*) FROM entries),
   'reversal_count',(SELECT count(*) FROM entries WHERE reversal_of IS NOT NULL),
   'debit',COALESCE(sum(debit),0)::text,'credit',COALESCE(sum(credit),0)::text,
   'accounts',COALESCE(jsonb_agg(jsonb_build_object('account_id',account_id,'debit',debit::text,'credit',credit::text) ORDER BY account_id),'[]'::jsonb)) INTO totals FROM movements;
  NEW.snapshot:=NEW.snapshot||jsonb_build_object('ledger',totals);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.capture_management_ledger() FROM PUBLIC;
CREATE TRIGGER zz_management_ledger_snapshot BEFORE INSERT ON business.management_period_events
 FOR EACH ROW EXECUTE FUNCTION business.capture_management_ledger();
CREATE FUNCTION business.run_management_command(p_kind text,p_request uuid,p_payload jsonb)
RETURNS TABLE(item jsonb,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE
 v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;
 v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_fingerprint text;
 v_role text;
 v_count integer;
 v_old business.management_command_receipts%ROWTYPE;
 v_result jsonb;
BEGIN
 SELECT m.role INTO v_role FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=v_tenant AND m.user_id=v_actor AND m.active AND t.kind='internal' AND t.status='active';
 IF v_role IS DISTINCT FROM 'owner'
 THEN RAISE EXCEPTION 'Comando gerencial não autorizado' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação gerencial exige transação serializável' USING ERRCODE='40001'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('dimension_create','dimension_deactivate','allocation_create','budget_create','period_change','ledger_account','ledger_entry','ledger_reverse')
 OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>65536
 THEN RAISE EXCEPTION 'Comando gerencial inválido' USING ERRCODE='22023'; END IF;
 v_fingerprint:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.management_command_receipts(tenant_id,actor_id,request_id,operation,fingerprint)
 VALUES(v_tenant,v_actor,p_request,p_kind,v_fingerprint) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.management_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Operação concorrente; consulte o cadastro' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.fingerprint<>v_fingerprint THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0891'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind

 WHEN 'dimension_create' THEN
 SELECT jsonb_build_object('dimension_id',x.dimension_id) INTO v_result FROM business.create_management_dimension((p_payload->>'company_id')::uuid,p_payload->>'kind',p_payload->>'code',p_payload->>'name',p_payload->>'direction',p_payload->>'accounting_reference',p_payload->>'notes',p_request) x;
 WHEN 'dimension_deactivate' THEN
 SELECT jsonb_build_object('dimension_id',x.dimension_id) INTO v_result FROM business.deactivate_management_dimension((p_payload->>'id')::uuid,p_payload->>'reason',p_request) x;
 WHEN 'allocation_create' THEN
 SELECT jsonb_build_object('allocation_id',x.allocation_id,'revision',x.revision) INTO v_result FROM business.create_management_allocation((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,(p_payload->>'competence_on')::date,p_payload->'lines',p_payload->>'reason',p_request) x;
 WHEN 'budget_create' THEN
 SELECT jsonb_build_object('budget_id',x.budget_id,'revision',x.revision) INTO v_result FROM business.create_management_budget((p_payload->>'company_id')::uuid,(p_payload->>'year')::integer,(p_payload->>'revision')::integer,p_payload->'lines',p_payload->>'reason',p_request) x;
 WHEN 'period_change' THEN
 SELECT jsonb_build_object('event_id',x.event_id,'revision',x.revision) INTO v_result FROM business.change_management_period((p_payload->>'company_id')::uuid,(p_payload->>'period_on')::date,(p_payload->>'revision')::integer,p_payload->>'status',p_payload->'checklist',p_payload->>'reason',p_request) x;
 WHEN 'ledger_account' THEN
 WITH inserted AS (
 INSERT INTO business.ledger_accounts(tenant_id,company_id,code,name,kind,operation_id,created_by)
 SELECT v_tenant,(p_payload->>'company_id')::uuid,p_payload->>'code',p_payload->>'name',p_payload->>'kind',p_request,v_actor
 WHERE EXISTS(SELECT 1 FROM business.companies c JOIN core.parties p ON p.tenant_id=c.tenant_id AND p.id=c.party_id WHERE c.tenant_id=v_tenant AND c.party_id=(p_payload->>'company_id')::uuid AND p.status='active')
 ON CONFLICT DO NOTHING RETURNING id
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT v_tenant,v_actor,'ledger_account',id,'create',p_request,'{}'::jsonb FROM inserted
 ) SELECT jsonb_build_object('id',id) INTO v_result FROM inserted;
 WHEN 'ledger_entry' THEN
 WITH inserted AS (
 INSERT INTO business.ledger_entries(tenant_id,company_id,posted_on,description,source_reference,lines,operation_id,created_by)
 SELECT v_tenant,(p_payload->>'company_id')::uuid,(p_payload->>'posted_on')::date,p_payload->>'description',p_payload->>'source_reference',p_payload->'lines',p_request,v_actor
 WHERE business.ledger_entry_valid(v_tenant,(p_payload->>'company_id')::uuid,(p_payload->>'posted_on')::date,p_payload->'lines',NULL)
 ON CONFLICT DO NOTHING RETURNING id
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT v_tenant,v_actor,'ledger_entry',id,'create',p_request,'{}'::jsonb FROM inserted
 ) SELECT jsonb_build_object('id',id) INTO v_result FROM inserted;
 WHEN 'ledger_reverse' THEN
 WITH inserted AS (
 INSERT INTO business.ledger_entries(tenant_id,company_id,posted_on,description,source_reference,lines,reversal_of,operation_id,created_by)
 SELECT e.tenant_id,e.company_id,(p_payload->>'posted_on')::date,p_payload->>'reason',e.source_reference,business.ledger_reverse_lines(e.lines),e.id,p_request,v_actor
 FROM business.ledger_entries e WHERE e.tenant_id=v_tenant AND e.id=(p_payload->>'id')::uuid
 AND business.ledger_entry_valid(e.tenant_id,e.company_id,(p_payload->>'posted_on')::date,business.ledger_reverse_lines(e.lines),e.id)
 ON CONFLICT DO NOTHING RETURNING id,reversal_of
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT v_tenant,v_actor,'ledger_entry',id,'create',p_request,jsonb_build_object('reversal_of',reversal_of) FROM inserted
 ) SELECT jsonb_build_object('id',id) INTO v_result FROM inserted;
 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras gerenciais' USING ERRCODE='P0892'; END IF;
 UPDATE business.management_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Não foi possível confirmar o recibo' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_management_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_management_command(text,uuid,jsonb) TO anna_business_runtime;

