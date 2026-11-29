-- 076: uma tentativa externa por pedido. Sem baixa ou confirmação financeira.
BEGIN;
CREATE TABLE business.infinitepay_checkouts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, proposal_id uuid NOT NULL, order_id uuid NOT NULL REFERENCES business.commercial_orders(id),
 seller_id uuid NOT NULL, amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN 100 AND 9007199254740991),
 expires_at timestamptz NOT NULL, checkout_url text CHECK(checkout_url IS NULL OR length(checkout_url) BETWEEN 1 AND 2048),
 operation_id uuid NOT NULL, created_by uuid NOT NULL REFERENCES public.app_users(id), created_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz, CHECK((checkout_url IS NULL)=(completed_at IS NULL)),
 UNIQUE(tenant_id,order_id), UNIQUE(tenant_id,operation_id),
 FOREIGN KEY(tenant_id,proposal_id) REFERENCES business.proposals(tenant_id,id),
 FOREIGN KEY(tenant_id,seller_id) REFERENCES business.companies(tenant_id,party_id));
ALTER TABLE business.infinitepay_checkouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.infinitepay_checkouts FORCE ROW LEVEL SECURITY;
CREATE POLICY checkout_read ON business.infinitepay_checkouts FOR SELECT USING(business.hr_admin(tenant_id));
CREATE POLICY checkout_insert ON business.infinitepay_checkouts FOR INSERT WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true) AND checkout_url IS NULL AND EXISTS(SELECT 1 FROM business.commercial_orders o JOIN business.proposals p ON p.tenant_id=o.tenant_id AND p.id=o.proposal_id WHERE o.tenant_id=infinitepay_checkouts.tenant_id AND o.id=infinitepay_checkouts.order_id AND p.id=infinitepay_checkouts.proposal_id AND p.seller_id=infinitepay_checkouts.seller_id AND p.status='converted' AND o.status='pending_contract' AND o.total*100=infinitepay_checkouts.amount_cents));
CREATE POLICY checkout_complete ON business.infinitepay_checkouts FOR UPDATE USING(business.hr_admin(tenant_id) AND checkout_url IS NULL) WITH CHECK(business.hr_admin(tenant_id) AND checkout_url IS NOT NULL AND completed_at IS NOT NULL);
REVOKE ALL ON business.infinitepay_checkouts FROM PUBLIC,anna_business_runtime;
GRANT SELECT,INSERT ON business.infinitepay_checkouts TO anna_business_runtime;
GRANT UPDATE(checkout_url,completed_at) ON business.infinitepay_checkouts TO anna_business_runtime;
CREATE FUNCTION business.reserve_infinitepay_checkout(p_order uuid,p_seller uuid,p_op uuid)
RETURNS TABLE(checkout_id uuid,amount_cents bigint,expires_at timestamptz,checkout_url text,claimed boolean) LANGUAGE plpgsql SECURITY INVOKER AS $fn$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid; a uuid:=current_setting('anna.actor_id',true)::uuid; x business.infinitepay_checkouts%ROWTYPE;
BEGIN
 IF NOT COALESCE(business.hr_admin(t),false) THEN RETURN; END IF;
 INSERT INTO business.infinitepay_checkouts(tenant_id,proposal_id,order_id,seller_id,amount_cents,expires_at,operation_id,created_by)
 SELECT t,p.id,o.id,p.seller_id,(o.total*100)::bigint,date_trunc('second',now())+interval '24 hours',p_op,a
 FROM business.commercial_orders o JOIN business.proposals p ON p.tenant_id=o.tenant_id AND p.id=o.proposal_id JOIN business.offer_proposal_links l ON l.tenant_id=p.tenant_id AND l.proposal_id=p.id JOIN core.parties s ON s.tenant_id=p.tenant_id AND s.id=p.seller_id
 WHERE o.tenant_id=t AND o.id=p_order AND p.seller_id=p_seller AND s.status='active' AND p.status='converted' AND o.status='pending_contract' AND o.total BETWEEN 1 AND 90071992547409.91
 ON CONFLICT DO NOTHING RETURNING * INTO x;
 IF FOUND THEN
  INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details) VALUES(t,a,'infinitepay_checkout',x.id,'create',p_op,jsonb_build_object('order_id',p_order,'amount_cents',x.amount_cents));
  RETURN QUERY SELECT x.id,x.amount_cents,x.expires_at,x.checkout_url,true; RETURN;
 END IF;
 RETURN QUERY SELECT c.id,c.amount_cents,c.expires_at,c.checkout_url,false FROM business.infinitepay_checkouts c WHERE c.tenant_id=t AND c.order_id=p_order AND c.seller_id=p_seller;
END $fn$;
CREATE FUNCTION business.complete_infinitepay_checkout(p_id uuid,p_url text,p_op uuid)
RETURNS TABLE(checkout_id uuid) LANGUAGE sql SECURITY INVOKER AS $fn$
 WITH changed AS (UPDATE business.infinitepay_checkouts c SET checkout_url=p_url,completed_at=now() WHERE c.tenant_id=current_setting('anna.tenant_id',true)::uuid AND c.id=p_id AND c.operation_id=p_op AND c.checkout_url IS NULL AND business.hr_admin(c.tenant_id) RETURNING c.id,c.tenant_id),
 logged AS (INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details) SELECT tenant_id,current_setting('anna.actor_id',true)::uuid,'infinitepay_checkout',id,'update',p_op,jsonb_build_object('link_created',true) FROM changed)
 SELECT id FROM changed
$fn$;
REVOKE ALL ON FUNCTION business.reserve_infinitepay_checkout(uuid,uuid,uuid),business.complete_infinitepay_checkout(uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.reserve_infinitepay_checkout(uuid,uuid,uuid),business.complete_infinitepay_checkout(uuid,text,uuid) TO anna_business_runtime;
COMMIT;
