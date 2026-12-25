-- Etapa 13: recibos idempotentes e empresa ativa; sem divulgação ou cobrança.
CREATE TABLE business.marketing_command_receipts(
 tenant_id uuid NOT NULL REFERENCES business.tenants(id), actor_id uuid NOT NULL REFERENCES public.app_users(id),
 request_id uuid NOT NULL, 
 operation text NOT NULL CHECK(operation IN ('campaign_create','campaign_transition','campaign_result','channel_create','attribution_create','attribution_revoke')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'), result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE business.marketing_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.marketing_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY marketing_receipt_read ON business.marketing_command_receipts FOR SELECT TO anna_business_runtime USING(actor_id::text=current_setting('anna.actor_id',true) AND business.hr_admin(tenant_id));
CREATE POLICY marketing_receipt_insert ON business.marketing_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.hr_admin(tenant_id));
CREATE POLICY marketing_receipt_finish ON business.marketing_command_receipts FOR UPDATE TO anna_business_runtime USING(actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL AND business.hr_admin(tenant_id)) WITH CHECK(actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL AND business.hr_admin(tenant_id));
REVOKE ALL ON business.marketing_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.marketing_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.marketing_command_receipts TO anna_business_runtime;
CREATE FUNCTION business.guard_marketing_company() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM business.companies c JOIN core.parties p ON p.tenant_id=c.tenant_id AND p.id=c.party_id WHERE c.tenant_id=NEW.tenant_id AND c.party_id=NEW.company_id AND p.status='active') THEN RAISE EXCEPTION 'Empresa ativa necessária' USING ERRCODE='P0942'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_marketing_company() FROM PUBLIC;
CREATE TRIGGER marketing_campaigns_company_guard BEFORE INSERT OR UPDATE ON business.marketing_campaigns FOR EACH ROW EXECUTE FUNCTION business.guard_marketing_company();
CREATE TRIGGER marketing_campaigns_serial_guard BEFORE INSERT OR UPDATE ON business.marketing_campaigns FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER marketing_campaign_events_company_guard BEFORE INSERT OR UPDATE ON business.marketing_campaign_events FOR EACH ROW EXECUTE FUNCTION business.guard_marketing_company();
CREATE TRIGGER marketing_campaign_events_serial_guard BEFORE INSERT OR UPDATE ON business.marketing_campaign_events FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER marketing_daily_results_company_guard BEFORE INSERT OR UPDATE ON business.marketing_daily_results FOR EACH ROW EXECUTE FUNCTION business.guard_marketing_company();
CREATE TRIGGER marketing_daily_results_serial_guard BEFORE INSERT OR UPDATE ON business.marketing_daily_results FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER commercial_channels_company_guard BEFORE INSERT OR UPDATE ON business.commercial_channels FOR EACH ROW EXECUTE FUNCTION business.guard_marketing_company();
CREATE TRIGGER commercial_channels_serial_guard BEFORE INSERT OR UPDATE ON business.commercial_channels FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER commercial_attributions_company_guard BEFORE INSERT OR UPDATE ON business.commercial_attributions FOR EACH ROW EXECUTE FUNCTION business.guard_marketing_company();
CREATE TRIGGER commercial_attributions_serial_guard BEFORE INSERT OR UPDATE ON business.commercial_attributions FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE FUNCTION business.run_marketing_command(p_kind text,p_request uuid,p_payload jsonb) RETURNS TABLE(item jsonb,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid; v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_company uuid; v_id uuid; v_rev integer; v_hash text; v_count integer; v_old business.marketing_command_receipts%ROWTYPE; v_result jsonb;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação exige transação serializável' USING ERRCODE='40001'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('campaign_create','campaign_transition','campaign_result','channel_create','attribution_create','attribution_revoke') OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>32768 THEN RAISE EXCEPTION 'Comando inválido' USING ERRCODE='22023'; END IF;
 IF NOT COALESCE(business.hr_admin(v_tenant),false) THEN RAISE EXCEPTION 'Marketing restrito ao proprietário' USING ERRCODE='42501'; END IF;
 v_hash:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.marketing_command_receipts(tenant_id,actor_id,request_id,operation,fingerprint) VALUES(v_tenant,v_actor,p_request,p_kind,v_hash) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.marketing_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Recibo indisponível' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.fingerprint<>v_hash THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0941'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 IF p_kind IN ('campaign_create','channel_create','attribution_create') THEN v_company:=(p_payload->>'company_id')::uuid;
 ELSIF p_kind='attribution_revoke' THEN SELECT company_id INTO v_company FROM business.commercial_attributions WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid;
 ELSE SELECT company_id INTO v_company FROM business.marketing_campaigns WHERE tenant_id=v_tenant AND id=(p_payload->>'id')::uuid; END IF;
 IF NOT EXISTS(SELECT 1 FROM business.companies c JOIN core.parties p ON p.tenant_id=c.tenant_id AND p.id=c.party_id WHERE c.tenant_id=v_tenant AND c.party_id=v_company AND p.status='active') THEN RAISE EXCEPTION 'Empresa ativa necessária' USING ERRCODE='P0942'; END IF;
 CASE p_kind
 WHEN 'campaign_create' THEN
  IF (p_payload->>'budget') !~ '^(0|[1-9][0-9]{0,13})([.][0-9]{1,2})?$' THEN RAISE EXCEPTION 'Orçamento inválido' USING ERRCODE='22023'; END IF;
  INSERT INTO business.marketing_campaigns(tenant_id,company_id,code,name,objective,start_on,end_on,budget,operation_id,created_by) VALUES(v_tenant,v_company,p_payload->>'code',p_payload->>'name',p_payload->>'objective',(p_payload->>'start_on')::date,(p_payload->>'end_on')::date,(p_payload->>'budget')::numeric,p_request,v_actor) RETURNING id INTO v_id;
 WHEN 'campaign_transition' THEN
  INSERT INTO business.marketing_campaign_events(tenant_id,company_id,campaign_id,revision,status,reason,operation_id,created_by) VALUES(v_tenant,v_company,(p_payload->>'id')::uuid,(p_payload->>'revision')::int,p_payload->>'status',p_payload->>'reason',p_request,v_actor) RETURNING revision INTO v_rev;
 WHEN 'campaign_result' THEN
  IF (p_payload->>'spend') !~ '^(0|[1-9][0-9]{0,13})([.][0-9]{1,2})?$' THEN RAISE EXCEPTION 'Investimento inválido' USING ERRCODE='22023'; END IF;
  INSERT INTO business.marketing_daily_results(tenant_id,company_id,campaign_id,reported_on,revision,impressions,leads,conversions,spend,source_reference,operation_id,created_by) VALUES(v_tenant,v_company,(p_payload->>'id')::uuid,(p_payload->>'reported_on')::date,(p_payload->>'revision')::int,(p_payload->>'impressions')::bigint,(p_payload->>'leads')::bigint,(p_payload->>'conversions')::bigint,(p_payload->>'spend')::numeric,p_payload->>'source_reference',p_request,v_actor) RETURNING revision INTO v_rev;
 WHEN 'channel_create' THEN
  INSERT INTO business.commercial_channels(tenant_id,company_id,code,name,kind,operation_id,created_by) VALUES(v_tenant,v_company,p_payload->>'code',p_payload->>'name',p_payload->>'kind',p_request,v_actor) RETURNING id INTO v_id;
 WHEN 'attribution_create' THEN
  INSERT INTO business.commercial_attributions(tenant_id,company_id,proposal_id,channel_id,campaign_id,reason,operation_id,created_by) VALUES(v_tenant,v_company,(p_payload->>'proposal_id')::uuid,(p_payload->>'channel_id')::uuid,(p_payload->>'campaign_id')::uuid,p_payload->>'reason',p_request,v_actor) RETURNING id INTO v_id;
 WHEN 'attribution_revoke' THEN
  UPDATE business.commercial_attributions SET revoked_at=now(),revoked_by=v_actor,revoke_reason=p_payload->>'reason',revoke_op=p_request WHERE tenant_id=v_tenant AND company_id=v_company AND id=(p_payload->>'id')::uuid AND revoked_at IS NULL RETURNING id INTO v_id;
 END CASE;
 IF v_id IS NOT NULL THEN v_result:=jsonb_build_object('id',v_id); ELSIF v_rev IS NOT NULL THEN v_result:=jsonb_build_object('revision',v_rev); END IF;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras de marketing' USING ERRCODE='P0942'; END IF;
 UPDATE business.marketing_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Recibo não confirmado' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_marketing_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_marketing_command(text,uuid,jsonb) TO anna_business_runtime;
