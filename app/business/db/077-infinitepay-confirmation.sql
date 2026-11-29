-- 077: confirmação externa e vínculo explícito a recebível existente; sem criar recebível duplicado.
BEGIN;
CREATE TABLE business.infinitepay_confirmations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, checkout_id uuid NOT NULL REFERENCES business.infinitepay_checkouts(id),
 transaction_nsu text NOT NULL CHECK(length(transaction_nsu) BETWEEN 1 AND 200), slug text NOT NULL CHECK(length(slug) BETWEEN 1 AND 200),
 amount_cents bigint NOT NULL CHECK(amount_cents>=100), paid_cents bigint NOT NULL CHECK(paid_cents>=amount_cents),
 installments integer NOT NULL CHECK(installments BETWEEN 1 AND 12), method text NOT NULL CHECK(method IN ('pix','credit_card')),
 operation_id uuid NOT NULL, created_by uuid NOT NULL REFERENCES public.app_users(id), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,id), UNIQUE(tenant_id,checkout_id), UNIQUE(transaction_nsu), UNIQUE(tenant_id,operation_id));
CREATE TABLE business.infinitepay_reconciliations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, confirmation_id uuid NOT NULL, installment_id uuid NOT NULL, settlement_id uuid NOT NULL,
 gross_cents bigint NOT NULL CHECK(gross_cents>=100), fee_cents bigint NOT NULL CHECK(fee_cents BETWEEN 0 AND gross_cents), net_cents bigint NOT NULL CHECK(net_cents=gross_cents-fee_cents),
 reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 1 AND 200), settled_on date NOT NULL,
 operation_id uuid NOT NULL, created_by uuid NOT NULL REFERENCES public.app_users(id), created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,confirmation_id) REFERENCES business.infinitepay_confirmations(tenant_id,id),
 FOREIGN KEY(tenant_id,installment_id) REFERENCES business.financial_installments(tenant_id,id),
 FOREIGN KEY(tenant_id,settlement_id) REFERENCES business.financial_settlements(tenant_id,id),
 UNIQUE(tenant_id,confirmation_id), UNIQUE(tenant_id,installment_id), UNIQUE(tenant_id,settlement_id), UNIQUE(tenant_id,operation_id));
DO $policy$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['infinitepay_confirmations','infinitepay_reconciliations'] LOOP
 EXECUTE format('ALTER TABLE business.%I ENABLE ROW LEVEL SECURITY',tab);
 EXECUTE format('ALTER TABLE business.%I FORCE ROW LEVEL SECURITY',tab);
 EXECUTE format('CREATE POLICY payment_read ON business.%I FOR SELECT USING(business.hr_admin(tenant_id))',tab);
 EXECUTE format('CREATE POLICY payment_insert ON business.%I FOR INSERT WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting(''anna.actor_id'',true))',tab);
 EXECUTE format('REVOKE ALL ON business.%I FROM PUBLIC,anna_business_runtime',tab);
 EXECUTE format('GRANT SELECT,INSERT ON business.%I TO anna_business_runtime',tab);
 END LOOP;
END $policy$;
CREATE FUNCTION business.record_infinitepay_confirmation(p_checkout uuid,p_tx text,p_slug text,p_amount bigint,p_paid bigint,p_installments integer,p_method text,p_op uuid)
RETURNS TABLE(confirmation_id uuid) LANGUAGE sql SECURITY INVOKER AS $fn$
 WITH ins AS (
 INSERT INTO business.infinitepay_confirmations(tenant_id,checkout_id,transaction_nsu,slug,amount_cents,paid_cents,installments,method,operation_id,created_by)
 SELECT c.tenant_id,c.id,p_tx,p_slug,p_amount,p_paid,p_installments,p_method,p_op,current_setting('anna.actor_id',true)::uuid
 FROM business.infinitepay_checkouts c WHERE c.tenant_id=current_setting('anna.tenant_id',true)::uuid AND c.id=p_checkout AND c.amount_cents=p_amount AND c.checkout_url IS NOT NULL AND business.hr_admin(c.tenant_id)
 ON CONFLICT DO NOTHING RETURNING id,tenant_id,created_by
 ), logged AS (INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT tenant_id,created_by,'infinitepay_confirmation',id,'create',p_op,jsonb_build_object('checkout_id',p_checkout,'amount_cents',p_amount) FROM ins)
 SELECT id FROM ins UNION ALL SELECT c.id FROM business.infinitepay_confirmations c WHERE c.tenant_id=current_setting('anna.tenant_id',true)::uuid AND c.checkout_id=p_checkout AND c.transaction_nsu=p_tx AND c.slug=p_slug AND c.amount_cents=p_amount AND c.paid_cents=p_paid AND c.installments=p_installments AND c.method=p_method AND NOT EXISTS(SELECT 1 FROM ins)
$fn$;
CREATE FUNCTION business.reconcile_infinitepay(p_confirmation uuid,p_installment uuid,p_gross bigint,p_fee bigint,p_net bigint,p_day date,p_reference text,p_op uuid)
RETURNS TABLE(reconciliation_id uuid) LANGUAGE plpgsql SECURITY INVOKER AS $fn$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid; a uuid:=current_setting('anna.actor_id',true)::uuid; x record; sid uuid; rid uuid;
BEGIN
 IF NOT COALESCE(business.hr_admin(t),false) OR p_gross IS NULL OR p_fee IS NULL OR p_net IS NULL OR p_fee<0 OR p_fee>p_gross OR p_net<>p_gross-p_fee OR p_day IS NULL OR p_op IS NULL THEN RETURN; END IF;
 SELECT r.id INTO rid FROM business.infinitepay_reconciliations r WHERE r.tenant_id=t AND r.confirmation_id=p_confirmation AND r.installment_id=p_installment AND r.gross_cents=p_gross AND r.fee_cents=p_fee AND r.net_cents=p_net AND r.settled_on=p_day AND r.reference=btrim(p_reference);
 IF FOUND THEN RETURN QUERY SELECT rid; RETURN; END IF;
 SELECT i.id,i.revision,c.method,c.amount_cents INTO x FROM business.infinitepay_confirmations c
 JOIN business.infinitepay_checkouts k ON k.tenant_id=c.tenant_id AND k.id=c.checkout_id
 JOIN business.proposals p ON p.tenant_id=k.tenant_id AND p.id=k.proposal_id
 JOIN business.financial_obligations o ON o.tenant_id=p.tenant_id AND o.company_id=p.seller_id AND o.counterparty_id=p.customer_id AND o.direction='receivable'
 JOIN business.financial_installments i ON i.tenant_id=o.tenant_id AND i.obligation_id=o.id
 WHERE c.tenant_id=t AND c.id=p_confirmation AND i.id=p_installment AND i.remaining=i.amount AND i.amount*100=c.amount_cents AND o.installment_count=1 AND p_gross=c.amount_cents
 AND NOT EXISTS(SELECT 1 FROM business.infinitepay_reconciliations r WHERE r.tenant_id=t AND (r.confirmation_id=c.id OR r.installment_id=i.id));
 IF NOT FOUND THEN RETURN; END IF;
 SELECT s.settlement_id INTO sid FROM business.settle_financial_installment(x.id,x.revision,p_gross::numeric/100,0,0,0,p_day,CASE WHEN x.method='pix' THEN 'pix' ELSE 'card' END,'InfinitePay: '||left(btrim(p_reference),180),p_op) s;
 IF sid IS NULL THEN RETURN; END IF;
 INSERT INTO business.infinitepay_reconciliations(tenant_id,confirmation_id,installment_id,settlement_id,gross_cents,fee_cents,net_cents,reference,settled_on,operation_id,created_by)
 VALUES(t,p_confirmation,p_installment,sid,p_gross,p_fee,p_net,btrim(p_reference),p_day,p_op,a) RETURNING id INTO rid;
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details) VALUES(t,a,'infinitepay_reconciliation',rid,'create',p_op,jsonb_build_object('settlement_id',sid,'fee_cents',p_fee,'net_cents',p_net));
 RETURN QUERY SELECT rid;
END $fn$;
REVOKE ALL ON FUNCTION business.record_infinitepay_confirmation(uuid,text,text,bigint,bigint,integer,text,uuid),business.reconcile_infinitepay(uuid,uuid,bigint,bigint,bigint,date,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.record_infinitepay_confirmation(uuid,text,text,bigint,bigint,integer,text,uuid),business.reconcile_infinitepay(uuid,uuid,bigint,bigint,bigint,date,text,uuid) TO anna_business_runtime;
COMMIT;
