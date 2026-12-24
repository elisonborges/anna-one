-- 091: ponto, acesso e operações. Recibos sem conteúdo pessoal, com escopo revalidado a cada tentativa.
CREATE FUNCTION business.workops_scope_allowed(p_tenant uuid,p_company uuid,p_scope text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE p_scope WHEN 'grant' THEN business.hr_admin(p_tenant)
 WHEN 'timeclock' THEN business.work_allowed(p_tenant,p_company,'timeclock')
 WHEN 'access' THEN business.work_allowed(p_tenant,p_company,'access')
 WHEN 'operations' THEN business.ops_allowed(p_tenant,p_company)
 WHEN 'integration' THEN business.hr_admin(p_tenant) AND business.ops_allowed(p_tenant,p_company) ELSE false END
$$;
REVOKE ALL ON FUNCTION business.workops_scope_allowed(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.workops_scope_allowed(uuid,uuid,text) TO anna_business_runtime;
CREATE TABLE business.workops_command_receipts(
 tenant_id uuid NOT NULL REFERENCES business.tenants(id),actor_id uuid NOT NULL REFERENCES public.app_users(id),
 company_id uuid NOT NULL,scope text NOT NULL CHECK(scope IN ('grant','timeclock','access','operations','integration')),
 request_id uuid NOT NULL,operation text NOT NULL CHECK(operation IN ('work_grant','work_revoke','time_record','time_void','access_zone','access_authorize','access_revoke','access_check','ops_grant','ops_revoke','ops_catalog','ops_retire','ops_order','ops_task','ops_order_event','ops_task_event','ops_resource','ops_allocate','ops_cost','ops_effort','ops_void_allocation','ops_void_cost','ops_void_effort','ops_contract_link','ops_finance_link','ops_contract_unlink','ops_finance_unlink')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,actor_id,request_id),FOREIGN KEY(tenant_id,company_id) REFERENCES business.companies(tenant_id,party_id)
);
ALTER TABLE business.workops_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.workops_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY workops_receipt_read ON business.workops_command_receipts FOR SELECT TO anna_business_runtime USING(actor_id::text=current_setting('anna.actor_id',true) AND business.workops_scope_allowed(tenant_id,company_id,scope));
CREATE POLICY workops_receipt_insert ON business.workops_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.workops_scope_allowed(tenant_id,company_id,scope));
CREATE POLICY workops_receipt_finish ON business.workops_command_receipts FOR UPDATE TO anna_business_runtime
 USING(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.workops_scope_allowed(tenant_id,company_id,scope))
 WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL AND business.workops_scope_allowed(tenant_id,company_id,scope));
REVOKE ALL ON business.workops_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.workops_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.workops_command_receipts TO anna_business_runtime;
CREATE TRIGGER work_access_grants_serial BEFORE INSERT OR UPDATE ON business.work_access_grants FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER timeclock_entries_serial BEFORE INSERT OR UPDATE ON business.timeclock_entries FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER access_zones_serial BEFORE INSERT ON business.access_zones FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER access_authorizations_serial BEFORE INSERT OR UPDATE ON business.access_authorizations FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER access_checks_serial BEFORE INSERT ON business.access_checks FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_grants_serial BEFORE INSERT OR UPDATE ON business.ops_grants FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_catalog_serial BEFORE INSERT OR UPDATE ON business.ops_catalog FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_orders_serial BEFORE INSERT ON business.ops_orders FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_tasks_serial BEFORE INSERT ON business.ops_tasks FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_order_events_serial BEFORE INSERT ON business.ops_order_events FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_task_events_serial BEFORE INSERT ON business.ops_task_events FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_resources_serial BEFORE INSERT ON business.ops_resources FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_costs_serial BEFORE INSERT OR UPDATE ON business.ops_costs FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_effort_serial BEFORE INSERT OR UPDATE ON business.ops_effort FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_contract_links_serial BEFORE INSERT OR UPDATE ON business.ops_contract_links FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_finance_links_serial BEFORE INSERT OR UPDATE ON business.ops_finance_links FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();

-- Validação da escrita direta, além das funções nativas. Nenhum dispositivo/equipamento acionado.
CREATE FUNCTION business.guard_work_record() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE expected uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM core.parties p WHERE p.tenant_id=NEW.tenant_id AND p.id=NEW.party_id AND p.kind='PF' AND p.status='active') THEN RAISE EXCEPTION 'Pessoa indisponível' USING ERRCODE='P0912'; END IF;
 IF TG_TABLE_NAME='timeclock_entries' THEN
  IF NEW.voided_at IS NOT NULL OR NEW.ended_at>now() OR EXISTS(SELECT 1 FROM business.timeclock_entries e WHERE e.tenant_id=NEW.tenant_id AND e.company_id=NEW.company_id AND e.party_id=NEW.party_id AND e.voided_at IS NULL AND e.started_at<NEW.ended_at AND e.ended_at>NEW.started_at) THEN RAISE EXCEPTION 'Intervalo inválido ou sobreposto' USING ERRCODE='P0912'; END IF;
 ELSIF TG_TABLE_NAME='access_authorizations' THEN
  IF NEW.revoked_at IS NOT NULL OR NEW.valid_until<=now() OR EXISTS(SELECT 1 FROM business.access_authorizations a WHERE a.tenant_id=NEW.tenant_id AND a.company_id=NEW.company_id AND a.zone_id=NEW.zone_id AND a.party_id=NEW.party_id AND a.revoked_at IS NULL AND a.valid_from<NEW.valid_until AND a.valid_until>NEW.valid_from) THEN RAISE EXCEPTION 'Vigência inválida ou sobreposta' USING ERRCODE='P0912'; END IF;
 ELSE
  SELECT a.id INTO expected FROM business.access_authorizations a WHERE a.tenant_id=NEW.tenant_id AND a.company_id=NEW.company_id AND a.zone_id=NEW.zone_id AND a.party_id=NEW.party_id AND a.revoked_at IS NULL AND now()>=a.valid_from AND now()<a.valid_until ORDER BY a.valid_from DESC,a.id LIMIT 1;
  IF NEW.authorization_id IS DISTINCT FROM expected OR NEW.decision IS DISTINCT FROM (CASE WHEN expected IS NULL THEN 'not_authorized' ELSE 'authorized' END) THEN RAISE EXCEPTION 'Decisão não corresponde à autorização vigente' USING ERRCODE='P0912'; END IF;
  NEW.created_at:=now();
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_work_record() FROM PUBLIC;
CREATE TRIGGER timeclock_record_guard BEFORE INSERT ON business.timeclock_entries FOR EACH ROW EXECUTE FUNCTION business.guard_work_record();
CREATE TRIGGER access_authorization_guard BEFORE INSERT ON business.access_authorizations FOR EACH ROW EXECUTE FUNCTION business.guard_work_record();
CREATE TRIGGER access_check_guard BEFORE INSERT ON business.access_checks FOR EACH ROW EXECUTE FUNCTION business.guard_work_record();

-- Eventos de ordens e tarefas respeitam o mesmo fluxo nativo, inclusive quando o runtime grava diretamente.
CREATE FUNCTION business.guard_ops_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE prior text; parent_status text; next_seq integer; ok boolean;
BEGIN
 IF TG_TABLE_NAME='ops_order_events' THEN
  SELECT COALESCE(max(seq),0)+1 INTO next_seq FROM business.ops_order_events e WHERE e.tenant_id=NEW.tenant_id AND e.order_id=NEW.order_id;
  prior:=business.ops_order_status(NEW.order_id);
  ok:=(prior='draft' AND NEW.status='planned' AND EXISTS(SELECT 1 FROM business.ops_tasks t WHERE t.tenant_id=NEW.tenant_id AND t.order_id=NEW.order_id AND business.ops_task_status(t.id)<>'cancelled'))
   OR (prior='planned' AND NEW.status='in_progress')
   OR (prior IN ('draft','planned','in_progress') AND NEW.status='cancelled' AND NOT EXISTS(SELECT 1 FROM business.ops_tasks t WHERE t.tenant_id=NEW.tenant_id AND t.order_id=NEW.order_id AND business.ops_task_status(t.id) NOT IN ('cancelled','completed')))
   OR (prior='in_progress' AND NEW.status='completed' AND EXISTS(SELECT 1 FROM business.ops_tasks t WHERE t.tenant_id=NEW.tenant_id AND t.order_id=NEW.order_id AND business.ops_task_status(t.id)='completed') AND NOT EXISTS(SELECT 1 FROM business.ops_tasks t WHERE t.tenant_id=NEW.tenant_id AND t.order_id=NEW.order_id AND business.ops_task_status(t.id) NOT IN ('completed','cancelled')));
 ELSE
  SELECT COALESCE(max(seq),0)+1 INTO next_seq FROM business.ops_task_events e WHERE e.tenant_id=NEW.tenant_id AND e.task_id=NEW.task_id;
  SELECT business.ops_order_status(t.order_id) INTO parent_status FROM business.ops_tasks t WHERE t.tenant_id=NEW.tenant_id AND t.id=NEW.task_id;
  prior:=business.ops_task_status(NEW.task_id);
  ok:=(parent_status='in_progress' AND ((prior='pending' AND NEW.status='in_progress') OR (prior='in_progress' AND NEW.status='completed')))
   OR (parent_status IN ('draft','planned','in_progress') AND prior IN ('pending','in_progress') AND NEW.status='cancelled');
 END IF;
 IF NOT COALESCE(ok,false) OR NEW.seq<>next_seq THEN RAISE EXCEPTION 'Transição ou sequência operacional inválida' USING ERRCODE='P0912'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_ops_event() FROM PUBLIC;
CREATE TRIGGER ops_order_event_guard BEFORE INSERT ON business.ops_order_events FOR EACH ROW EXECUTE FUNCTION business.guard_ops_event();
CREATE TRIGGER ops_task_event_guard BEFORE INSERT ON business.ops_task_events FOR EACH ROW EXECUTE FUNCTION business.guard_ops_event();
CREATE FUNCTION business.run_workops_command(p_kind text,p_request uuid,p_payload jsonb)
RETURNS TABLE(item jsonb,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;
 v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_company uuid; v_scope text; v_fingerprint text; v_count integer;
 v_old business.workops_command_receipts%ROWTYPE; v_result jsonb;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação exige transação serializável' USING ERRCODE='40001'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('work_grant','work_revoke','time_record','time_void','access_zone','access_authorize','access_revoke','access_check','ops_grant','ops_revoke','ops_catalog','ops_retire','ops_order','ops_task','ops_order_event','ops_task_event','ops_resource','ops_allocate','ops_cost','ops_effort','ops_void_allocation','ops_void_cost','ops_void_effort','ops_contract_link','ops_finance_link','ops_contract_unlink','ops_finance_unlink') OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>32768 THEN RAISE EXCEPTION 'Comando inválido' USING ERRCODE='22023'; END IF;
 CASE p_kind
 WHEN 'work_grant' THEN v_scope:='grant'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'work_revoke' THEN v_scope:='grant'; SELECT company_id INTO v_company FROM business.work_access_grants WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'time_record' THEN v_scope:='timeclock'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'time_void' THEN v_scope:='timeclock'; SELECT company_id INTO v_company FROM business.timeclock_entries WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'access_zone' THEN v_scope:='access'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'access_authorize' THEN v_scope:='access'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'access_revoke' THEN v_scope:='access'; SELECT company_id INTO v_company FROM business.access_authorizations WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'access_check' THEN v_scope:='access'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'ops_grant' THEN v_scope:='grant'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'ops_revoke' THEN v_scope:='grant'; SELECT company_id INTO v_company FROM business.ops_grants WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_catalog' THEN v_scope:='operations'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'ops_retire' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.ops_catalog WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_order' THEN v_scope:='operations'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'ops_task' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.ops_orders WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_order_event' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.ops_orders WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_task_event' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.ops_tasks WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_resource' THEN v_scope:='operations'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'ops_allocate' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.ops_tasks WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_cost' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.ops_orders WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_effort' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.ops_tasks WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_void_allocation' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.ops_allocations WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_void_cost' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.ops_costs WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_void_effort' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.ops_effort WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_contract_link' THEN v_scope:='integration'; SELECT company_id INTO v_company FROM business.ops_orders WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_finance_link' THEN v_scope:='integration'; SELECT company_id INTO v_company FROM business.ops_orders WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_contract_unlink' THEN v_scope:='integration'; SELECT company_id INTO v_company FROM business.ops_contract_links WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'ops_finance_unlink' THEN v_scope:='integration'; SELECT company_id INTO v_company FROM business.ops_finance_links WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 END CASE;
 IF v_company IS NULL OR NOT COALESCE(business.workops_scope_allowed(v_tenant,v_company,v_scope),false) THEN RAISE EXCEPTION 'Concessão necessária' USING ERRCODE='42501'; END IF;
 v_fingerprint:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.workops_command_receipts(tenant_id,actor_id,company_id,scope,request_id,operation,fingerprint) VALUES(v_tenant,v_actor,v_company,v_scope,p_request,p_kind,v_fingerprint) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.workops_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Operação indisponível; consulte os registros' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.company_id<>v_company OR v_old.fingerprint<>v_fingerprint THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0911'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind
 WHEN 'work_grant' THEN
 WITH changed AS (INSERT INTO business.work_access_grants(tenant_id,company_id,user_id,module,reason,operation_id,created_by) VALUES(v_tenant,v_company,(p_payload->>'user_id')::uuid,p_payload->>'module',p_payload->>'reason',p_request,v_actor) ON CONFLICT DO NOTHING RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'work_revoke' THEN
 WITH changed AS (UPDATE business.work_access_grants SET revoked_at=now(),revoked_by=v_actor,revoke_reason=p_payload->>'reason',revoke_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND module=p_payload->>'module' AND revoked_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'time_record' THEN
 SELECT jsonb_build_object('entry_id',x.entry_id) INTO v_result FROM business.record_timeclock(v_company,(p_payload->>'party_id')::uuid,(p_payload->>'started_at')::timestamptz,(p_payload->>'ended_at')::timestamptz,p_payload->>'reference',p_request) x;
 WHEN 'time_void' THEN
 WITH changed AS (UPDATE business.timeclock_entries SET voided_at=now(),voided_by=v_actor,void_reason=p_payload->>'reason',void_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND voided_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'access_zone' THEN
 WITH changed AS (INSERT INTO business.access_zones(tenant_id,company_id,code,label,operation_id,created_by) VALUES(v_tenant,v_company,p_payload->>'code',p_payload->>'label',p_request,v_actor) ON CONFLICT DO NOTHING RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'access_authorize' THEN
 SELECT jsonb_build_object('authorization_id',x.authorization_id) INTO v_result FROM business.create_access_authorization(v_company,(p_payload->>'zone_id')::uuid,(p_payload->>'party_id')::uuid,(p_payload->>'valid_from')::timestamptz,(p_payload->>'valid_until')::timestamptz,p_payload->>'reference',p_request) x;
 WHEN 'access_revoke' THEN
 WITH changed AS (UPDATE business.access_authorizations SET revoked_at=now(),revoked_by=v_actor,revoke_reason=p_payload->>'reason',revoke_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'access_check' THEN
 SELECT jsonb_build_object('check_id',x.check_id,'decision',x.decision,'checked_at',now(),'administrative_only',true) INTO v_result FROM business.record_access_check(v_company,(p_payload->>'zone_id')::uuid,(p_payload->>'party_id')::uuid,p_request) x;
 WHEN 'ops_grant' THEN
 WITH changed AS (INSERT INTO business.ops_grants(tenant_id,company_id,user_id,reason,operation_id,created_by) VALUES(v_tenant,v_company,(p_payload->>'user_id')::uuid,p_payload->>'reason',p_request,v_actor) ON CONFLICT DO NOTHING RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'ops_revoke' THEN
 WITH changed AS (UPDATE business.ops_grants SET revoked_at=now(),revoked_by=v_actor,revoke_reason=p_payload->>'reason',revoke_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'ops_catalog' THEN
 WITH changed AS (INSERT INTO business.ops_catalog(tenant_id,company_id,code,title,description,estimated_minutes,operation_id,created_by) VALUES(v_tenant,v_company,p_payload->>'code',p_payload->>'title',p_payload->>'description',(p_payload->>'estimated_minutes')::integer,p_request,v_actor) ON CONFLICT DO NOTHING RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'ops_retire' THEN
 WITH changed AS (UPDATE business.ops_catalog SET retired_at=now(),retired_by=v_actor,retire_reason=p_payload->>'reason',retire_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND retired_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'ops_order' THEN
 SELECT jsonb_build_object('order_id',x.order_id) INTO v_result FROM business.ops_create_order(v_company,(p_payload->>'service_id')::uuid,(p_payload->>'customer_id')::uuid,p_payload->>'reference',p_payload->>'title',p_payload->>'description',(p_payload->>'planned_on')::date,(p_payload->>'due_on')::date,p_request) x;
 WHEN 'ops_task' THEN
 SELECT jsonb_build_object('task_id',x.task_id) INTO v_result FROM business.ops_add_task((p_payload->>'id')::uuid,p_payload->>'title',(p_payload->>'planned_on')::date,(p_payload->>'due_on')::date,(p_payload->>'estimated_minutes')::integer,p_request) x;
 WHEN 'ops_order_event' THEN
 SELECT jsonb_build_object('event_id',x.event_id) INTO v_result FROM business.ops_change_order((p_payload->>'id')::uuid,p_payload->>'status',p_payload->>'reason',p_request) x;
 WHEN 'ops_task_event' THEN
 SELECT jsonb_build_object('event_id',x.event_id) INTO v_result FROM business.ops_change_task((p_payload->>'id')::uuid,p_payload->>'status',p_payload->>'reason',p_request) x;
 WHEN 'ops_resource' THEN
 WITH changed AS (INSERT INTO business.ops_resources(tenant_id,company_id,code,kind,label,party_id,operation_id,created_by) SELECT v_tenant,v_company,p_payload->>'code',p_payload->>'kind',CASE WHEN p_payload->>'kind'='person' THEN p.legal_name ELSE p_payload->>'label' END,(p_payload->>'party_id')::uuid,p_request,v_actor FROM (SELECT 1) q LEFT JOIN core.parties p ON p.tenant_id=v_tenant AND p.id=(p_payload->>'party_id')::uuid AND p.kind='PF' AND p.status='active' WHERE (p_payload->>'kind'<>'person' OR p.id IS NOT NULL) ON CONFLICT DO NOTHING RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'ops_allocate' THEN
 SELECT jsonb_build_object('allocation_id',x.allocation_id) INTO v_result FROM business.ops_allocate((p_payload->>'id')::uuid,(p_payload->>'resource_id')::uuid,(p_payload->>'start_on')::date,(p_payload->>'end_on')::date,p_request) x;
 WHEN 'ops_cost' THEN
 SELECT jsonb_build_object('cost_id',x.cost_id) INTO v_result FROM business.ops_add_cost((p_payload->>'id')::uuid,p_payload->>'kind',p_payload->>'category',p_payload->>'reference',(p_payload->>'amount')::numeric,(p_payload->>'incurred_on')::date,p_request) x;
 WHEN 'ops_effort' THEN
 SELECT jsonb_build_object('effort_id',x.effort_id) INTO v_result FROM business.ops_add_effort((p_payload->>'id')::uuid,(p_payload->>'work_on')::date,(p_payload->>'minutes')::integer,p_payload->>'reference',p_request) x;
 WHEN 'ops_void_allocation' THEN
 WITH changed AS (UPDATE business.ops_allocations SET voided_at=now(),voided_by=v_actor,void_reason=p_payload->>'reason',void_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND voided_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'ops_void_cost' THEN
 WITH changed AS (UPDATE business.ops_costs SET voided_at=now(),voided_by=v_actor,void_reason=p_payload->>'reason',void_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND voided_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'ops_void_effort' THEN
 WITH changed AS (UPDATE business.ops_effort SET voided_at=now(),voided_by=v_actor,void_reason=p_payload->>'reason',void_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND voided_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'ops_contract_link' THEN
 SELECT jsonb_build_object('link_id',x.link_id) INTO v_result FROM business.ops_link_contract((p_payload->>'id')::uuid,(p_payload->>'contract_id')::uuid,p_payload->>'reason',p_request) x;
 WHEN 'ops_finance_link' THEN
 SELECT jsonb_build_object('link_id',x.link_id) INTO v_result FROM business.ops_link_finance((p_payload->>'id')::uuid,(p_payload->>'cost_id')::uuid,(p_payload->>'obligation_id')::uuid,p_payload->>'reason',p_request) x;
 WHEN 'ops_contract_unlink' THEN
 WITH changed AS (UPDATE business.ops_contract_links SET revoked_at=now(),revoked_by=v_actor,revoke_reason=p_payload->>'reason',revoke_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'ops_finance_unlink' THEN
 WITH changed AS (UPDATE business.ops_finance_links SET revoked_at=now(),revoked_by=v_actor,revoke_reason=p_payload->>'reason',revoke_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras de ponto/acesso/operações' USING ERRCODE='P0912'; END IF;
 UPDATE business.workops_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Recibo não confirmado' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_workops_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_workops_command(text,uuid,jsonb) TO anna_business_runtime;
