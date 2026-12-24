-- 090: RH/DP e folha agregada. Recibos sem conteúdo pessoal, com escopo revalidado a cada tentativa.
CREATE FUNCTION business.personnel_scope_allowed(p_tenant uuid,p_company uuid,p_scope text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE p_scope WHEN 'grant' THEN business.hr_admin(p_tenant)
 WHEN 'hr' THEN business.hr_allowed(p_tenant,p_company)
 WHEN 'payroll' THEN business.payroll_allowed(p_tenant,p_company) ELSE false END
$$;
REVOKE ALL ON FUNCTION business.personnel_scope_allowed(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.personnel_scope_allowed(uuid,uuid,text) TO anna_business_runtime;
CREATE TABLE business.personnel_command_receipts(
 tenant_id uuid NOT NULL REFERENCES business.tenants(id),actor_id uuid NOT NULL REFERENCES public.app_users(id),
 company_id uuid NOT NULL,scope text NOT NULL CHECK(scope IN ('grant','hr','payroll')),
 request_id uuid NOT NULL,operation text NOT NULL CHECK(operation IN ('hr_grant','hr_revoke','hr_position','hr_relationship','hr_movement','dp_profile','dp_assignment','dp_close','dp_absence','dp_resolve','payroll_grant','payroll_revoke','payroll_period','payroll_import','payroll_decision','payroll_integrate','payroll_handoff')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,actor_id,request_id),FOREIGN KEY(tenant_id,company_id) REFERENCES business.companies(tenant_id,party_id)
);
ALTER TABLE business.personnel_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.personnel_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY personnel_receipt_read ON business.personnel_command_receipts FOR SELECT TO anna_business_runtime USING(actor_id::text=current_setting('anna.actor_id',true) AND business.personnel_scope_allowed(tenant_id,company_id,scope));
CREATE POLICY personnel_receipt_insert ON business.personnel_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.personnel_scope_allowed(tenant_id,company_id,scope));
CREATE POLICY personnel_receipt_finish ON business.personnel_command_receipts FOR UPDATE TO anna_business_runtime
 USING(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.personnel_scope_allowed(tenant_id,company_id,scope))
 WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL AND business.personnel_scope_allowed(tenant_id,company_id,scope));
REVOKE ALL ON business.personnel_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.personnel_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.personnel_command_receipts TO anna_business_runtime;
-- A escrita visível nas rotas já é serializável; assegurar também no banco.
CREATE TRIGGER hr_access_grants_serial BEFORE INSERT OR UPDATE ON business.hr_access_grants FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER hr_positions_serial BEFORE INSERT ON business.hr_positions FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER hr_relationships_serial BEFORE INSERT ON business.hr_relationships FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER hr_movements_serial BEFORE INSERT ON business.hr_movements FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER dp_profiles_serial BEFORE INSERT ON business.dp_profiles FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER dp_assignments_serial BEFORE INSERT OR UPDATE ON business.dp_assignments FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER dp_absences_serial BEFORE INSERT OR UPDATE ON business.dp_absences FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER payroll_grants_serial BEFORE INSERT OR UPDATE ON business.payroll_grants FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER payroll_periods_serial BEFORE INSERT ON business.payroll_periods FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER payroll_batches_serial BEFORE INSERT OR UPDATE ON business.payroll_batches FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER payroll_finance_links_serial BEFORE INSERT ON business.payroll_finance_links FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER payroll_accounting_links_serial BEFORE INSERT ON business.payroll_accounting_links FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();

-- Não permitir que uma atualização direta pule a aprovação ou altere decisão já consolidada.
CREATE FUNCTION business.guard_payroll_status() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'imported' THEN
   RAISE EXCEPTION 'Lote inválido ou sem integridade' USING ERRCODE='P0902';
  END IF;
  NEW.source_hash:=encode(sha256(convert_to(NEW.lines::text,'UTF8')),'hex');
  -- O banco verifica o mesmo conteúdo agregado, sem campos individuais.
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.lines) l WHERE jsonb_typeof(l)<>'object'
   OR NOT (l ?& ARRAY['kind','payee_id','amount','issued_on','due_on'])
   OR (l-ARRAY['kind','payee_id','amount','issued_on','due_on'])<>'{}'::jsonb
   OR COALESCE(l->>'kind','') NOT IN ('net_pay','tax','social_charge','benefit','other')
   OR jsonb_typeof(l->'amount') IS DISTINCT FROM 'string' OR COALESCE(l->>'amount','') !~ '^(0|[1-9][0-9]{0,11})([.][0-9]{1,2})?$'
   OR COALESCE(l->>'issued_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR COALESCE(l->>'due_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   OR COALESCE(l->>'payee_id','') !~ '^[a-fA-F0-9-]{36}$') THEN RAISE EXCEPTION 'Conteúdo agregado inválido' USING ERRCODE='P0902'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.lines) l WHERE (l->>'amount')::numeric<=0
   OR (l->>'issued_on')::date>(now() AT TIME ZONE 'America/Fortaleza')::date
   OR (l->>'due_on')::date<(l->>'issued_on')::date
   OR NOT EXISTS(SELECT 1 FROM business.payroll_periods p WHERE p.tenant_id=NEW.tenant_id AND p.company_id=NEW.company_id AND p.id=NEW.period_id AND p.competence<=(l->>'due_on')::date)
   OR NOT EXISTS(SELECT 1 FROM core.parties p WHERE p.tenant_id=NEW.tenant_id AND p.id=(l->>'payee_id')::uuid AND p.kind='PJ' AND p.status='active' AND p.id<>NEW.company_id))
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.lines) l GROUP BY l->>'kind',(l->>'payee_id')::uuid,l->>'due_on' HAVING count(*)>1)
   OR NEW.total IS DISTINCT FROM (SELECT sum((l->>'amount')::numeric) FROM jsonb_array_elements(NEW.lines) l)
  THEN RAISE EXCEPTION 'Total ou beneficiário do lote inválido' USING ERRCODE='P0902'; END IF;
 ELSE
  IF NOT ((OLD.status='imported' AND NEW.status IN ('approved','cancelled') AND NEW.decision_by::text=current_setting('anna.actor_id',true))
     OR (OLD.status='approved' AND NEW.status='integrated' AND NEW.integrated_by::text=current_setting('anna.actor_id',true)
         AND ROW(NEW.decision_by,NEW.decision_at,NEW.decision_reason,NEW.decision_op) IS NOT DISTINCT FROM ROW(OLD.decision_by,OLD.decision_at,OLD.decision_reason,OLD.decision_op)))
  THEN RAISE EXCEPTION 'Transição de folha inválida' USING ERRCODE='P0902'; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_payroll_status() FROM PUBLIC;
CREATE TRIGGER payroll_status_guard BEFORE INSERT OR UPDATE ON business.payroll_batches FOR EACH ROW EXECUTE FUNCTION business.guard_payroll_status();
-- Integrado só no commit se todas as linhas correspondem às obrigações geradas: nenhum lote parcial.
CREATE FUNCTION business.verify_payroll_integrated() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.status='integrated' AND (
 (SELECT count(*) FROM business.payroll_finance_links l WHERE l.tenant_id=NEW.tenant_id AND l.batch_id=NEW.id)<>jsonb_array_length(NEW.lines)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.lines) WITH ORDINALITY x(line,n)
  WHERE NOT EXISTS(SELECT 1 FROM business.payroll_finance_links l JOIN business.financial_obligations o ON o.tenant_id=l.tenant_id AND o.id=l.obligation_id
   WHERE l.tenant_id=NEW.tenant_id AND l.company_id=NEW.company_id AND l.batch_id=NEW.id AND l.line_no=x.n
    AND o.company_id=NEW.company_id AND o.direction='payable' AND o.counterparty_id=(x.line->>'payee_id')::uuid
    AND o.amount=(x.line->>'amount')::numeric AND o.issued_on=(x.line->>'issued_on')::date
    AND o.first_due=(x.line->>'due_on')::date AND o.installment_count=1 AND o.reference='FOLHA-'||NEW.id::text||'-'||x.n))
 ) THEN RAISE EXCEPTION 'Integração de folha incompleta' USING ERRCODE='P0902'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION business.verify_payroll_integrated() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER payroll_integrity_commit AFTER UPDATE ON business.payroll_batches
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION business.verify_payroll_integrated();
CREATE FUNCTION business.run_personnel_command(p_kind text,p_request uuid,p_payload jsonb)
RETURNS TABLE(item jsonb,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;
 v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_company uuid; v_scope text; v_fingerprint text; v_count integer;
 v_old business.personnel_command_receipts%ROWTYPE; v_result jsonb;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação exige transação serializável' USING ERRCODE='40001'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('hr_grant','hr_revoke','hr_position','hr_relationship','hr_movement','dp_profile','dp_assignment','dp_close','dp_absence','dp_resolve','payroll_grant','payroll_revoke','payroll_period','payroll_import','payroll_decision','payroll_integrate','payroll_handoff') OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>65536 THEN RAISE EXCEPTION 'Comando inválido' USING ERRCODE='22023'; END IF;
 v_scope:=CASE WHEN p_kind IN ('hr_grant','hr_revoke','payroll_grant','payroll_revoke') THEN 'grant' WHEN p_kind LIKE 'payroll_%' THEN 'payroll' ELSE 'hr' END;
 CASE
 WHEN p_kind IN ('hr_grant','hr_position','hr_relationship','payroll_grant','payroll_period') THEN v_company:=(p_payload->>'company_id')::uuid;
 WHEN p_kind='hr_revoke' THEN SELECT company_id INTO v_company FROM business.hr_access_grants WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN p_kind='payroll_revoke' THEN SELECT company_id INTO v_company FROM business.payroll_grants WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN p_kind IN ('hr_movement','dp_profile','dp_assignment','dp_absence') THEN SELECT company_id INTO v_company FROM business.hr_relationships WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN p_kind='dp_close' THEN SELECT company_id INTO v_company FROM business.dp_assignments WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN p_kind='dp_resolve' THEN SELECT company_id INTO v_company FROM business.dp_absences WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 WHEN p_kind='payroll_import' THEN SELECT company_id INTO v_company FROM business.payroll_periods WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 ELSE SELECT company_id INTO v_company FROM business.payroll_batches WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 END CASE;
 IF v_company IS NULL OR NOT COALESCE(business.personnel_scope_allowed(v_tenant,v_company,v_scope),false) THEN RAISE EXCEPTION 'Concessão necessária' USING ERRCODE='42501'; END IF;
 v_fingerprint:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.personnel_command_receipts(tenant_id,actor_id,company_id,scope,request_id,operation,fingerprint) VALUES(v_tenant,v_actor,v_company,v_scope,p_request,p_kind,v_fingerprint) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.personnel_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Operação indisponível; consulte os registros' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.company_id<>v_company OR v_old.fingerprint<>v_fingerprint THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0901'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind
 WHEN 'hr_grant' THEN
 WITH changed AS (INSERT INTO business.hr_access_grants(tenant_id,company_id,user_id,reason,operation_id,created_by) VALUES(v_tenant,v_company,(p_payload->>'user_id')::uuid,p_payload->>'reason',p_request,v_actor) ON CONFLICT DO NOTHING RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'hr_revoke' THEN
 WITH changed AS (UPDATE business.hr_access_grants SET revoked_at=now(),revoked_by=v_actor,revocation_reason=p_payload->>'reason',revocation_operation_id=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'hr_position' THEN
 WITH changed AS (INSERT INTO business.hr_positions(tenant_id,company_id,code,title,department,operation_id,created_by) VALUES(v_tenant,v_company,p_payload->>'code',p_payload->>'title',p_payload->>'department',p_request,v_actor) ON CONFLICT DO NOTHING RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'hr_relationship' THEN
 WITH changed AS (INSERT INTO business.hr_relationships(tenant_id,company_id,party_id,position_id,reference,kind,start_on,operation_id,created_by) SELECT v_tenant,v_company,p.id,h.id,p_payload->>'reference',p_payload->>'kind',(p_payload->>'start_on')::date,p_request,v_actor FROM core.parties p JOIN business.hr_positions h ON h.tenant_id=p.tenant_id AND h.id=(p_payload->>'position_id')::uuid AND h.company_id=v_company WHERE p.tenant_id=v_tenant AND p.id=(p_payload->>'party_id')::uuid AND p.status='active' AND (p_payload->>'start_on')::date<=(now() AT TIME ZONE 'America/Fortaleza')::date AND ((p_payload->>'kind'='pj' AND p.kind='PJ') OR (p_payload->>'kind' IN ('clt','intern','apprentice','self_employed','volunteer') AND p.kind='PF') OR p_payload->>'kind' IN ('partner','outsourced','representative')) ON CONFLICT DO NOTHING RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'hr_movement' THEN
 SELECT jsonb_build_object('movement_id',x.movement_id) INTO v_result FROM business.add_hr_movement((p_payload->>'id')::uuid,p_payload->>'kind',(p_payload->>'position_id')::uuid,(p_payload->>'effective_on')::date,p_payload->>'reason',p_request) x;
 WHEN 'dp_profile' THEN
 SELECT jsonb_build_object('profile_id',x.profile_id) INTO v_result FROM business.dp_add_profile((p_payload->>'id')::uuid,(p_payload->>'effective_on')::date,p_payload->>'work_model',(p_payload->>'weekly_minutes')::integer,p_payload->>'schedule_label',p_payload->>'reference',p_request) x;
 WHEN 'dp_assignment' THEN
 SELECT jsonb_build_object('assignment_id',x.assignment_id) INTO v_result FROM business.dp_add_assignment((p_payload->>'id')::uuid,p_payload->>'kind',p_payload->>'label',p_payload->>'reference',(p_payload->>'start_on')::date,p_request) x;
 WHEN 'dp_close' THEN
 SELECT jsonb_build_object('assignment_id',x.assignment_id) INTO v_result FROM business.dp_close_assignment((p_payload->>'id')::uuid,(p_payload->>'closed_on')::date,p_payload->>'reason',p_request) x;
 WHEN 'dp_absence' THEN
 SELECT jsonb_build_object('absence_id',x.absence_id) INTO v_result FROM business.dp_add_absence((p_payload->>'id')::uuid,p_payload->>'kind',(p_payload->>'start_on')::date,(p_payload->>'end_on')::date,p_payload->>'reference',p_request) x;
 WHEN 'dp_resolve' THEN
 SELECT jsonb_build_object('absence_id',x.absence_id) INTO v_result FROM business.dp_resolve_absence((p_payload->>'id')::uuid,p_payload->>'resolution',p_request) x;
 WHEN 'payroll_grant' THEN
 WITH changed AS (INSERT INTO business.payroll_grants(tenant_id,company_id,user_id,reason,operation_id,created_by) VALUES(v_tenant,v_company,(p_payload->>'user_id')::uuid,p_payload->>'reason',p_request,v_actor) ON CONFLICT DO NOTHING RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'payroll_revoke' THEN
 WITH changed AS (UPDATE business.payroll_grants SET revoked_at=now(),revoked_by=v_actor,revoke_reason=p_payload->>'reason',revoke_op=p_request WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'payroll_period' THEN
 WITH changed AS (INSERT INTO business.payroll_periods(tenant_id,company_id,competence,operation_id,created_by) VALUES(v_tenant,v_company,(p_payload->>'competence')::date,p_request,v_actor) ON CONFLICT DO NOTHING RETURNING id) SELECT jsonb_build_object('id',id) INTO v_result FROM changed;
 WHEN 'payroll_import' THEN
 SELECT jsonb_build_object('batch_id',x.batch_id) INTO v_result FROM business.import_payroll_batch((p_payload->>'id')::uuid,p_payload->>'source_reference',encode(sha256(convert_to((p_payload->'lines')::text,'UTF8')),'hex'),p_payload->'lines',p_request) x;
 WHEN 'payroll_decision' THEN
 SELECT jsonb_build_object('batch_id',x.batch_id) INTO v_result FROM business.decide_payroll_batch((p_payload->>'id')::uuid,p_payload->>'status',p_payload->>'reason',p_request) x;
 WHEN 'payroll_integrate' THEN
 SELECT jsonb_build_object('batch_id',x.batch_id) INTO v_result FROM business.integrate_payroll_batch((p_payload->>'id')::uuid,p_request) x;
 WHEN 'payroll_handoff' THEN
 SELECT jsonb_build_object('link_id',x.link_id) INTO v_result FROM business.handoff_payroll_batch((p_payload->>'id')::uuid,(p_payload->>'grant_id')::uuid,p_request) x;

 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras de RH/folha' USING ERRCODE='P0902'; END IF;
 UPDATE business.personnel_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Recibo não confirmado' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_personnel_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_personnel_command(text,uuid,jsonb) TO anna_business_runtime;
