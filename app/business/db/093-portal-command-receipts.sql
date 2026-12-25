-- Etapa 12: comandos de portal individuais; sem mudança em concessões existentes.
CREATE FUNCTION business.portal_scope_allowed(p_tenant uuid,p_scope text,p_grant uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p_scope='owner' THEN business.service_portal_owner(p_tenant) WHEN p_scope='customer' THEN business.service_portal_customer(p_tenant,p_grant) ELSE false END
$$;
REVOKE ALL ON FUNCTION business.portal_scope_allowed(uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.portal_scope_allowed(uuid,text,uuid) TO anna_business_runtime;
CREATE TABLE business.portal_command_receipts(
 tenant_id uuid NOT NULL REFERENCES business.tenants(id), actor_id uuid NOT NULL REFERENCES public.app_users(id),
 request_id uuid NOT NULL, scope text NOT NULL CHECK(scope IN ('owner','customer')), grant_id uuid,
 operation text NOT NULL CHECK(operation IN ('grant_create','grant_revoke','publish','publication_revoke','pendency_create','pendency_close','case_owner','case_customer','case_update')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'), result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,actor_id,request_id),
 FOREIGN KEY(tenant_id,grant_id) REFERENCES business.portal_grants(tenant_id,id), CHECK(scope='owner' OR grant_id IS NOT NULL)
);
ALTER TABLE business.portal_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.portal_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY portal_receipt_read ON business.portal_command_receipts FOR SELECT TO anna_business_runtime USING(actor_id::text=current_setting('anna.actor_id',true) AND business.portal_scope_allowed(tenant_id,scope,grant_id));
CREATE POLICY portal_receipt_insert ON business.portal_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.portal_scope_allowed(tenant_id,scope,grant_id));
CREATE POLICY portal_receipt_finish ON business.portal_command_receipts FOR UPDATE TO anna_business_runtime USING(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.portal_scope_allowed(tenant_id,scope,grant_id)) WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL AND business.portal_scope_allowed(tenant_id,scope,grant_id));
REVOKE ALL ON business.portal_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.portal_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.portal_command_receipts TO anna_business_runtime;
CREATE TRIGGER portal_grants_serial BEFORE INSERT OR UPDATE ON business.portal_grants FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER portal_publications_serial BEFORE INSERT OR UPDATE ON business.portal_publications FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER accounting_pendencies_serial BEFORE INSERT OR UPDATE ON business.accounting_pendencies FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER portal_service_cases_serial BEFORE INSERT ON business.portal_service_cases FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER portal_service_updates_serial BEFORE INSERT ON business.portal_service_updates FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();

-- Rótulos mínimos, apenas para a própria identidade e concessões vigentes; sem abrir o cadastro corporativo.
CREATE FUNCTION business.portal_grant_labels() RETURNS TABLE(grant_id uuid,company_name text,party_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT g.id,co.legal_name,pa.legal_name FROM business.portal_grants g JOIN business.tenants t ON t.id=g.tenant_id AND t.kind='internal' AND t.status='active'
 JOIN core.parties co ON co.tenant_id=g.tenant_id AND co.id=g.company_id JOIN core.parties pa ON pa.tenant_id=g.tenant_id AND pa.id=g.party_id
 WHERE g.tenant_id::text=current_setting('anna.tenant_id',true) AND g.user_id::text=current_setting('anna.actor_id',true) AND current_setting('anna.portal_read',true)='yes'
 AND g.revoked_at IS NULL AND (now() AT TIME ZONE 'America/Fortaleza')::date BETWEEN g.valid_from AND g.valid_until
$$;
REVOKE ALL ON FUNCTION business.portal_grant_labels() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.portal_grant_labels() TO anna_business_runtime;

-- Confere a cópia documental e o limite mesmo em escrita direta pelo runtime.
CREATE FUNCTION business.guard_portal_publication() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM business.portal_grants g JOIN business.document_versions v ON v.tenant_id=g.tenant_id AND v.id=NEW.version_id JOIN business.documents d ON d.tenant_id=v.tenant_id AND d.id=v.document_id AND d.id=NEW.document_id AND d.company_id=g.company_id JOIN core.parties pa ON pa.tenant_id=g.tenant_id AND pa.id=g.party_id AND pa.status='active'
 WHERE g.tenant_id=NEW.tenant_id AND g.id=NEW.grant_id AND g.revoked_at IS NULL AND (now() AT TIME ZONE 'America/Fortaleza')::date BETWEEN g.valid_from AND g.valid_until
 AND ((g.portal_role='customer' AND d.party_id=g.party_id AND d.category IN ('commercial','contract','financial','fiscal','operational') AND NEW.accounting_competence IS NULL) OR (g.portal_role='accountant' AND d.category IN ('fiscal','financial','contract','corporate')))
 AND (NEW.company_name,NEW.party_name,NEW.category,NEW.title,NEW.reference,NEW.version_no,NEW.filename,NEW.content) IS NOT DISTINCT FROM (d.company_name,pa.legal_name,d.category,d.title,d.reference,v.version_no,v.filename,v.content))
 OR COALESCE((SELECT sum(size_bytes) FROM business.portal_publications WHERE tenant_id=NEW.tenant_id),0)+octet_length(NEW.content)>16777216 THEN RAISE EXCEPTION 'Versão, concessão ou limite incompatível' USING ERRCODE='P0932'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_portal_publication() FROM PUBLIC;
CREATE TRIGGER portal_publication_copy_guard BEFORE INSERT ON business.portal_publications FOR EACH ROW EXECUTE FUNCTION business.guard_portal_publication();
CREATE FUNCTION business.guard_portal_service_update() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE prior text; next_seq integer;
BEGIN
 SELECT COALESCE((SELECT u.status FROM business.portal_service_updates u WHERE u.tenant_id=NEW.tenant_id AND u.case_id=NEW.case_id ORDER BY seq DESC LIMIT 1),'requested'),COALESCE((SELECT max(seq) FROM business.portal_service_updates WHERE tenant_id=NEW.tenant_id AND case_id=NEW.case_id),0)+1 INTO prior,next_seq;
 IF NEW.seq<>next_seq OR NOT ((prior='requested' AND NEW.status IN ('accepted','cancelled')) OR (prior='accepted' AND NEW.status IN ('in_progress','cancelled')) OR (prior='in_progress' AND NEW.status IN ('waiting_customer','completed','cancelled')) OR (prior='waiting_customer' AND NEW.status IN ('in_progress','cancelled'))) THEN RAISE EXCEPTION 'Transição inválida' USING ERRCODE='P0932'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_portal_service_update() FROM PUBLIC;
CREATE TRIGGER portal_service_update_guard BEFORE INSERT ON business.portal_service_updates FOR EACH ROW EXECUTE FUNCTION business.guard_portal_service_update();

CREATE FUNCTION business.run_portal_command(p_kind text,p_request uuid,p_payload jsonb) RETURNS TABLE(item jsonb,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid; v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_scope text; v_grant uuid; v_hash text; v_count integer; v_old business.portal_command_receipts%ROWTYPE; v_result jsonb;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação exige transação serializável' USING ERRCODE='40001'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('grant_create','grant_revoke','publish','publication_revoke','pendency_create','pendency_close','case_owner','case_customer','case_update') OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>32768 THEN RAISE EXCEPTION 'Comando inválido' USING ERRCODE='22023'; END IF;
 v_scope:=CASE WHEN p_kind='case_customer' THEN 'customer' ELSE 'owner' END;
 IF v_scope='customer' THEN v_grant:=(p_payload->>'grant_id')::uuid; END IF;
 IF NOT COALESCE(business.portal_scope_allowed(v_tenant,v_scope,v_grant),false) THEN RAISE EXCEPTION 'Concessão necessária' USING ERRCODE='42501'; END IF;
 v_hash:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.portal_command_receipts(tenant_id,actor_id,request_id,scope,grant_id,operation,fingerprint) VALUES(v_tenant,v_actor,p_request,v_scope,v_grant,p_kind,v_hash) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.portal_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Recibo indisponível' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.grant_id IS DISTINCT FROM v_grant OR v_old.fingerprint<>v_hash THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0931'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind
 WHEN 'grant_create' THEN SELECT jsonb_build_object('grant_id',x.grant_id) INTO v_result FROM business.create_portal_grant((p_payload->>'company_id')::uuid,(p_payload->>'party_id')::uuid,(p_payload->>'user_id')::uuid,p_payload->>'portal_role',(p_payload->>'valid_from')::date,(p_payload->>'valid_until')::date,p_payload->>'reason',p_request) x;
 WHEN 'grant_revoke' THEN SELECT jsonb_build_object('grant_id',x.grant_id) INTO v_result FROM business.revoke_portal_grant((p_payload->>'id')::uuid,p_payload->>'reason',p_request) x;
 WHEN 'publish' THEN
  IF p_payload->>'competence' IS NULL THEN SELECT jsonb_build_object('publication_id',x.publication_id) INTO v_result FROM business.publish_portal_document((p_payload->>'grant_id')::uuid,(p_payload->>'version_id')::uuid,p_payload->>'reason',p_request) x;
  ELSE SELECT jsonb_build_object('publication_id',x.publication_id) INTO v_result FROM business.publish_accounting_document((p_payload->>'grant_id')::uuid,(p_payload->>'version_id')::uuid,p_payload->>'reason',p_request,(p_payload->>'competence')::date,p_payload->>'accounting_kind') x; END IF;
 WHEN 'publication_revoke' THEN SELECT jsonb_build_object('publication_id',x.publication_id) INTO v_result FROM business.revoke_portal_document((p_payload->>'id')::uuid,p_payload->>'reason',p_request) x;
 WHEN 'pendency_create' THEN SELECT jsonb_build_object('pendency_id',x.pendency_id) INTO v_result FROM business.create_accounting_pendency((p_payload->>'grant_id')::uuid,(p_payload->>'competence')::date,p_payload->>'title',p_payload->>'description',(p_payload->>'due_on')::date,p_request) x;
 WHEN 'pendency_close' THEN SELECT jsonb_build_object('pendency_id',x.pendency_id) INTO v_result FROM business.close_accounting_pendency((p_payload->>'id')::uuid,p_payload->>'reason',p_request) x;
 WHEN 'case_owner' THEN SELECT jsonb_build_object('case_id',x.case_id) INTO v_result FROM business.create_portal_service_case((p_payload->>'grant_id')::uuid,(p_payload->>'contract_id')::uuid,p_payload->>'title',p_payload->>'description',p_request,'owner') x;
 WHEN 'case_customer' THEN SELECT jsonb_build_object('case_id',x.case_id) INTO v_result FROM business.create_portal_service_case(v_grant,NULL,p_payload->>'title',p_payload->>'description',p_request,'customer') x;
 WHEN 'case_update' THEN SELECT jsonb_build_object('update_id',x.update_id) INTO v_result FROM business.add_portal_service_update((p_payload->>'id')::uuid,p_payload->>'status',p_payload->>'message',p_request) x;
 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras do portal' USING ERRCODE='P0932'; END IF;
 UPDATE business.portal_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Recibo não confirmado' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_portal_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_portal_command(text,uuid,jsonb) TO anna_business_runtime;
