-- Etapa 11: recibos por empresa/ator e preservação dos vínculos operacionais.
CREATE TABLE business.advanced_command_receipts(
 tenant_id uuid NOT NULL REFERENCES business.tenants(id),actor_id uuid NOT NULL REFERENCES public.app_users(id),
 company_id uuid NOT NULL,scope text NOT NULL CHECK(scope IN ('operations','integration')),
 request_id uuid NOT NULL,operation text NOT NULL CHECK(operation IN ('asset_link','asset_unlink','project_finance','project_finance_unlink','project_allocate','project_cost','rental_create','rental_billing','rental_billing_unlink','rental_event','fleet_vehicle','facility_site','field_event','project_create','project_item','project_dependency','external_unlink','project_void_allocation','project_void_cost','project_event','project_item_event','field_job','external_link')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,actor_id,request_id),FOREIGN KEY(tenant_id,company_id) REFERENCES business.companies(tenant_id,party_id)
);
ALTER TABLE business.advanced_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.advanced_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY advanced_receipt_read ON business.advanced_command_receipts FOR SELECT TO anna_business_runtime USING(actor_id::text=current_setting('anna.actor_id',true) AND business.workops_scope_allowed(tenant_id,company_id,scope));
CREATE POLICY advanced_receipt_insert ON business.advanced_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.workops_scope_allowed(tenant_id,company_id,scope));
CREATE POLICY advanced_receipt_finish ON business.advanced_command_receipts FOR UPDATE TO anna_business_runtime
 USING(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.workops_scope_allowed(tenant_id,company_id,scope))
 WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL AND business.workops_scope_allowed(tenant_id,company_id,scope));
REVOKE ALL ON business.advanced_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.advanced_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.advanced_command_receipts TO anna_business_runtime;
CREATE TRIGGER projects_advanced_serial BEFORE INSERT ON business.projects FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER project_items_advanced_serial BEFORE INSERT ON business.project_items FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER project_dependencies_advanced_serial BEFORE INSERT ON business.project_dependencies FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER project_events_advanced_serial BEFORE INSERT ON business.project_events FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER project_item_events_advanced_serial BEFORE INSERT ON business.project_item_events FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER project_costs_advanced_serial BEFORE INSERT OR UPDATE ON business.project_costs FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER fleet_vehicles_advanced_serial BEFORE INSERT ON business.fleet_vehicles FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER facility_sites_advanced_serial BEFORE INSERT ON business.facility_sites FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER field_jobs_advanced_serial BEFORE INSERT ON business.field_jobs FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER field_job_events_advanced_serial BEFORE INSERT ON business.field_job_events FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER ops_asset_links_advanced_serial BEFORE INSERT OR UPDATE ON business.ops_asset_links FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER project_finance_links_advanced_serial BEFORE INSERT OR UPDATE ON business.project_finance_links FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER rental_billing_links_advanced_serial BEFORE INSERT OR UPDATE ON business.rental_billing_links FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER external_work_links_advanced_serial BEFORE INSERT OR UPDATE ON business.external_work_links FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE FUNCTION business.guard_advanced_progress() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_TABLE_NAME='project_events' THEN
  IF NEW.status IN ('completed','cancelled') AND EXISTS(SELECT 1 FROM business.field_jobs j WHERE j.tenant_id=NEW.tenant_id AND j.company_id=NEW.company_id AND j.project_id=NEW.project_id AND business.field_job_status(j.id) IN ('planned','in_progress')) THEN RAISE EXCEPTION 'Atividades de campo ainda abertas' USING ERRCODE='P0922'; END IF;
 ELSIF TG_TABLE_NAME='ops_order_events' THEN
  IF NEW.status IN ('completed','cancelled') AND EXISTS(SELECT 1 FROM business.field_jobs j WHERE j.tenant_id=NEW.tenant_id AND j.company_id=NEW.company_id AND j.order_id=NEW.order_id AND business.field_job_status(j.id) IN ('planned','in_progress')) THEN RAISE EXCEPTION 'Atividades de campo ainda abertas' USING ERRCODE='P0922'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_advanced_progress() FROM PUBLIC;
CREATE TRIGGER project_field_close_guard BEFORE INSERT ON business.project_events FOR EACH ROW EXECUTE FUNCTION business.guard_advanced_progress();
CREATE TRIGGER order_field_close_guard BEFORE INSERT ON business.ops_order_events FOR EACH ROW EXECUTE FUNCTION business.guard_advanced_progress();
-- Reconfere a situação do bem no momento da reserva/entrega/início, inclusive para operador sem acesso patrimonial.
CREATE FUNCTION business.guard_advanced_asset_state() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,business AS $$
DECLARE res uuid;
BEGIN
 IF TG_TABLE_NAME='rental_events' THEN
  IF NEW.status<>'delivered' THEN RETURN NEW; END IF;
  SELECT resource_id INTO res FROM business.rentals WHERE tenant_id=NEW.tenant_id AND company_id=NEW.company_id AND id=NEW.rental_id;
 ELSIF TG_TABLE_NAME='field_job_events' THEN
  IF NEW.status<>'in_progress' THEN RETURN NEW; END IF;
  SELECT resource_id INTO res FROM business.field_jobs WHERE tenant_id=NEW.tenant_id AND company_id=NEW.company_id AND id=NEW.job_id;
 ELSE res:=NEW.resource_id; END IF;
 IF res IS NULL THEN RETURN NEW; END IF;
 IF NOT COALESCE(business.ops_allowed(NEW.tenant_id,NEW.company_id),false) THEN RAISE EXCEPTION 'Concessão operacional necessária' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM business.ops_asset_links l JOIN LATERAL (SELECT kind FROM business.asset_lifecycle_events e WHERE e.tenant_id=l.tenant_id AND e.asset_id=l.asset_id AND e.kind<>'warranty' ORDER BY revision DESC LIMIT 1) e ON true WHERE l.tenant_id=NEW.tenant_id AND l.company_id=NEW.company_id AND l.resource_id=res AND l.revoked_at IS NULL AND e.kind IN ('maintenance_start','retired','returned')) THEN RAISE EXCEPTION 'Bem vinculado indisponível' USING ERRCODE='P0922'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_advanced_asset_state() FROM PUBLIC;
CREATE TRIGGER project_allocations_advanced_asset_guard BEFORE INSERT ON business.project_allocations FOR EACH ROW EXECUTE FUNCTION business.guard_advanced_asset_state();
CREATE TRIGGER ops_allocations_advanced_asset_guard BEFORE INSERT ON business.ops_allocations FOR EACH ROW EXECUTE FUNCTION business.guard_advanced_asset_state();
CREATE TRIGGER rentals_advanced_asset_guard BEFORE INSERT ON business.rentals FOR EACH ROW EXECUTE FUNCTION business.guard_advanced_asset_state();
CREATE TRIGGER rental_events_advanced_asset_guard BEFORE INSERT ON business.rental_events FOR EACH ROW EXECUTE FUNCTION business.guard_advanced_asset_state();
CREATE TRIGGER field_jobs_advanced_asset_guard BEFORE INSERT ON business.field_jobs FOR EACH ROW EXECUTE FUNCTION business.guard_advanced_asset_state();
CREATE TRIGGER field_job_events_advanced_asset_guard BEFORE INSERT ON business.field_job_events FOR EACH ROW EXECUTE FUNCTION business.guard_advanced_asset_state();
CREATE FUNCTION business.run_advanced_command(p_kind text,p_request uuid,p_payload jsonb)
RETURNS TABLE(item jsonb,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;
 v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_company uuid; v_scope text; v_fingerprint text; v_count integer;
 v_old business.advanced_command_receipts%ROWTYPE; v_result jsonb;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação exige transação serializável' USING ERRCODE='40001'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('asset_link','asset_unlink','project_finance','project_finance_unlink','project_allocate','project_cost','rental_create','rental_billing','rental_billing_unlink','rental_event','fleet_vehicle','facility_site','field_event','project_create','project_item','project_dependency','external_unlink','project_void_allocation','project_void_cost','project_event','project_item_event','field_job','external_link') OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>32768 THEN RAISE EXCEPTION 'Comando inválido' USING ERRCODE='22023'; END IF;
 CASE p_kind
 WHEN 'asset_link' THEN v_scope:='integration'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'asset_unlink' THEN v_scope:='integration'; SELECT company_id INTO v_company FROM business.ops_asset_links WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'project_finance' THEN v_scope:='integration'; SELECT company_id INTO v_company FROM business.projects WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'project_finance_unlink' THEN v_scope:='integration'; SELECT company_id INTO v_company FROM business.project_finance_links WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'project_allocate' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.project_items WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'project_cost' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.projects WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'rental_create' THEN v_scope:='operations'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'rental_billing' THEN v_scope:='integration'; SELECT company_id INTO v_company FROM business.rentals WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'rental_billing_unlink' THEN v_scope:='integration'; SELECT company_id INTO v_company FROM business.rental_billing_links WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'rental_event' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.rentals WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'fleet_vehicle' THEN v_scope:='operations'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'facility_site' THEN v_scope:='operations'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'field_event' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.field_jobs WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'project_create' THEN v_scope:='operations'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'project_item' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.projects WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'project_dependency' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.projects WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'external_unlink' THEN v_scope:='integration'; SELECT company_id INTO v_company FROM business.external_work_links WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'project_void_allocation' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.project_allocations WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'project_void_cost' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.project_costs WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'project_event' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.projects WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'project_item_event' THEN v_scope:='operations'; SELECT company_id INTO v_company FROM business.project_items WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN 'field_job' THEN v_scope:='operations'; v_company:=(p_payload->>'company_id')::uuid;
 WHEN 'external_link' THEN v_scope:='integration'; v_company:=(p_payload->>'company_id')::uuid;
 END CASE;
 IF v_company IS NULL OR NOT COALESCE(business.workops_scope_allowed(v_tenant,v_company,v_scope),false) THEN RAISE EXCEPTION 'Concessão necessária' USING ERRCODE='42501'; END IF;
 v_fingerprint:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.advanced_command_receipts(tenant_id,actor_id,company_id,scope,request_id,operation,fingerprint) VALUES(v_tenant,v_actor,v_company,v_scope,p_request,p_kind,v_fingerprint) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.advanced_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Operação indisponível; consulte os registros' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.company_id<>v_company OR v_old.fingerprint<>v_fingerprint THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0921'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind
 WHEN 'asset_link' THEN
 WITH changed AS (INSERT INTO business.ops_asset_links(tenant_id,company_id,resource_id,asset_id,reason,operation_id,created_by) SELECT v_tenant::uuid,(p_payload->>'company_id')::uuid,r.id,a.id,(p_payload->>'reason'),p_request::uuid,v_actor::uuid FROM business.ops_resources r JOIN business.assets a ON a.tenant_id=r.tenant_id AND a.company_id=r.company_id WHERE r.tenant_id=v_tenant::uuid AND r.company_id=(p_payload->>'company_id')::uuid AND r.id=(p_payload->>'resource_id')::uuid AND a.id=(p_payload->>'asset_id')::uuid AND r.kind='equipment' AND a.ownership='owned' AND business.hr_admin(v_tenant::uuid) AND business.ops_allowed(v_tenant::uuid,(p_payload->>'company_id')::uuid) AND COALESCE((SELECT e.kind FROM business.asset_lifecycle_events e WHERE e.tenant_id=a.tenant_id AND e.asset_id=a.id AND e.kind<>'warranty' ORDER BY e.revision DESC LIMIT 1),'active') IN ('active','maintenance_finish') ON CONFLICT DO NOTHING RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'asset_unlink' THEN
 WITH changed AS (UPDATE business.ops_asset_links SET revoked_at=now(),revoked_by=v_actor::uuid,revoke_reason=(p_payload->>'reason'),revoke_operation_id=p_request::uuid WHERE tenant_id=v_tenant::uuid AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL AND business.hr_admin(tenant_id) AND business.ops_allowed(tenant_id,company_id) RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'project_finance' THEN
 WITH changed AS (INSERT INTO business.project_finance_links(tenant_id,company_id,project_id,cost_id,obligation_id,amount,reason,operation_id,created_by) SELECT c.tenant_id,c.company_id,c.project_id,c.id,f.id,c.amount,(p_payload->>'reason'),p_request::uuid,v_actor::uuid FROM business.project_costs c JOIN business.financial_obligations f ON f.tenant_id=c.tenant_id AND f.company_id=c.company_id AND f.amount=c.amount WHERE c.tenant_id=v_tenant::uuid AND c.project_id=(p_payload->>'id')::uuid AND c.id=(p_payload->>'cost_id')::uuid AND f.id=(p_payload->>'obligation_id')::uuid AND c.kind='actual' AND c.voided_at IS NULL AND f.direction='payable' AND f.currency='BRL' AND business.hr_admin(c.tenant_id) AND business.ops_allowed(c.tenant_id,c.company_id) AND NOT EXISTS(SELECT 1 FROM business.cost_obligation_claims z WHERE z.tenant_id=f.tenant_id AND z.obligation_id=f.id) ON CONFLICT DO NOTHING RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'project_finance_unlink' THEN
 WITH changed AS (UPDATE business.project_finance_links SET revoked_at=now(),revoked_by=v_actor::uuid,revoke_reason=(p_payload->>'reason'),revoke_op=p_request::uuid WHERE tenant_id=v_tenant::uuid AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL AND business.hr_admin(tenant_id) AND business.ops_allowed(tenant_id,company_id) RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'project_allocate' THEN
 SELECT jsonb_build_object('allocation_id',x.allocation_id) INTO v_result FROM business.project_allocate((p_payload->>'id')::uuid,(p_payload->>'resource_id')::uuid,(p_payload->>'start_on')::date,(p_payload->>'end_on')::date,p_request::uuid) x;
 WHEN 'project_cost' THEN
 SELECT jsonb_build_object('cost_id',x.cost_id) INTO v_result FROM business.project_add_cost((p_payload->>'id')::uuid,(p_payload->>'kind'),(p_payload->>'category'),(p_payload->>'reference'),(p_payload->>'amount')::numeric,(p_payload->>'incurred_on')::date,p_request::uuid) x;
 WHEN 'rental_create' THEN
 SELECT jsonb_build_object('rental_id',x.rental_id) INTO v_result FROM business.rental_create((p_payload->>'company_id')::uuid,(p_payload->>'resource_id')::uuid,(p_payload->>'customer_id')::uuid,(p_payload->>'reference'),(p_payload->>'start_on')::date,(p_payload->>'end_on')::date,(p_payload->>'agreed_amount')::numeric,p_request::uuid) x;
 WHEN 'rental_billing' THEN
 WITH changed AS (INSERT INTO business.rental_billing_links(tenant_id,company_id,rental_id,contract_id,contract_revision,obligation_id,amount,reason,operation_id,created_by) SELECT r.tenant_id,r.company_id,r.id,c.id,c.revision,(p_payload->>'obligation_id')::uuid,r.agreed_amount,(p_payload->>'reason'),p_request::uuid,v_actor::uuid FROM business.rentals r JOIN business.contracts c ON c.tenant_id=r.tenant_id AND c.seller_id=r.company_id AND c.customer_id=r.customer_id WHERE r.tenant_id=v_tenant::uuid AND r.id=(p_payload->>'id')::uuid AND c.id=(p_payload->>'contract_id')::uuid AND c.revision=(p_payload->>'contract_revision')::integer AND c.status='active' AND c.signed_on IS NOT NULL AND c.contract_kind IN ('service','mixed') AND c.currency='BRL' AND c.valid_from<=r.start_on AND (c.valid_until IS NULL OR c.valid_until>=r.end_on) AND c.total=r.agreed_amount AND business.rental_status(r.id)<>'cancelled' AND business.hr_admin(r.tenant_id) AND business.ops_allowed(r.tenant_id,r.company_id) AND ((p_payload->>'obligation_id')::uuid IS NULL OR EXISTS(SELECT 1 FROM business.financial_obligations f WHERE f.tenant_id=r.tenant_id AND f.company_id=r.company_id AND f.id=(p_payload->>'obligation_id')::uuid AND f.direction='receivable' AND f.currency='BRL' AND f.contract_id=c.id AND f.contract_revision=c.revision AND f.counterparty_id=c.payer_id AND f.amount=r.agreed_amount)) ON CONFLICT DO NOTHING RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'rental_billing_unlink' THEN
 WITH changed AS (UPDATE business.rental_billing_links SET revoked_at=now(),revoked_by=v_actor::uuid,revoke_reason=(p_payload->>'reason'),revoke_op=p_request::uuid WHERE tenant_id=v_tenant::uuid AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL AND business.hr_admin(tenant_id) AND business.ops_allowed(tenant_id,company_id) RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'rental_event' THEN
 SELECT jsonb_build_object('event_id',x.event_id) INTO v_result FROM business.rental_change((p_payload->>'id')::uuid,(p_payload->>'status'),(p_payload->>'reason'),p_request::uuid) x;
 WHEN 'fleet_vehicle' THEN
 WITH changed AS (INSERT INTO business.fleet_vehicles(tenant_id,company_id,resource_id,vehicle_ref,operation_id,created_by) SELECT tenant_id,company_id,id,(p_payload->>'vehicle_ref'),p_request::uuid,v_actor::uuid FROM business.ops_resources WHERE tenant_id=v_tenant::uuid AND company_id=(p_payload->>'company_id')::uuid AND id=(p_payload->>'resource_id')::uuid AND kind='equipment' AND business.ops_allowed(tenant_id,company_id) ON CONFLICT DO NOTHING RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'facility_site' THEN
 WITH changed AS (INSERT INTO business.facility_sites(tenant_id,company_id,code,label,location_ref,operation_id,created_by) SELECT v_tenant::uuid,(p_payload->>'company_id')::uuid,(p_payload->>'code'),(p_payload->>'label'),(p_payload->>'location_ref'),p_request::uuid,v_actor::uuid WHERE business.ops_allowed(v_tenant::uuid,(p_payload->>'company_id')::uuid) ON CONFLICT DO NOTHING RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'field_event' THEN
 SELECT jsonb_build_object('event_id',x.event_id) INTO v_result FROM business.field_change_job((p_payload->>'id')::uuid,(p_payload->>'status'),(p_payload->>'reason'),p_request::uuid) x;
 WHEN 'project_create' THEN
 WITH changed AS (INSERT INTO business.projects(tenant_id,company_id,code,title,description,planned_on,due_on,operation_id,created_by) SELECT v_tenant::uuid,(p_payload->>'company_id')::uuid,(p_payload->>'code'),(p_payload->>'title'),(p_payload->>'description'),(p_payload->>'planned_on')::date,(p_payload->>'due_on')::date,p_request::uuid,v_actor::uuid WHERE business.ops_allowed(v_tenant::uuid,(p_payload->>'company_id')::uuid) ON CONFLICT DO NOTHING RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'project_item' THEN
 SELECT jsonb_build_object('item_id',x.item_id) INTO v_result FROM business.project_add_item((p_payload->>'id')::uuid,(p_payload->>'phase_id')::uuid,(p_payload->>'kind'),(p_payload->>'title'),(p_payload->>'planned_on')::date,(p_payload->>'due_on')::date,p_request::uuid) x;
 WHEN 'project_dependency' THEN
 SELECT jsonb_build_object('dependency_id',x.dependency_id) INTO v_result FROM business.project_add_dependency((p_payload->>'id')::uuid,(p_payload->>'predecessor_id')::uuid,(p_payload->>'successor_id')::uuid,p_request::uuid) x;
 WHEN 'external_unlink' THEN
 WITH changed AS (UPDATE business.external_work_links SET revoked_at=now(),revoked_by=v_actor::uuid,revoke_reason=(p_payload->>'reason'),revoke_op=p_request::uuid WHERE tenant_id=v_tenant::uuid AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL AND business.hr_admin(tenant_id) AND business.ops_allowed(tenant_id,company_id) RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'project_void_allocation' THEN
 WITH changed AS (UPDATE business.project_allocations SET voided_at=now(),voided_by=v_actor::uuid,void_reason=(p_payload->>'reason'),void_op=p_request::uuid WHERE tenant_id=v_tenant::uuid AND id=(p_payload->>'id')::uuid AND voided_at IS NULL AND business.ops_allowed(tenant_id,company_id) RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'project_void_cost' THEN
 WITH changed AS (UPDATE business.project_costs SET voided_at=now(),voided_by=v_actor::uuid,void_reason=(p_payload->>'reason'),void_op=p_request::uuid WHERE tenant_id=v_tenant::uuid AND id=(p_payload->>'id')::uuid AND voided_at IS NULL AND business.ops_allowed(tenant_id,company_id) RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 WHEN 'project_event' THEN
 SELECT jsonb_build_object('event_id',x.event_id) INTO v_result FROM business.project_change((p_payload->>'id')::uuid,(p_payload->>'status'),(p_payload->>'reason'),p_request::uuid) x;
 WHEN 'project_item_event' THEN
 SELECT jsonb_build_object('event_id',x.event_id) INTO v_result FROM business.project_change_item((p_payload->>'id')::uuid,(p_payload->>'status'),(p_payload->>'reason'),p_request::uuid) x;
 WHEN 'field_job' THEN
 SELECT jsonb_build_object('job_id',x.job_id) INTO v_result FROM business.field_create_job((p_payload->>'company_id')::uuid,(p_payload->>'kind'),(p_payload->>'reference'),(p_payload->>'title'),(p_payload->>'details'),(p_payload->>'vehicle_id')::uuid,(p_payload->>'site_id')::uuid,(p_payload->>'resource_id')::uuid,(p_payload->>'project_id')::uuid,(p_payload->>'order_id')::uuid,(p_payload->>'start_on')::date,(p_payload->>'end_on')::date,p_request::uuid) x;
 WHEN 'external_link' THEN
 WITH changed AS (INSERT INTO business.external_work_links(tenant_id,company_id,project_id,order_id,provider,external_scope,external_ref,reason,operation_id,created_by,verification_method) SELECT v_tenant::uuid,(p_payload->>'company_id')::uuid,(p_payload->>'project_id')::uuid,(p_payload->>'order_id')::uuid,(p_payload->>'provider'),(p_payload->>'external_scope'),(p_payload->>'external_ref'),(p_payload->>'reason'),p_request::uuid,v_actor::uuid,(p_payload->>'verification_method') WHERE business.hr_admin(v_tenant::uuid) AND business.ops_allowed(v_tenant::uuid,(p_payload->>'company_id')::uuid) AND (((p_payload->>'project_id')::uuid IS NOT NULL AND EXISTS(SELECT 1 FROM business.projects WHERE tenant_id=v_tenant::uuid AND company_id=(p_payload->>'company_id')::uuid AND id=(p_payload->>'project_id')::uuid)) OR ((p_payload->>'order_id')::uuid IS NOT NULL AND EXISTS(SELECT 1 FROM business.ops_orders WHERE tenant_id=v_tenant::uuid AND company_id=(p_payload->>'company_id')::uuid AND id=(p_payload->>'order_id')::uuid)) ) ON CONFLICT DO NOTHING RETURNING id) SELECT to_jsonb(x) INTO v_result FROM changed x;
 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras de projetos/locações/campo' USING ERRCODE='P0922'; END IF;
 UPDATE business.advanced_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Recibo não confirmado' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_advanced_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_advanced_command(text,uuid,jsonb) TO anna_business_runtime;
