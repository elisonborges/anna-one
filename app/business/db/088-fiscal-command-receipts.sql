-- 088: recibos idempotentes em GED e fiscal declaratório, com cancelamento externo documentado.
-- Payload normalizado recebe apenas hash; resposta preserva IDs/revisões/códigos, não PII ou valores.
CREATE TABLE business.fiscal_command_receipts (
 tenant_id uuid NOT NULL REFERENCES business.tenants(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN ('ged_create','ged_upload','profile_create','fiscal_create','obligation_create','obligation_close','fiscal_cancel')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE business.fiscal_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.fiscal_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY fiscal_receipt_read ON business.fiscal_command_receipts FOR SELECT TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true)
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=fiscal_command_receipts.tenant_id AND m.user_id=fiscal_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
);
CREATE POLICY fiscal_receipt_insert ON business.fiscal_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=fiscal_command_receipts.tenant_id AND m.user_id=fiscal_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
);
CREATE POLICY fiscal_receipt_finish ON business.fiscal_command_receipts FOR UPDATE TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=fiscal_command_receipts.tenant_id AND m.user_id=fiscal_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
) WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=fiscal_command_receipts.tenant_id AND m.user_id=fiscal_command_receipts.actor_id AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
);
REVOKE ALL ON business.fiscal_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.fiscal_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.fiscal_command_receipts TO anna_business_runtime;

-- Dispatcher explícito (sem SQL dinâmico). Reserva, operação nativa, auditoria e recibo são atômicos.

-- Cancelamento externo declarado, evidência GED separada, sem comunicação fiscal.
CREATE TABLE business.fiscal_document_cancellations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL,fiscal_document_id uuid NOT NULL,
 cancelled_on date NOT NULL,evidence_id uuid NOT NULL,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 source_reference text NOT NULL CHECK(length(btrim(source_reference)) BETWEEN 1 AND 200),
 operation_id uuid NOT NULL,created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,fiscal_document_id) REFERENCES business.fiscal_documents(tenant_id,id),
 FOREIGN KEY(tenant_id,evidence_id) REFERENCES business.documents(tenant_id,id),
 UNIQUE(tenant_id,fiscal_document_id),UNIQUE(tenant_id,operation_id)
);
ALTER TABLE business.fiscal_document_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.fiscal_document_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY fiscal_cancel_read ON business.fiscal_document_cancellations FOR SELECT TO anna_business_runtime USING (
 tenant_id::text=current_setting('anna.tenant_id',true) AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=fiscal_document_cancellations.tenant_id AND m.user_id::text=current_setting('anna.actor_id',true) AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
);
CREATE POLICY fiscal_cancel_insert ON business.fiscal_document_cancellations FOR INSERT TO anna_business_runtime WITH CHECK (
 tenant_id::text=current_setting('anna.tenant_id',true) AND created_by::text=current_setting('anna.actor_id',true)
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=fiscal_document_cancellations.tenant_id AND m.user_id::text=current_setting('anna.actor_id',true) AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
 AND EXISTS(SELECT 1 FROM business.fiscal_documents f JOIN business.documents d ON d.tenant_id=f.tenant_id AND d.company_id=f.company_id AND d.category='fiscal' WHERE f.tenant_id=fiscal_document_cancellations.tenant_id AND f.id=fiscal_document_cancellations.fiscal_document_id AND f.declared_status='issued' AND d.id=fiscal_document_cancellations.evidence_id AND d.id<>f.document_id AND fiscal_document_cancellations.cancelled_on BETWEEN f.issued_on AND (now() AT TIME ZONE 'America/Fortaleza')::date)
);
REVOKE ALL ON business.fiscal_document_cancellations FROM PUBLIC;
GRANT SELECT,INSERT ON business.fiscal_document_cancellations TO anna_business_runtime;
CREATE FUNCTION business.record_fiscal_cancellation(p_id uuid,p_date date,p_evidence uuid,p_reason text,p_source text,p_op uuid)
RETURNS TABLE(cancellation_id uuid) LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$
 WITH inserted AS (
 INSERT INTO business.fiscal_document_cancellations(tenant_id,fiscal_document_id,cancelled_on,evidence_id,reason,source_reference,operation_id,created_by)
 SELECT f.tenant_id,f.id,p_date,d.id,btrim(p_reason),btrim(p_source),p_op,current_setting('anna.actor_id',true)::uuid
 FROM business.fiscal_documents f JOIN business.documents d ON d.tenant_id=f.tenant_id AND d.company_id=f.company_id AND d.category='fiscal'
 WHERE f.tenant_id=current_setting('anna.tenant_id',true)::uuid AND f.id=p_id AND f.declared_status='issued' AND d.id=p_evidence AND d.id<>f.document_id
 AND p_date BETWEEN f.issued_on AND (now() AT TIME ZONE 'America/Fortaleza')::date AND length(btrim(p_reason)) BETWEEN 1 AND 500 AND length(btrim(p_source)) BETWEEN 1 AND 200
 ON CONFLICT DO NOTHING RETURNING id,tenant_id,fiscal_document_id,created_by
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT tenant_id,created_by,'fiscal_document',fiscal_document_id,'update',p_op,jsonb_build_object('cancellation_id',id,'external_cancellation',true) FROM inserted
 ) SELECT id FROM inserted
$$;
REVOKE ALL ON FUNCTION business.record_fiscal_cancellation(uuid,date,uuid,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.record_fiscal_cancellation(uuid,date,uuid,text,text,uuid) TO anna_business_runtime;

CREATE FUNCTION business.run_fiscal_command(p_kind text,p_request uuid,p_payload jsonb)
RETURNS TABLE(item jsonb,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE
 v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;
 v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_fingerprint text;
 v_role text;
 v_count integer;
 v_old business.fiscal_command_receipts%ROWTYPE;
 v_result jsonb;
BEGIN
 SELECT m.role INTO v_role FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=v_tenant AND m.user_id=v_actor AND m.active AND t.kind='internal' AND t.status='active';
 IF v_role IS DISTINCT FROM 'owner'
 THEN RAISE EXCEPTION 'Comando documental/fiscal não autorizado' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação documental/fiscal exige transação serializável' USING ERRCODE='40001'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('ged_create','ged_upload','profile_create','fiscal_create','obligation_create','obligation_close','fiscal_cancel')
 OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>(CASE WHEN p_kind='ged_upload' THEN 1405000 ELSE 32768 END)
 THEN RAISE EXCEPTION 'Comando documental/fiscal inválido' USING ERRCODE='22023'; END IF;
 v_fingerprint:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.fiscal_command_receipts(tenant_id,actor_id,request_id,operation,fingerprint)
 VALUES(v_tenant,v_actor,p_request,p_kind,v_fingerprint) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.fiscal_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Operação concorrente; consulte o cadastro' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.fingerprint<>v_fingerprint THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0881'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind
 WHEN 'ged_create' THEN
  SELECT jsonb_build_object('document_id',x.document_id,'document_code',x.document_code::text) INTO v_result FROM business.create_document((p_payload->>'company_id')::uuid,(p_payload->>'party_id')::uuid,p_payload->>'category',p_payload->>'title',p_payload->>'reference',(p_payload->>'issued_on')::date,(p_payload->>'expires_on')::date,p_payload->>'notes',p_request) x;
 WHEN 'ged_upload' THEN
  SELECT jsonb_build_object('version_id',x.version_id,'version_no',x.version_no,'sha256_hex',x.sha256_hex) INTO v_result FROM business.create_document_version((p_payload->>'id')::uuid,p_payload->>'filename',p_payload->>'content',p_payload->>'note',p_request) x;
 WHEN 'profile_create' THEN
  SELECT jsonb_build_object('profile_id',x.profile_id) INTO v_result FROM business.create_fiscal_profile((p_payload->>'company_id')::uuid,(p_payload->>'establishment_id')::uuid,(p_payload->>'effective_on')::date,p_payload->>'regime',p_payload->>'nature_code',p_payload->>'cnae',p_payload->>'uf',p_payload->>'municipality_code',p_payload->>'state_registration',p_payload->>'municipal_registration',p_payload->>'address',p_payload->>'source_reference',p_request) x;
 WHEN 'fiscal_create' THEN
  SELECT jsonb_build_object('fiscal_document_id',x.fiscal_document_id) INTO v_result FROM business.create_fiscal_document((p_payload->>'establishment_id')::uuid,(p_payload->>'document_id')::uuid,(p_payload->>'counterparty_id')::uuid,p_payload->>'direction',p_payload->>'kind',p_payload->>'number',p_payload->>'series',p_payload->>'external_key',(p_payload->>'issued_on')::date,(p_payload->>'total')::numeric,p_payload->>'declared_status',p_payload->>'source_reference',p_request) x;
 WHEN 'obligation_create' THEN
  SELECT jsonb_build_object('obligation_id',x.obligation_id) INTO v_result FROM business.create_fiscal_obligation((p_payload->>'establishment_id')::uuid,p_payload->>'title',p_payload->>'kind',p_payload->>'period',(p_payload->>'due_on')::date,p_payload->>'source_reference',(p_payload->>'document_id')::uuid,p_request) x;
 WHEN 'obligation_close' THEN
  SELECT jsonb_build_object('obligation_id',x.obligation_id) INTO v_result FROM business.close_fiscal_obligation((p_payload->>'id')::uuid,p_payload->>'status',(p_payload->>'closed_on')::date,p_payload->>'note',(p_payload->>'evidence_id')::uuid,p_request) x;
 WHEN 'fiscal_cancel' THEN
  SELECT jsonb_build_object('cancellation_id',x.cancellation_id) INTO v_result FROM business.record_fiscal_cancellation((p_payload->>'id')::uuid,(p_payload->>'cancelled_on')::date,(p_payload->>'evidence_id')::uuid,p_payload->>'reason',p_payload->>'source_reference',p_request) x;
 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras documentais/fiscais' USING ERRCODE='P0882'; END IF;
 UPDATE business.fiscal_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Não foi possível confirmar o recibo' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_fiscal_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_fiscal_command(text,uuid,jsonb) TO anna_business_runtime;

-- Evidência fiscal obrigatória para novos registros de cumprimento; históricos permanecem preservados.
CREATE OR REPLACE FUNCTION business.close_fiscal_obligation(p_id uuid,p_status text,p_date date,p_note text,p_evidence uuid,p_op uuid)
RETURNS TABLE(obligation_id uuid) LANGUAGE sql SECURITY INVOKER AS $$
 WITH changed AS (
 UPDATE business.fiscal_obligations o SET status=p_status,closed_on=p_date,closed_by=current_setting('anna.actor_id',true)::uuid,closure_note=btrim(p_note),evidence_id=p_evidence,closure_operation_id=p_op
 WHERE o.tenant_id=current_setting('anna.tenant_id',true)::uuid AND o.id=p_id AND o.status='pending' AND p_status IN ('fulfilled','cancelled')
 AND (p_status<>'fulfilled' OR p_evidence IS NOT NULL)
 AND p_date<=(now() AT TIME ZONE 'America/Fortaleza')::date AND length(btrim(p_note)) BETWEEN 1 AND 1000
 AND (p_evidence IS NULL OR EXISTS(SELECT 1 FROM business.documents d WHERE d.tenant_id=o.tenant_id AND d.id=p_evidence AND d.company_id=o.company_id AND d.category='fiscal'))
 RETURNING o.id,o.tenant_id,o.closed_by
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT tenant_id,closed_by,'fiscal_obligation',id,'update',p_op,jsonb_build_object('status',p_status,'closed_on',p_date,'evidence_id',p_evidence) FROM changed
 ) SELECT id FROM changed
$$;
