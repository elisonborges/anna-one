-- Etapa 14: leitura da parcela exata, segurança transacional e projeção de caixa líquido.
CREATE FUNCTION business.infinitepay_receivable(p_tenant uuid,p_confirmation uuid)
RETURNS TABLE(installment_id uuid, installment_revision integer, obligation_code text, contract_code text, title text, due_on date, amount_cents bigint, method text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT i.id,i.revision,o.code::text,ct.code::text,o.title,i.due_on,c.amount_cents,c.method
FROM business.infinitepay_confirmations c
 JOIN business.infinitepay_checkouts k ON k.tenant_id=c.tenant_id AND k.id=c.checkout_id
 JOIN business.proposals p ON p.tenant_id=k.tenant_id AND p.id=k.proposal_id
 JOIN business.contracts ct ON ct.tenant_id=k.tenant_id AND ct.order_id=k.order_id AND ct.seller_id=k.seller_id AND ct.seller_id=p.seller_id AND ct.customer_id=p.customer_id
 JOIN business.financial_obligations o ON o.tenant_id=ct.tenant_id AND o.contract_id=ct.id AND o.company_id=ct.seller_id AND o.counterparty_id=ct.payer_id AND o.direction='receivable' AND o.currency=ct.currency AND o.contract_revision=ct.revision
 JOIN business.financial_installments i ON i.tenant_id=o.tenant_id AND i.obligation_id=o.id
 WHERE c.tenant_id=p_tenant AND c.id=p_confirmation AND i.remaining=i.amount AND i.amount*100=c.amount_cents AND o.installment_count=1 AND o.amount*100=k.amount_cents AND c.amount_cents=k.amount_cents
 AND NOT EXISTS (SELECT 1 FROM business.financial_obligations other WHERE other.tenant_id=o.tenant_id AND other.contract_id=ct.id AND other.direction='receivable' AND other.id<>o.id AND other.amount=o.amount AND other.currency=o.currency)
 AND NOT EXISTS(SELECT 1 FROM business.infinitepay_reconciliations r WHERE r.tenant_id=p_tenant AND (r.confirmation_id=c.id OR r.installment_id=i.id))
 AND business.hr_admin(p_tenant)
$$;
REVOKE ALL ON FUNCTION business.infinitepay_receivable(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.infinitepay_receivable(uuid,uuid) TO anna_business_runtime;
CREATE OR REPLACE FUNCTION business.reconcile_infinitepay(p_confirmation uuid, p_installment uuid, p_gross bigint, p_fee bigint, p_net bigint, p_day date, p_reference text, p_op uuid)
 RETURNS TABLE(reconciliation_id uuid)
 LANGUAGE plpgsql
SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid; a uuid:=current_setting('anna.actor_id',true)::uuid; x record; sid uuid; rid uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Transação serializável necessária' USING ERRCODE='40001'; END IF;
 IF NOT COALESCE(business.hr_admin(t),false) OR p_gross IS NULL OR p_fee IS NULL OR p_net IS NULL OR p_fee<0 OR p_fee>p_gross OR p_net<=0 OR p_gross<100 OR p_net<>p_gross-p_fee OR p_day IS NULL OR p_day>(now() AT TIME ZONE 'America/Fortaleza')::date OR p_op IS NULL OR length(btrim(p_reference)) NOT BETWEEN 1 AND 200 THEN RETURN; END IF;
 SELECT r.id INTO rid FROM business.infinitepay_reconciliations r WHERE r.tenant_id=t AND r.confirmation_id=p_confirmation AND r.installment_id=p_installment AND r.gross_cents=p_gross AND r.fee_cents=p_fee AND r.net_cents=p_net AND r.settled_on=p_day AND r.reference=btrim(p_reference);
 IF FOUND THEN RETURN QUERY SELECT rid; RETURN; END IF;
 SELECT r.installment_id AS id,r.installment_revision AS revision,r.method,r.amount_cents INTO x FROM business.infinitepay_receivable(t,p_confirmation) r WHERE r.installment_id=p_installment AND r.amount_cents=p_gross;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT s.settlement_id INTO sid FROM business.settle_financial_installment(x.id,x.revision,p_gross::numeric/100,0,0,0,p_day,CASE WHEN x.method='pix' THEN 'pix' ELSE 'card' END,'InfinitePay: '||left(btrim(p_reference),180),p_op) s;
 IF sid IS NULL THEN RETURN; END IF;
 INSERT INTO business.infinitepay_reconciliations(tenant_id,confirmation_id,installment_id,settlement_id,gross_cents,fee_cents,net_cents,reference,settled_on,operation_id,created_by)
 VALUES(t,p_confirmation,p_installment,sid,p_gross,p_fee,p_net,btrim(p_reference),p_day,p_op,a) RETURNING id INTO rid;
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details) VALUES(t,a,'infinitepay_reconciliation',rid,'create',p_op,jsonb_build_object('settlement_id',sid,'fee_cents',p_fee,'net_cents',p_net));
 RETURN QUERY SELECT rid;
END $$;

CREATE VIEW business.financial_settlement_cash WITH (security_invoker=true) AS
 SELECT s.id,s.tenant_id,s.code,s.installment_id,s.principal,s.discount,s.interest,s.fine,
 COALESCE(r.net_cents::numeric/100,s.cash_amount)::numeric(20,2) AS cash_amount,
 s.cash_amount AS gross_cash_amount,COALESCE(r.fee_cents::numeric/100,0)::numeric(20,2) AS provider_fee,
 s.settled_on,s.method,s.reference,s.request_id,s.created_by,s.created_at
 FROM business.financial_settlements s LEFT JOIN business.infinitepay_reconciliations r ON r.tenant_id=s.tenant_id AND r.settlement_id=s.id;
REVOKE ALL ON business.financial_settlement_cash FROM PUBLIC;
GRANT SELECT ON business.financial_settlement_cash TO anna_business_runtime;
CREATE OR REPLACE VIEW business.treasury_movements WITH (security_invoker=true) AS
 SELECT l.tenant_id,l.account_id,s.id AS source_id,'settlement'::text AS kind,s.settled_on AS occurred_on,CASE WHEN o.direction='receivable' THEN s.cash_amount ELSE -s.cash_amount END AS amount,'BXA-'||s.code::text AS reference
 FROM business.treasury_settlement_links l JOIN business.financial_settlement_cash s ON s.tenant_id=l.tenant_id AND s.id=l.settlement_id JOIN business.financial_installments i ON i.tenant_id=s.tenant_id AND i.id=s.installment_id JOIN business.financial_obligations o ON o.tenant_id=i.tenant_id AND o.id=i.obligation_id WHERE s.cash_amount>0
 UNION ALL SELECT l.tenant_id,l.account_id,s.id,'reversal',v.reversed_on,CASE WHEN o.direction='receivable' THEN -s.cash_amount ELSE s.cash_amount END,'BXA-'||s.code::text FROM business.treasury_settlement_links l JOIN business.financial_settlement_cash s ON s.tenant_id=l.tenant_id AND s.id=l.settlement_id JOIN business.financial_reversals v ON v.tenant_id=s.tenant_id AND v.settlement_id=s.id JOIN business.financial_installments i ON i.tenant_id=s.tenant_id AND i.id=s.installment_id JOIN business.financial_obligations o ON o.tenant_id=i.tenant_id AND o.id=i.obligation_id WHERE s.cash_amount>0
 UNION ALL SELECT tenant_id,source_id,id,'transfer',occurred_on,-amount,reference FROM business.treasury_transfers
 UNION ALL SELECT tenant_id,destination_id,id,'transfer',occurred_on,amount,reference FROM business.treasury_transfers;
CREATE OR REPLACE FUNCTION business.link_treasury_settlement(p_settlement uuid,p_account uuid,p_request uuid)
RETURNS TABLE(link_id uuid) LANGUAGE sql SECURITY INVOKER AS $$
 WITH inserted AS (
 INSERT INTO business.treasury_settlement_links(tenant_id,settlement_id,account_id,request_id,created_by)
 SELECT a.tenant_id,s.id,a.id,p_request,current_setting('anna.actor_id',true)::uuid
 FROM business.treasury_accounts a JOIN business.financial_settlement_cash s ON s.tenant_id=a.tenant_id JOIN business.financial_installments i ON i.tenant_id=s.tenant_id AND i.id=s.installment_id JOIN business.financial_obligations o ON o.tenant_id=i.tenant_id AND o.id=i.obligation_id AND o.company_id=a.company_id
 WHERE a.tenant_id=current_setting('anna.tenant_id',true)::uuid AND a.id=p_account AND s.id=p_settlement AND s.cash_amount>0 AND s.settled_on>=a.opening_on
 ON CONFLICT DO NOTHING RETURNING id,tenant_id,created_by
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT tenant_id,created_by,'treasury_link',id,'create',p_request,jsonb_build_object('settlement_id',p_settlement,'account_id',p_account) FROM inserted
 ) SELECT id FROM inserted
$$;

CREATE FUNCTION business.guard_infinitepay_reconciliation() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM business.infinitepay_confirmations c JOIN business.infinitepay_checkouts k ON k.tenant_id=c.tenant_id AND k.id=c.checkout_id
 JOIN business.proposals p ON p.tenant_id=k.tenant_id AND p.id=k.proposal_id
 JOIN business.contracts ct ON ct.tenant_id=k.tenant_id AND ct.order_id=k.order_id AND ct.seller_id=k.seller_id AND ct.customer_id=p.customer_id
 JOIN business.financial_obligations o ON o.tenant_id=ct.tenant_id AND o.contract_id=ct.id AND o.contract_revision=ct.revision AND o.company_id=ct.seller_id AND o.counterparty_id=ct.payer_id AND o.direction='receivable' AND o.currency=ct.currency
 JOIN business.financial_installments i ON i.tenant_id=o.tenant_id AND i.obligation_id=o.id AND i.id=NEW.installment_id
 JOIN business.financial_settlements s ON s.tenant_id=i.tenant_id AND s.installment_id=i.id AND s.id=NEW.settlement_id
 WHERE c.tenant_id=NEW.tenant_id AND c.id=NEW.confirmation_id AND c.amount_cents=k.amount_cents AND NEW.gross_cents=c.amount_cents AND NEW.net_cents>0 AND o.installment_count=1 AND o.amount*100=c.amount_cents AND i.remaining=0 AND i.amount*100=c.amount_cents
 AND s.principal=i.amount AND s.discount=0 AND s.interest=0 AND s.fine=0 AND s.settled_on=NEW.settled_on AND s.request_id=NEW.operation_id
 AND s.method=CASE WHEN c.method='pix' THEN 'pix' ELSE 'card' END
 AND s.created_by=NEW.created_by AND NOT EXISTS(SELECT 1 FROM business.financial_reversals v WHERE v.tenant_id=s.tenant_id AND v.settlement_id=s.id))
 THEN RAISE EXCEPTION 'Conciliação incompatível com a origem financeira' USING ERRCODE='P0952'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_infinitepay_reconciliation() FROM PUBLIC;
CREATE TRIGGER infinitepay_reconciliation_origin_guard BEFORE INSERT ON business.infinitepay_reconciliations FOR EACH ROW EXECUTE FUNCTION business.guard_infinitepay_reconciliation();
CREATE TRIGGER infinitepay_checkouts_serial_guard BEFORE INSERT OR UPDATE ON business.infinitepay_checkouts FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER infinitepay_confirmations_serial_guard BEFORE INSERT OR UPDATE ON business.infinitepay_confirmations FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();
CREATE TRIGGER infinitepay_reconciliations_serial_guard BEFORE INSERT OR UPDATE ON business.infinitepay_reconciliations FOR EACH ROW EXECUTE FUNCTION business.require_critical_serializable();

CREATE FUNCTION business.guard_infinitepay_confirmation() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM business.infinitepay_checkouts k WHERE k.tenant_id=NEW.tenant_id AND k.id=NEW.checkout_id AND k.checkout_url IS NOT NULL AND k.amount_cents=NEW.amount_cents) THEN RAISE EXCEPTION 'Pagamento incompatível com checkout' USING ERRCODE='P0952'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION business.guard_infinitepay_confirmation() FROM PUBLIC;
CREATE TRIGGER infinitepay_confirmation_origin_guard BEFORE INSERT ON business.infinitepay_confirmations FOR EACH ROW EXECUTE FUNCTION business.guard_infinitepay_confirmation();
