-- 078: Restrict reconciliation to a receivable originating in the exact checkout order's contract.
-- Does not perform settlement or modify existing records. Net/fee accounting still needs homologation.
CREATE OR REPLACE FUNCTION business.reconcile_infinitepay(p_confirmation uuid, p_installment uuid, p_gross bigint, p_fee bigint, p_net bigint, p_day date, p_reference text, p_op uuid)
 RETURNS TABLE(reconciliation_id uuid)
 LANGUAGE plpgsql
AS $function$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid; a uuid:=current_setting('anna.actor_id',true)::uuid; x record; sid uuid; rid uuid;
BEGIN
 IF NOT COALESCE(business.hr_admin(t),false) OR p_gross IS NULL OR p_fee IS NULL OR p_net IS NULL OR p_fee<0 OR p_fee>p_gross OR p_net<>p_gross-p_fee OR p_day IS NULL OR p_op IS NULL THEN RETURN; END IF;
 SELECT r.id INTO rid FROM business.infinitepay_reconciliations r WHERE r.tenant_id=t AND r.confirmation_id=p_confirmation AND r.installment_id=p_installment AND r.gross_cents=p_gross AND r.fee_cents=p_fee AND r.net_cents=p_net AND r.settled_on=p_day AND r.reference=btrim(p_reference);
 IF FOUND THEN RETURN QUERY SELECT rid; RETURN; END IF;
 SELECT i.id,i.revision,c.method,c.amount_cents INTO x FROM business.infinitepay_confirmations c
 JOIN business.infinitepay_checkouts k ON k.tenant_id=c.tenant_id AND k.id=c.checkout_id
 JOIN business.proposals p ON p.tenant_id=k.tenant_id AND p.id=k.proposal_id
 JOIN business.contracts ct ON ct.tenant_id=k.tenant_id AND ct.order_id=k.order_id AND ct.seller_id=k.seller_id AND ct.seller_id=p.seller_id AND ct.customer_id=p.customer_id
 JOIN business.financial_obligations o ON o.tenant_id=ct.tenant_id AND o.contract_id=ct.id AND o.company_id=ct.seller_id AND o.counterparty_id=ct.payer_id AND o.direction='receivable' AND o.currency=ct.currency AND o.contract_revision=ct.revision
 JOIN business.financial_installments i ON i.tenant_id=o.tenant_id AND i.obligation_id=o.id
 WHERE c.tenant_id=t AND c.id=p_confirmation AND i.id=p_installment AND i.remaining=i.amount AND i.amount*100=c.amount_cents AND o.installment_count=1 AND o.amount*100=k.amount_cents AND c.amount_cents=k.amount_cents AND p_gross=c.amount_cents
 AND NOT EXISTS (SELECT 1 FROM business.financial_obligations other WHERE other.tenant_id=o.tenant_id AND other.contract_id=ct.id AND other.direction='receivable' AND other.id<>o.id AND other.amount=o.amount AND other.currency=o.currency)
 AND NOT EXISTS(SELECT 1 FROM business.infinitepay_reconciliations r WHERE r.tenant_id=t AND (r.confirmation_id=c.id OR r.installment_id=i.id));
 IF NOT FOUND THEN RETURN; END IF;
 SELECT s.settlement_id INTO sid FROM business.settle_financial_installment(x.id,x.revision,p_gross::numeric/100,0,0,0,p_day,CASE WHEN x.method='pix' THEN 'pix' ELSE 'card' END,'InfinitePay: '||left(btrim(p_reference),180),p_op) s;
 IF sid IS NULL THEN RETURN; END IF;
 INSERT INTO business.infinitepay_reconciliations(tenant_id,confirmation_id,installment_id,settlement_id,gross_cents,fee_cents,net_cents,reference,settled_on,operation_id,created_by)
 VALUES(t,p_confirmation,p_installment,sid,p_gross,p_fee,p_net,btrim(p_reference),p_day,p_op,a) RETURNING id INTO rid;
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details) VALUES(t,a,'infinitepay_reconciliation',rid,'create',p_op,jsonb_build_object('settlement_id',sid,'fee_cents',p_fee,'net_cents',p_net));
 RETURN QUERY SELECT rid;
END $function$;
