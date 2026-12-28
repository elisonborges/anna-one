-- Etapa 12 Media Network: substituição aditiva de funções, sem alterar registros, direitos ou pagamentos.
CREATE OR REPLACE FUNCTION business.media_partner_base(p_tenant uuid,p_snapshot jsonb)
RETURNS TABLE(order_id uuid,contract_id uuid,right_id uuid,net_cents bigint) LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 WITH matches AS (SELECT o.id order_id,c.id contract_id,r.id right_id,z.net_cents FROM business.commercial_orders o JOIN business.contracts c ON c.tenant_id=o.tenant_id AND c.order_id=o.id
 JOIN business.license_rights r ON r.tenant_id=c.tenant_id AND r.contract_id=c.id
 JOIN business.infinitepay_checkouts k ON k.tenant_id=o.tenant_id AND k.order_id=o.id AND k.seller_id=c.seller_id AND k.amount_cents=o.total*100
 JOIN business.infinitepay_confirmations v ON v.tenant_id=k.tenant_id AND v.checkout_id=k.id AND v.amount_cents=k.amount_cents
 JOIN business.infinitepay_reconciliations z ON z.tenant_id=v.tenant_id AND z.confirmation_id=v.id AND z.gross_cents=v.amount_cents
 WHERE o.tenant_id=p_tenant AND business.hr_admin(p_tenant)
 AND o.id=(p_snapshot->>'business_order_id')::uuid AND c.id=(p_snapshot->>'business_contract_id')::uuid AND r.id=(p_snapshot->>'business_right_id')::uuid
 AND r.module_code='anna-media-network' AND r.status='registered' AND r.revoked_at IS NULL AND c.status='active' AND c.signed_on IS NOT NULL AND z.net_cents>0
 AND p_snapshot->>'schema'='anna-media-business-v2' AND p_snapshot->>'proof_audited'='true' AND p_snapshot->>'commercial_release'='false'
 AND p_snapshot->>'campaign_current'='true' AND p_snapshot->>'terminal_kind' IS NULL AND p_snapshot->>'link_revision' IS NOT NULL
 AND (p_snapshot->>'as_of_date')::date=(now() AT TIME ZONE 'America/Fortaleza')::date
 AND (now() AT TIME ZONE 'America/Fortaleza')::date BETWEEN GREATEST(c.valid_from,r.valid_from,(p_snapshot->>'start_date')::date) AND COALESCE(LEAST(c.valid_until,c.ended_on,r.valid_until,(p_snapshot->>'end_date')::date),'2100-12-31'::date)
 AND (p_snapshot->>'campaign_status')='approved' AND (p_snapshot->>'partner_active')::boolean AND (p_snapshot->>'pilot_screens')::int>0 AND (p_snapshot->>'verified_plays')::int>0
 AND (p_snapshot->>'start_date')::date>=GREATEST(c.valid_from,r.valid_from)
 AND (p_snapshot->>'end_date')::date<=COALESCE(LEAST(c.valid_until,c.ended_on,r.valid_until),'2100-12-31'::date)
 AND EXISTS(SELECT 1 FROM core.institution_links l WHERE l.tenant_id=c.tenant_id AND l.party_id=c.customer_id AND l.institution_id='2a17b944-5d32-426a-b73d-8ae2a870db86'::uuid AND l.valid_from<=(p_snapshot->>'start_date')::date AND (l.valid_until IS NULL OR l.valid_until>(p_snapshot->>'end_date')::date))
 AND NOT EXISTS(SELECT 1 FROM business.financial_reversals x WHERE x.tenant_id=z.tenant_id AND x.settlement_id=z.settlement_id))
 SELECT m.order_id,m.contract_id,m.right_id,m.net_cents FROM matches m WHERE (SELECT count(*) FROM matches)=1
$$;
CREATE OR REPLACE FUNCTION business.run_partner_commercial(p_kind text,p_request uuid,p_payload jsonb) RETURNS TABLE(item jsonb,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;a uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;h text;old business.partner_commercial_receipts%ROWTYPE;n integer;v_result jsonb;new_id uuid;e business.partner_commercial_evidence%ROWTYPE;b record;v_source text;v_external_key text;v_snapshot jsonb;checked timestamptz;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação exige transação serializável' USING ERRCODE='40001'; END IF;
 IF NOT COALESCE(business.hr_admin(t),false) THEN RAISE EXCEPTION 'Acesso restrito ao proprietário' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_kind NOT IN ('record','preview') OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>8192 THEN RAISE EXCEPTION 'Comando inválido' USING ERRCODE='22023'; END IF;
 -- Repeating an already committed calculation returns its historical receipt; its fresh lookup timestamp is not part of command identity.
 h:=encode(sha256(convert_to((CASE WHEN p_kind='preview' THEN p_payload-'source_check' ELSE p_payload END)::text,'UTF8')),'hex');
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
   OR (v_source='media' AND (COALESCE(v_snapshot->>'schema','') NOT IN ('anna-media-business-v1','anna-media-business-v2') OR ('campaign:'||(v_snapshot->>'campaign_id')||':partner:'||(v_snapshot->>'partner_id')) IS DISTINCT FROM v_external_key OR v_snapshot->>'billable' IS DISTINCT FROM 'false' OR v_snapshot->>'settlement_authorized' IS DISTINCT FROM 'false'))
   OR v_snapshot->>'institution_id' IS DISTINCT FROM '2a17b944-5d32-426a-b73d-8ae2a870db86' THEN RAISE EXCEPTION 'Evidência incompatível' USING ERRCODE='P0982'; END IF;
  INSERT INTO business.partner_commercial_evidence(tenant_id,source,external_key,institution_id,snapshot,fingerprint,checked_at,created_by) VALUES(t,v_source,v_external_key,'2a17b944-5d32-426a-b73d-8ae2a870db86',v_snapshot,encode(sha256(convert_to(v_snapshot::text,'UTF8')),'hex'),checked,a) ON CONFLICT DO NOTHING RETURNING id INTO new_id;
  IF new_id IS NULL THEN SELECT x.id INTO new_id FROM business.partner_commercial_evidence x WHERE x.tenant_id=t AND x.source=v_source AND x.external_key=v_external_key AND x.snapshot=v_snapshot; END IF;
  v_result:=jsonb_build_object('id',new_id,'source',v_source,'external_key',v_external_key);
 ELSE
  SELECT * INTO e FROM business.partner_commercial_evidence x WHERE x.tenant_id=t AND x.id=(p_payload->>'evidence_id')::uuid AND x.source='media' AND EXISTS(SELECT 1 FROM business.partner_commercial_receipts r WHERE r.tenant_id=x.tenant_id AND r.actor_id=a AND r.operation='record' AND r.result->>'id'=x.id::text AND r.created_at>=now()-interval '24 hours');
  IF NOT FOUND THEN RAISE EXCEPTION 'Evidência indisponível ou superada' USING ERRCODE='P0982'; END IF;
  -- A consultative result is not a reservation of the source; the service just queried it using the current Master.
  -- Old evidence and source changes must fail closed, including a day boundary or revised scope.
  checked:=NULLIF(p_payload->'source_check'->>'checked_at','')::timestamptz;
  IF e.snapshot->>'schema' IS DISTINCT FROM 'anna-media-business-v2' OR checked IS NULL OR checked<clock_timestamp()-interval '60 seconds' OR checked>clock_timestamp()+interval '5 seconds'
    OR p_payload->'source_check'->>'source' IS DISTINCT FROM 'media'
    OR p_payload->'source_check'->>'external_key' IS DISTINCT FROM e.external_key
    OR p_payload->'source_check'->'snapshot' IS DISTINCT FROM e.snapshot
  THEN RAISE EXCEPTION 'Consulte novamente a origem Media antes de simular' USING ERRCODE='P0982'; END IF;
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
-- Local Connect queue only: a stable immutable source event can be registered once. No automatic delivery.
CREATE OR REPLACE FUNCTION business.run_media_connect_event(p_request uuid,p_event jsonb)
RETURNS TABLE(item jsonb,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid; a uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 source_id uuid; k text; typ text; ref text; e business.connect_events%ROWTYPE; prior uuid; new_id uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação exige transação serializável' USING ERRCODE='40001'; END IF;
 IF NOT COALESCE(business.hr_admin(t),false) OR a IS NULL THEN RAISE EXCEPTION 'Acesso restrito ao proprietário' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR jsonb_typeof(p_event) IS DISTINCT FROM 'object' OR octet_length(p_event::text)>1024
  OR COALESCE(p_event->>'event_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'Evento inválido' USING ERRCODE='P0982'; END IF;
 source_id:=(p_event->>'event_id')::uuid;k:=p_event->>'event_key';typ:=p_event->>'event_type';ref:=p_event->>'reference';
 IF k IS DISTINCT FROM 'anna-media:'||source_id::text OR COALESCE(typ,'') NOT IN ('media.commercial.link_declared','media.commercial.link_removed')
  OR COALESCE(ref,'') !~ '^campaign:[1-9][0-9]{0,9}$' OR substring(ref from 10)::bigint>2147483647 THEN RAISE EXCEPTION 'Evento inválido' USING ERRCODE='P0982'; END IF;
 SELECT x.event_id INTO prior FROM business.connect_event_actions x WHERE x.tenant_id=t AND x.operation_id=p_request;
 SELECT * INTO e FROM business.connect_events x WHERE x.tenant_id=t AND x.source='other' AND x.event_key=k;
 IF prior IS NOT NULL AND (e.id IS NULL OR prior<>e.id) THEN RAISE EXCEPTION 'Operação já vinculada a outro evento' USING ERRCODE='P0981'; END IF;
 IF e.id IS NOT NULL THEN
  IF e.event_type IS DISTINCT FROM typ OR e.reference IS DISTINCT FROM ref OR e.entity_id IS DISTINCT FROM source_id THEN RAISE EXCEPTION 'Evento divergente' USING ERRCODE='P0981'; END IF;
  RETURN QUERY SELECT jsonb_build_object('id',e.id,'event_key',e.event_key,'status',e.status),true;RETURN;
 END IF;
 SELECT x.event_id INTO new_id FROM business.enqueue_connect_event('other',typ,k,source_id,ref,p_request) x;
 IF new_id IS NULL THEN RAISE EXCEPTION 'Recibo da fila não confirmado' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT jsonb_build_object('id',new_id,'event_key',k,'status','queued'),false;
END $$;
REVOKE ALL ON FUNCTION business.run_media_connect_event(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_media_connect_event(uuid,jsonb) TO anna_business_runtime;

-- Imported Media identities belong to the bridge, never the generic manual queue.
CREATE OR REPLACE FUNCTION business.manual_connect_enqueue(p_source text,p_type text,p_key text,p_entity uuid,p_reference text,p_op uuid)
RETURNS TABLE(event_id uuid,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid;a uuid:=current_setting('anna.actor_id',true)::uuid; old record; result uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Transação serializável necessária' USING ERRCODE='40001'; END IF;
 IF NOT COALESCE(business.hr_admin(t),false) THEN RAISE EXCEPTION 'Acesso Connect necessário' USING ERRCODE='42501'; END IF;
 IF p_op IS NULL OR p_source NOT IN ('master','service_desk','teamhub','accounting','payments','mail','other') OR p_type LIKE 'commercial-entitlement.%' OR lower(btrim(p_key)) LIKE 'commercial-entitlement.%' OR p_type LIKE 'media.commercial.%' OR lower(btrim(p_key)) LIKE 'anna-media:%' THEN RAISE EXCEPTION 'Origem reservada' USING ERRCODE='P0962'; END IF;
 SELECT x.event_id,x.actor_id,x.action,e.source,e.event_type,e.event_key,e.entity_id,e.reference INTO old
 FROM business.connect_event_actions x JOIN business.connect_events e ON e.tenant_id=x.tenant_id AND e.id=x.event_id WHERE x.tenant_id=t AND x.operation_id=p_op;
 IF FOUND THEN
  IF old.actor_id=a AND old.action='enqueue' AND (old.source,old.event_type,old.event_key,old.entity_id,old.reference) IS NOT DISTINCT FROM (p_source,p_type,btrim(p_key),p_entity,btrim(p_reference)) THEN RETURN QUERY SELECT old.event_id,true; RETURN; END IF;
  RAISE EXCEPTION 'Identificador usado com outro conteúdo' USING ERRCODE='P0961';
 END IF;
 SELECT e.event_id INTO result FROM business.enqueue_connect_event(p_source,p_type,p_key,p_entity,p_reference,p_op) e;
 IF result IS NOT NULL THEN RETURN QUERY SELECT result,false; END IF;
END $$;
REVOKE ALL ON FUNCTION business.manual_connect_enqueue(text,text,text,uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.manual_connect_enqueue(text,text,text,uuid,text,uuid) TO anna_business_runtime;
CREATE OR REPLACE FUNCTION business.manual_connect_transition(p_id uuid,p_action text,p_note text,p_op uuid)
RETURNS TABLE(event_id uuid,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid;a uuid:=current_setting('anna.actor_id',true)::uuid; old record;result uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Transação serializável necessária' USING ERRCODE='40001'; END IF;
 IF NOT COALESCE(business.hr_admin(t),false) THEN RAISE EXCEPTION 'Acesso Connect necessário' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM business.connect_events e WHERE e.tenant_id=t AND e.id=p_id AND e.event_type NOT LIKE 'commercial-entitlement.%' AND lower(e.event_key) NOT LIKE 'commercial-entitlement.%' AND e.event_type NOT LIKE 'media.commercial.%' AND lower(e.event_key) NOT LIKE 'anna-media:%') THEN RAISE EXCEPTION 'Evento reservado ao Master ou indisponível' USING ERRCODE='P0962'; END IF;
 SELECT x.event_id,x.actor_id,x.action,x.note INTO old FROM business.connect_event_actions x WHERE x.tenant_id=t AND x.operation_id=p_op;
 IF FOUND THEN
  IF (old.event_id,old.actor_id,old.action,old.note) IS NOT DISTINCT FROM (p_id,a,p_action,btrim(p_note)) THEN RETURN QUERY SELECT old.event_id,true; RETURN; END IF;
  RAISE EXCEPTION 'Identificador usado com outro conteúdo' USING ERRCODE='P0961';
 END IF;
 SELECT e.event_id INTO result FROM business.transition_connect_event(p_id,p_action,p_note,p_op) e;
 IF result IS NOT NULL THEN RETURN QUERY SELECT result,false; END IF;
END $$;
REVOKE ALL ON FUNCTION business.manual_connect_transition(uuid,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.manual_connect_transition(uuid,text,text,uuid) TO anna_business_runtime;
