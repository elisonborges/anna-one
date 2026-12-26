-- Etapa 17: referências consultivas por fonte e simulações, sem baixa, faturamento ou repasse.
CREATE TABLE business.partner_commercial_evidence(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL REFERENCES business.tenants(id),source text NOT NULL CHECK(source IN ('guia','media')),
 external_key text NOT NULL CHECK(length(external_key) BETWEEN 1 AND 100),institution_id uuid NOT NULL CHECK(institution_id='2a17b944-5d32-426a-b73d-8ae2a870db86'::uuid),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object' AND octet_length(snapshot::text)<=4096),
 fingerprint text NOT NULL CHECK(fingerprint=encode(sha256(convert_to(snapshot::text,'UTF8')),'hex')),
 checked_at timestamptz NOT NULL,created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,id),UNIQUE(tenant_id,source,external_key,fingerprint)
);
CREATE TABLE business.partner_commission_previews(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL,evidence_id uuid NOT NULL,
 order_id uuid NOT NULL,contract_id uuid NOT NULL,right_id uuid NOT NULL,base_cents bigint NOT NULL CHECK(base_cents BETWEEN 1 AND 9007199254740991),
 rate_bps integer NOT NULL CHECK(rate_bps BETWEEN 0 AND 10000),
 commission_cents bigint GENERATED ALWAYS AS (floor((base_cents::numeric*rate_bps+5000)/10000)::bigint) STORED,
 assumptions text NOT NULL CHECK(length(btrim(assumptions)) BETWEEN 1 AND 500),
 created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,evidence_id) REFERENCES business.partner_commercial_evidence(tenant_id,id),
 UNIQUE(tenant_id,id)
);
CREATE TABLE business.partner_commercial_receipts(
 tenant_id uuid NOT NULL REFERENCES business.tenants(id), actor_id uuid NOT NULL REFERENCES public.app_users(id), request_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN ('record','preview')), fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE business.partner_commercial_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.partner_commercial_evidence FORCE ROW LEVEL SECURITY;
ALTER TABLE business.partner_commission_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.partner_commission_previews FORCE ROW LEVEL SECURITY;
ALTER TABLE business.partner_commercial_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.partner_commercial_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY partner_evidence_read ON business.partner_commercial_evidence FOR SELECT TO anna_business_runtime USING(business.hr_admin(tenant_id));
CREATE POLICY partner_evidence_write ON business.partner_commercial_evidence FOR INSERT TO anna_business_runtime WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true));
CREATE POLICY partner_preview_read ON business.partner_commission_previews FOR SELECT TO anna_business_runtime USING(business.hr_admin(tenant_id));
CREATE POLICY partner_preview_write ON business.partner_commission_previews FOR INSERT TO anna_business_runtime WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true));
CREATE POLICY partner_receipt_read ON business.partner_commercial_receipts FOR SELECT TO anna_business_runtime USING(business.hr_admin(tenant_id) AND actor_id::text=current_setting('anna.actor_id',true));
CREATE POLICY partner_receipt_insert ON business.partner_commercial_receipts FOR INSERT TO anna_business_runtime WITH CHECK(business.hr_admin(tenant_id) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL);
CREATE POLICY partner_receipt_finish ON business.partner_commercial_receipts FOR UPDATE TO anna_business_runtime USING(business.hr_admin(tenant_id) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL) WITH CHECK(business.hr_admin(tenant_id) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL);
REVOKE ALL ON business.partner_commercial_evidence,business.partner_commission_previews,business.partner_commercial_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.partner_commercial_evidence,business.partner_commission_previews,business.partner_commercial_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.partner_commercial_receipts TO anna_business_runtime;
CREATE TRIGGER partner_evidence_serial BEFORE INSERT ON business.partner_commercial_evidence FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER partner_preview_serial BEFORE INSERT ON business.partner_commission_previews FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
-- Returns only the matching reconciled Business order, contract and Media-specific right; no charge or license action.
CREATE FUNCTION business.media_partner_base(p_tenant uuid,p_snapshot jsonb)
RETURNS TABLE(order_id uuid,contract_id uuid,right_id uuid,net_cents bigint) LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT o.id,c.id,r.id,z.net_cents FROM business.commercial_orders o JOIN business.contracts c ON c.tenant_id=o.tenant_id AND c.order_id=o.id
 JOIN business.license_rights r ON r.tenant_id=c.tenant_id AND r.contract_id=c.id
 JOIN business.infinitepay_checkouts k ON k.tenant_id=o.tenant_id AND k.order_id=o.id AND k.seller_id=c.seller_id AND k.amount_cents=o.total*100
 JOIN business.infinitepay_confirmations v ON v.tenant_id=k.tenant_id AND v.checkout_id=k.id AND v.amount_cents=k.amount_cents
 JOIN business.infinitepay_reconciliations z ON z.tenant_id=v.tenant_id AND z.confirmation_id=v.id AND z.gross_cents=v.amount_cents
 WHERE o.tenant_id=p_tenant AND business.hr_admin(p_tenant)
 AND o.id=(p_snapshot->>'business_order_id')::uuid AND c.id=(p_snapshot->>'business_contract_id')::uuid AND r.id=(p_snapshot->>'business_right_id')::uuid
 AND r.module_code='anna-media-network' AND r.status='registered' AND c.status='active' AND c.signed_on IS NOT NULL AND z.net_cents>0
 AND (p_snapshot->>'campaign_status')='approved' AND (p_snapshot->>'partner_active')::boolean AND (p_snapshot->>'pilot_screens')::int>0 AND (p_snapshot->>'verified_plays')::int>0
 AND (p_snapshot->>'start_date')::date>=GREATEST(c.valid_from,r.valid_from)
 AND (p_snapshot->>'end_date')::date<=COALESCE(LEAST(c.valid_until,c.ended_on,r.valid_until),'2100-12-31'::date)
 AND EXISTS(SELECT 1 FROM core.institution_links l WHERE l.tenant_id=c.tenant_id AND l.party_id=c.customer_id AND l.institution_id='2a17b944-5d32-426a-b73d-8ae2a870db86'::uuid AND l.valid_from<=(p_snapshot->>'start_date')::date AND (l.valid_until IS NULL OR l.valid_until>(p_snapshot->>'end_date')::date))
 AND NOT EXISTS(SELECT 1 FROM business.financial_reversals x WHERE x.tenant_id=z.tenant_id AND x.settlement_id=z.settlement_id)
$$;
REVOKE ALL ON FUNCTION business.media_partner_base(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.media_partner_base(uuid,jsonb) TO anna_business_runtime;
CREATE FUNCTION business.run_partner_commercial(p_kind text,p_request uuid,p_payload jsonb) RETURNS TABLE(item jsonb,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;a uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;h text;old business.partner_commercial_receipts%ROWTYPE;n integer;v_result jsonb;new_id uuid;e business.partner_commercial_evidence%ROWTYPE;b record;v_source text;v_external_key text;v_snapshot jsonb;checked timestamptz;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação exige transação serializável' USING ERRCODE='40001'; END IF;
 IF NOT COALESCE(business.hr_admin(t),false) THEN RAISE EXCEPTION 'Acesso restrito ao proprietário' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_kind NOT IN ('record','preview') OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>8192 THEN RAISE EXCEPTION 'Comando inválido' USING ERRCODE='22023'; END IF;
 h:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.partner_commercial_receipts(tenant_id,actor_id,request_id,operation,fingerprint) VALUES(t,a,p_request,p_kind,h) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n=0 THEN SELECT * INTO old FROM business.partner_commercial_receipts x WHERE x.tenant_id=t AND x.actor_id=a AND x.request_id=p_request;
  IF old.operation<>p_kind OR old.fingerprint<>h THEN RAISE EXCEPTION 'Identificador usado com outro conteúdo' USING ERRCODE='P0981'; END IF;
  IF old.result IS NULL THEN RAISE EXCEPTION 'Recibo incompleto' USING ERRCODE='40001'; END IF;
  RETURN QUERY SELECT old.result,true;RETURN;
 END IF;
 IF p_kind='record' THEN
  v_source:=p_payload->>'source';v_external_key:=p_payload->>'external_key';v_snapshot:=p_payload->'snapshot';checked:=(p_payload->>'checked_at')::timestamptz;
  IF v_source NOT IN ('guia','media') OR checked IS NULL OR checked<now()-interval '10 minutes' OR checked>now()+interval '1 minute'
   OR (v_source='guia' AND (v_snapshot->>'schema' IS DISTINCT FROM 'anna-guia-business-v1' OR v_snapshot->>'order_id' IS DISTINCT FROM v_external_key OR v_snapshot->>'financial_posting' IS DISTINCT FROM 'false'))
   OR (v_source='media' AND (v_snapshot->>'schema' IS DISTINCT FROM 'anna-media-business-v1' OR ('campaign:'||(v_snapshot->>'campaign_id')||':partner:'||(v_snapshot->>'partner_id')) IS DISTINCT FROM v_external_key OR v_snapshot->>'billable' IS DISTINCT FROM 'false' OR v_snapshot->>'settlement_authorized' IS DISTINCT FROM 'false'))
   OR v_snapshot->>'institution_id' IS DISTINCT FROM '2a17b944-5d32-426a-b73d-8ae2a870db86' THEN RAISE EXCEPTION 'Evidência incompatível' USING ERRCODE='P0982'; END IF;
  INSERT INTO business.partner_commercial_evidence(tenant_id,source,external_key,institution_id,snapshot,fingerprint,checked_at,created_by) VALUES(t,v_source,v_external_key,'2a17b944-5d32-426a-b73d-8ae2a870db86',v_snapshot,encode(sha256(convert_to(v_snapshot::text,'UTF8')),'hex'),checked,a) ON CONFLICT DO NOTHING RETURNING id INTO new_id;
  IF new_id IS NULL THEN SELECT x.id INTO new_id FROM business.partner_commercial_evidence x WHERE x.tenant_id=t AND x.source=v_source AND x.external_key=v_external_key AND x.snapshot=v_snapshot; END IF;
  v_result:=jsonb_build_object('id',new_id,'source',v_source,'external_key',v_external_key);
 ELSE
  SELECT * INTO e FROM business.partner_commercial_evidence x WHERE x.tenant_id=t AND x.id=(p_payload->>'evidence_id')::uuid AND x.source='media' AND EXISTS(SELECT 1 FROM business.partner_commercial_receipts r WHERE r.tenant_id=x.tenant_id AND r.actor_id=a AND r.operation='record' AND r.result->>'id'=x.id::text AND r.created_at>=now()-interval '24 hours');
  IF NOT FOUND OR EXISTS(SELECT 1 FROM business.partner_commercial_evidence x WHERE x.tenant_id=t AND x.source=e.source AND x.external_key=e.external_key AND x.created_at>e.created_at) THEN RAISE EXCEPTION 'Evidência indisponível ou superada' USING ERRCODE='P0982'; END IF;
  SELECT * INTO b FROM business.media_partner_base(t,e.snapshot);
  IF NOT FOUND OR (p_payload->>'base_cents')::bigint>b.net_cents THEN RAISE EXCEPTION 'Origem comercial, prova ou recebimento não confirmado' USING ERRCODE='P0982'; END IF;
  INSERT INTO business.partner_commission_previews(tenant_id,evidence_id,order_id,contract_id,right_id,base_cents,rate_bps,assumptions,created_by) VALUES(t,e.id,b.order_id,b.contract_id,b.right_id,(p_payload->>'base_cents')::bigint,(p_payload->>'rate_bps')::int,p_payload->>'assumptions',a) RETURNING id INTO new_id;
  SELECT jsonb_build_object('id',x.id,'commission_cents',x.commission_cents::text,'base_cents',x.base_cents::text) INTO v_result FROM business.partner_commission_previews x WHERE x.tenant_id=t AND x.id=new_id;
 END IF;
 IF new_id IS NULL OR v_result IS NULL THEN RAISE EXCEPTION 'Recibo não confirmado' USING ERRCODE='40001'; END IF;
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details) VALUES(t,a,'partner_commercial',new_id,'create',p_request,jsonb_build_object('operation',p_kind,'financial_posting',false));
 UPDATE business.partner_commercial_receipts x SET result=v_result WHERE x.tenant_id=t AND x.actor_id=a AND x.request_id=p_request AND x.result IS NULL;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_partner_commercial(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_partner_commercial(text,uuid,jsonb) TO anna_business_runtime;
