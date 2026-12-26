-- Etapa 16: preparação interna e regras declarativas idempotentes, SEM emissão.
CREATE TABLE business.tax_preparation_receipts(
 tenant_id uuid NOT NULL REFERENCES business.tenants(id), actor_id uuid NOT NULL REFERENCES public.app_users(id),
 request_id uuid NOT NULL, 
 operation text NOT NULL CHECK(operation IN ('rule_create','rule_review','tax_simulate','preparation_create','preparation_review','preparation_withdraw')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'), result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE business.tax_preparation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.tax_preparation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tax_preparation_receipt_read ON business.tax_preparation_receipts FOR SELECT TO anna_business_runtime USING(actor_id::text=current_setting('anna.actor_id',true) AND business.hr_admin(tenant_id));
CREATE POLICY tax_preparation_receipt_insert ON business.tax_preparation_receipts FOR INSERT TO anna_business_runtime WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.hr_admin(tenant_id));
CREATE POLICY tax_preparation_receipt_finish ON business.tax_preparation_receipts FOR UPDATE TO anna_business_runtime USING(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.hr_admin(tenant_id)) WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL AND business.hr_admin(tenant_id));
REVOKE ALL ON business.tax_preparation_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.tax_preparation_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.tax_preparation_receipts TO anna_business_runtime;

CREATE TABLE business.nfse_preparations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL,company_id uuid NOT NULL,establishment_id uuid NOT NULL,profile_id uuid NOT NULL,
 counterparty_id uuid NOT NULL,contract_id uuid,internal_reference text NOT NULL CHECK(length(btrim(internal_reference)) BETWEEN 1 AND 100),
 service_on date NOT NULL CHECK(service_on BETWEEN '2000-01-01' AND '2100-12-31'),
 service_code text NOT NULL CHECK(length(btrim(service_code)) BETWEEN 1 AND 40),
 description text NOT NULL CHECK(length(btrim(description)) BETWEEN 1 AND 1000),gross_amount numeric(18,2) NOT NULL CHECK(gross_amount>0),
 provider_route text NOT NULL CHECK(provider_route IN ('national','municipal','unconfirmed')),
 layout_reference text NOT NULL CHECK(layout_reference IN ('1.01','1.02','municipal','unconfirmed')),
 source_reference text NOT NULL CHECK(length(btrim(source_reference)) BETWEEN 1 AND 500),
 operation_id uuid NOT NULL,created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,company_id) REFERENCES business.companies(tenant_id,party_id),
 FOREIGN KEY(tenant_id,establishment_id,company_id) REFERENCES core.establishments(tenant_id,id,party_id),
 FOREIGN KEY(tenant_id,profile_id) REFERENCES business.fiscal_profiles(tenant_id,id),
 FOREIGN KEY(tenant_id,counterparty_id) REFERENCES core.parties(tenant_id,id),
 FOREIGN KEY(tenant_id,contract_id) REFERENCES business.contracts(tenant_id,id),
 UNIQUE(tenant_id,id),UNIQUE(tenant_id,operation_id),UNIQUE(tenant_id,establishment_id,internal_reference),
 CHECK(company_id<>counterparty_id),
 CHECK((provider_route='national' AND layout_reference IN ('1.01','1.02')) OR (provider_route='municipal' AND layout_reference='municipal') OR (provider_route='unconfirmed' AND layout_reference='unconfirmed'))
);
CREATE TABLE business.nfse_preparation_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL,preparation_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
 status text NOT NULL CHECK(status IN ('reviewed','rejected','withdrawn')),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 evidence_version_id uuid,professional_reference text CHECK(professional_reference IS NULL OR length(btrim(professional_reference)) BETWEEN 1 AND 200),
 operation_id uuid NOT NULL,created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,preparation_id) REFERENCES business.nfse_preparations(tenant_id,id),
 FOREIGN KEY(tenant_id,evidence_version_id) REFERENCES business.document_versions(tenant_id,id),
 UNIQUE(tenant_id,operation_id),UNIQUE(tenant_id,preparation_id,revision),
 CHECK(status<>'reviewed' OR (evidence_version_id IS NOT NULL AND professional_reference IS NOT NULL))
);
ALTER TABLE business.nfse_preparations ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.nfse_preparations FORCE ROW LEVEL SECURITY;
ALTER TABLE business.nfse_preparation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.nfse_preparation_events FORCE ROW LEVEL SECURITY;
CREATE POLICY nfse_preparation_read ON business.nfse_preparations FOR SELECT TO anna_business_runtime USING(business.hr_admin(tenant_id));
CREATE POLICY nfse_preparation_write ON business.nfse_preparations FOR INSERT TO anna_business_runtime WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true));
CREATE POLICY nfse_preparation_event_read ON business.nfse_preparation_events FOR SELECT TO anna_business_runtime USING(business.hr_admin(tenant_id));
CREATE POLICY nfse_preparation_event_write ON business.nfse_preparation_events FOR INSERT TO anna_business_runtime WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true));
REVOKE ALL ON business.nfse_preparations,business.nfse_preparation_events FROM PUBLIC;
GRANT SELECT,INSERT ON business.nfse_preparations,business.nfse_preparation_events TO anna_business_runtime;

-- Validates only internal documentary context; never verifies tax status or municipal integration.
CREATE FUNCTION business.nfse_preparation_context(p_tenant uuid,p_company uuid,p_establishment uuid,p_profile uuid,p_customer uuid,p_contract uuid,p_day date) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT business.hr_admin(p_tenant) AND p_day<=(now() AT TIME ZONE 'America/Fortaleza')::date AND EXISTS(
 SELECT 1 FROM business.fiscal_profiles f JOIN core.establishments e ON e.tenant_id=f.tenant_id AND e.id=f.establishment_id AND e.party_id=f.company_id AND e.status='active'
 JOIN core.parties seller ON seller.tenant_id=f.tenant_id AND seller.id=f.company_id AND seller.status='active'
 JOIN core.parties buyer ON buyer.tenant_id=f.tenant_id AND buyer.id=p_customer AND buyer.status='active'
 WHERE f.tenant_id=p_tenant AND f.id=p_profile AND f.company_id=p_company AND f.establishment_id=p_establishment AND f.effective_on<=p_day
 AND NOT EXISTS(SELECT 1 FROM business.fiscal_profiles x WHERE x.tenant_id=f.tenant_id AND x.establishment_id=f.establishment_id AND x.effective_on>f.effective_on AND x.effective_on<=p_day)
 AND EXISTS(SELECT 1 FROM business.party_roles r WHERE r.tenant_id=f.tenant_id AND r.party_id=p_customer AND r.role='customer')
 AND (p_contract IS NULL OR EXISTS(SELECT 1 FROM business.contracts c WHERE c.tenant_id=f.tenant_id AND c.id=p_contract AND c.seller_id=f.company_id AND c.customer_id=p_customer AND c.signed_on IS NOT NULL AND c.signed_on<=p_day AND c.contract_kind IN ('service','mixed') AND p_day>=c.valid_from AND (c.valid_until IS NULL OR p_day<=c.valid_until) AND (c.ended_on IS NULL OR p_day<=c.ended_on))))
$$;
REVOKE ALL ON FUNCTION business.nfse_preparation_context(uuid,uuid,uuid,uuid,uuid,uuid,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.nfse_preparation_context(uuid,uuid,uuid,uuid,uuid,uuid,date) TO anna_business_runtime;
CREATE FUNCTION business.guard_nfse_preparation() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT COALESCE(business.nfse_preparation_context(NEW.tenant_id,NEW.company_id,NEW.establishment_id,NEW.profile_id,NEW.counterparty_id,NEW.contract_id,NEW.service_on),false) THEN
  RAISE EXCEPTION 'Contexto fiscal ou contrato incompatível' USING ERRCODE='P0972';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_nfse_preparation() FROM PUBLIC;
CREATE TRIGGER nfse_preparation_guard BEFORE INSERT ON business.nfse_preparations FOR EACH ROW EXECUTE FUNCTION business.guard_nfse_preparation();
CREATE FUNCTION business.guard_nfse_preparation_event() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE prep business.nfse_preparations%ROWTYPE; prior text; next_rev integer;
BEGIN
 SELECT * INTO prep FROM business.nfse_preparations p WHERE p.tenant_id=NEW.tenant_id AND p.id=NEW.preparation_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Preparação indisponível' USING ERRCODE='P0972'; END IF;
 SELECT e.status,e.revision+1 INTO prior,next_rev FROM business.nfse_preparation_events e WHERE e.tenant_id=prep.tenant_id AND e.preparation_id=prep.id ORDER BY revision DESC LIMIT 1;
 prior:=COALESCE(prior,'draft');next_rev:=COALESCE(next_rev,1);
 IF NEW.revision<>next_rev OR NOT ((prior='draft' AND NEW.status IN ('reviewed','rejected','withdrawn')) OR (prior='reviewed' AND NEW.status='withdrawn')) THEN RAISE EXCEPTION 'Revisão ou transição incompatível' USING ERRCODE='P0972'; END IF;
 IF NEW.evidence_version_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM business.document_versions v JOIN business.documents d ON d.tenant_id=v.tenant_id AND d.id=v.document_id
 WHERE v.tenant_id=prep.tenant_id AND v.id=NEW.evidence_version_id AND d.company_id=prep.company_id AND d.category IN ('fiscal','contract','corporate') AND (d.party_id IS NULL OR d.party_id=prep.counterparty_id))
 THEN RAISE EXCEPTION 'Evidência de outra empresa ou contraparte' USING ERRCODE='P0972'; END IF;
 IF NEW.status='reviewed' AND (prep.provider_route='unconfirmed' OR NOT COALESCE(business.nfse_preparation_context(prep.tenant_id,prep.company_id,prep.establishment_id,prep.profile_id,prep.counterparty_id,prep.contract_id,prep.service_on),false)) THEN RAISE EXCEPTION 'Rota ou contexto ainda não confirmado' USING ERRCODE='P0972'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_nfse_preparation_event() FROM PUBLIC;
CREATE TRIGGER nfse_preparation_event_guard BEFORE INSERT ON business.nfse_preparation_events FOR EACH ROW EXECUTE FUNCTION business.guard_nfse_preparation_event();
CREATE TRIGGER tax_rule_versions_serial_guard BEFORE INSERT ON business.tax_rule_versions FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER tax_rule_reviews_serial_guard BEFORE INSERT ON business.tax_rule_reviews FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER tax_simulations_serial_guard BEFORE INSERT ON business.tax_simulations FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER nfse_preparations_serial_guard BEFORE INSERT ON business.nfse_preparations FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER nfse_preparation_events_serial_guard BEFORE INSERT ON business.nfse_preparation_events FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE FUNCTION business.run_tax_preparation_command(p_kind text,p_request uuid,p_payload jsonb) RETURNS TABLE(item jsonb,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid; v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_id uuid; v_rev integer; v_result_amount text; v_formula text; v_hash text; v_count integer; v_old business.tax_preparation_receipts%ROWTYPE; v_result jsonb;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação exige transação serializável' USING ERRCODE='40001'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('rule_create','rule_review','tax_simulate','preparation_create','preparation_review','preparation_withdraw') OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>32768 THEN RAISE EXCEPTION 'Comando inválido' USING ERRCODE='22023'; END IF;
 IF NOT COALESCE(business.hr_admin(v_tenant),false) THEN RAISE EXCEPTION 'Fiscal restrito ao proprietário' USING ERRCODE='42501'; END IF;
 v_hash:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.tax_preparation_receipts(tenant_id,actor_id,request_id,operation,fingerprint) VALUES(v_tenant,v_actor,p_request,p_kind,v_hash) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.tax_preparation_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Recibo indisponível' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.fingerprint<>v_hash THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0971'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind
 WHEN 'rule_create' THEN
 INSERT INTO business.tax_rule_versions(tenant_id,rule_code,effective_on,valid_until,tax_name,jurisdiction,locality,applicability,source_reference,notes,operation_id,created_by)
 VALUES(v_tenant,p_payload->>'rule_code',(p_payload->>'effective_on')::date,(p_payload->>'valid_until')::date,p_payload->>'tax_name',p_payload->>'jurisdiction',p_payload->>'locality',p_payload->>'applicability',p_payload->>'source_reference',p_payload->>'notes',p_request,v_actor) RETURNING id INTO v_id;
 WHEN 'rule_review' THEN
 INSERT INTO business.tax_rule_reviews(tenant_id,rule_id,decision,evidence,operation_id,created_by) VALUES(v_tenant,(p_payload->>'id')::uuid,p_payload->>'decision',p_payload->>'evidence',p_request,v_actor) RETURNING id INTO v_id;
 WHEN 'tax_simulate' THEN
 IF (p_payload->>'base_amount') !~ '^(0|[1-9][0-9]{0,15})([.][0-9]{1,2})?$' OR (p_payload->>'rate_percent') !~ '^(0|[1-9][0-9]{0,2})([.][0-9]{1,6})?$' THEN RAISE EXCEPTION 'Valor inválido' USING ERRCODE='22023'; END IF;
 INSERT INTO business.tax_simulations(tenant_id,rule_id,reference_on,base_amount,rate_percent,assumptions,rule_code,rule_effective_on,rule_source,review_evidence,operation_id,created_by)
 SELECT v.tenant_id,v.id,(p_payload->>'reference_on')::date,(p_payload->>'base_amount')::numeric,(p_payload->>'rate_percent')::numeric,p_payload->>'assumptions',v.rule_code,v.effective_on,v.source_reference,a.evidence,p_request,v_actor
 FROM business.tax_rule_versions v JOIN business.tax_rule_reviews a ON a.tenant_id=v.tenant_id AND a.rule_id=v.id AND a.decision='reviewed'
 WHERE v.tenant_id=v_tenant AND v.id=(p_payload->>'rule_id')::uuid AND v.effective_on<=(p_payload->>'reference_on')::date AND (v.valid_until IS NULL OR v.valid_until>=(p_payload->>'reference_on')::date)
 AND NOT EXISTS(SELECT 1 FROM business.tax_rule_versions x WHERE x.tenant_id=v.tenant_id AND x.rule_code=v.rule_code AND x.id<>v.id AND x.effective_on<=(p_payload->>'reference_on')::date AND (x.valid_until IS NULL OR x.valid_until>=(p_payload->>'reference_on')::date))
 RETURNING id,result_amount::text,formula_version INTO v_id,v_result_amount,v_formula;
 WHEN 'preparation_create' THEN
 IF (p_payload->>'gross_amount') !~ '^(0|[1-9][0-9]{0,15})([.][0-9]{1,2})?$' THEN RAISE EXCEPTION 'Valor inválido' USING ERRCODE='22023'; END IF;
 INSERT INTO business.nfse_preparations(tenant_id,company_id,establishment_id,profile_id,counterparty_id,contract_id,internal_reference,service_on,service_code,description,gross_amount,provider_route,layout_reference,source_reference,operation_id,created_by)
 SELECT v_tenant,p.company_id,p.establishment_id,p.id,(p_payload->>'counterparty_id')::uuid,(p_payload->>'contract_id')::uuid,p_payload->>'internal_reference',(p_payload->>'service_on')::date,p_payload->>'service_code',p_payload->>'description',(p_payload->>'gross_amount')::numeric,p_payload->>'provider_route',p_payload->>'layout_reference',p_payload->>'source_reference',p_request,v_actor
 FROM business.fiscal_profiles p WHERE p.tenant_id=v_tenant AND p.id=(p_payload->>'profile_id')::uuid RETURNING id INTO v_id;
 WHEN 'preparation_review','preparation_withdraw' THEN
 IF p_kind='preparation_review' AND COALESCE(p_payload->>'status','') NOT IN ('reviewed','rejected') THEN RAISE EXCEPTION 'Decisão inválida' USING ERRCODE='22023'; END IF;
 INSERT INTO business.nfse_preparation_events(tenant_id,preparation_id,revision,status,reason,evidence_version_id,professional_reference,operation_id,created_by)
 VALUES(v_tenant,(p_payload->>'id')::uuid,(p_payload->>'revision')::int,CASE WHEN p_kind='preparation_withdraw' THEN 'withdrawn' ELSE p_payload->>'status' END,p_payload->>'reason',(p_payload->>'evidence_version_id')::uuid,p_payload->>'professional_reference',p_request,v_actor)
 RETURNING id INTO v_id;
 END CASE;
 IF v_id IS NOT NULL THEN v_result:=jsonb_build_object('id',v_id); IF v_formula IS NOT NULL THEN v_result:=v_result||jsonb_build_object('result_amount',v_result_amount,'formula_version',v_formula); END IF; END IF;
 IF v_id IS NOT NULL THEN INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details) VALUES(v_tenant,v_actor,'fiscal_preparation_command',v_id,'create',p_request,jsonb_build_object('operation',p_kind,'official_issuance',false)); END IF;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras fiscais' USING ERRCODE='P0972'; END IF;
 UPDATE business.tax_preparation_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Recibo não confirmado' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_tax_preparation_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_tax_preparation_command(text,uuid,jsonb) TO anna_business_runtime;
