-- 075: contratação inicia proposta existente; aprovação e conversão permanecem no fluxo comercial.
BEGIN;
CREATE TABLE business.offer_proposal_links (
 tenant_id uuid NOT NULL, proposal_id uuid NOT NULL, offer_id uuid NOT NULL,
 customer_id uuid NOT NULL, promotion_id uuid, quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 1000000),
 discount_bp integer NOT NULL CHECK(discount_bp BETWEEN 0 AND 10000),
 offer_snapshot jsonb NOT NULL, operation_id uuid NOT NULL, created_by uuid NOT NULL REFERENCES public.app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,proposal_id), UNIQUE(tenant_id,operation_id),
 FOREIGN KEY(tenant_id,proposal_id) REFERENCES business.proposals(tenant_id,id),
 FOREIGN KEY(tenant_id,offer_id) REFERENCES business.commercial_offers(tenant_id,id),
 FOREIGN KEY(tenant_id,customer_id) REFERENCES core.parties(tenant_id,id),
 FOREIGN KEY(promotion_id) REFERENCES business.commercial_offer_promotions(id));
ALTER TABLE business.offer_proposal_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.offer_proposal_links FORCE ROW LEVEL SECURITY;
CREATE POLICY offer_proposal_read ON business.offer_proposal_links FOR SELECT USING(business.hr_admin(tenant_id));
CREATE POLICY offer_proposal_insert ON business.offer_proposal_links FOR INSERT WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true));
REVOKE ALL ON business.offer_proposal_links FROM PUBLIC,anna_business_runtime;
GRANT SELECT,INSERT ON business.offer_proposal_links TO anna_business_runtime;
CREATE FUNCTION business.create_offer_proposal(p_offer uuid,p_customer uuid,p_qty integer,p_coupon text,p_op uuid)
RETURNS TABLE(proposal_id uuid,proposal_code bigint,total numeric) LANGUAGE plpgsql SECURITY INVOKER AS $fn$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid; a uuid:=current_setting('anna.actor_id',true)::uuid;
 o business.commercial_offers%ROWTYPE; old business.offer_proposal_links%ROWTYPE; promo business.commercial_offer_promotions%ROWTYPE;
 d integer; payload jsonb; snapshot jsonb; n integer; expected integer; pid uuid; pcode bigint; day date:=CURRENT_DATE;
BEGIN
 IF NOT COALESCE(business.hr_admin(t),false) OR p_qty IS NULL OR p_qty<1 OR p_op IS NULL OR p_customer IS NULL OR p_offer IS NULL THEN RETURN; END IF;
 SELECT * INTO old FROM business.offer_proposal_links l WHERE l.tenant_id=t AND l.operation_id=p_op;
 IF FOUND THEN
  IF old.offer_id<>p_offer OR old.customer_id<>p_customer OR old.quantity<>p_qty OR COALESCE(old.offer_snapshot->>'coupon','')<>COALESCE(p_coupon,'') THEN RETURN; END IF;
  RETURN QUERY SELECT p.id,p.code,(SELECT sum(x.net) FROM business.proposal_lines x WHERE x.tenant_id=t AND x.proposal_id=p.id) FROM business.proposals p WHERE p.tenant_id=t AND p.id=old.proposal_id;
  RETURN;
 END IF;
 SELECT * INTO o FROM business.commercial_offers x WHERE x.tenant_id=t AND x.id=p_offer AND day BETWEEN x.valid_from AND x.valid_until AND p_qty BETWEEN x.min_quantity AND x.max_quantity AND NOT EXISTS(SELECT 1 FROM business.commercial_offer_revocations r WHERE r.tenant_id=t AND r.offer_id=x.id);
 IF NOT FOUND THEN RETURN; END IF;
 d:=o.discount_bp;
 IF COALESCE(p_coupon,'')<>'' THEN
  SELECT * INTO promo FROM business.commercial_offer_promotions x WHERE x.tenant_id=t AND x.offer_id=o.id AND x.code=p_coupon AND day BETWEEN x.valid_from AND x.valid_until;
  IF NOT FOUND THEN RETURN; END IF;
  -- Sem acumulação: aplica o maior desconto elegível.
  d:=greatest(d,promo.discount_bp);
 END IF;
 SELECT count(*) INTO expected FROM business.commercial_offer_items x WHERE x.tenant_id=t AND x.offer_id=o.id;
 SELECT count(*),jsonb_agg(jsonb_build_object('price_entry_id',e.id,'quantity',x.quantity::numeric*p_qty,'discount_pct',d::numeric/100) ORDER BY x.item_id),
 jsonb_agg(jsonb_build_object('item_id',x.item_id,'module_id',x.module_id,'module_code',x.module_code,'unit_price',e.unit_price,'quantity',x.quantity::numeric*p_qty) ORDER BY x.item_id)
 INTO n,payload,snapshot
 FROM business.commercial_offer_items x
 JOIN business.catalog_items i ON i.tenant_id=x.tenant_id AND i.id=x.item_id AND i.status='active'
 JOIN business.price_entries e ON e.tenant_id=x.tenant_id AND e.list_id=x.list_id AND e.item_id=x.item_id AND e.valid_from=x.price_from AND e.unit=i.unit
 WHERE x.tenant_id=t AND x.offer_id=o.id AND x.list_id=o.list_id AND e.valid_from<=day AND (e.valid_until IS NULL OR e.valid_until>=day) AND x.quantity::numeric*p_qty<=999999;
 IF n<>expected OR (o.kind='plan' AND n<>1) OR (o.kind='bundle' AND n NOT BETWEEN 2 AND 20) THEN RETURN; END IF;
 SELECT q.proposal_id,q.proposal_code INTO pid,pcode FROM business.create_proposal(p_customer,o.list_id,NULL,o.name,day,NULL,'Oferta: '||o.code,payload,p_op) q;
 IF pid IS NULL THEN RETURN; END IF;
 INSERT INTO business.offer_proposal_links(tenant_id,proposal_id,offer_id,customer_id,promotion_id,quantity,discount_bp,offer_snapshot,operation_id,created_by)
 VALUES(t,pid,o.id,p_customer,promo.id,p_qty,d,jsonb_build_object('code',o.code,'name',o.name,'scope_unit',o.scope_unit,'coupon',COALESCE(p_coupon,''),'items',snapshot),p_op,a);
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 VALUES(t,a,'offer_proposal',pid,'link',p_op,jsonb_build_object('offer_id',o.id,'discount_bp',d));
 RETURN QUERY SELECT pid,pcode,(SELECT sum(x.net) FROM business.proposal_lines x WHERE x.tenant_id=t AND x.proposal_id=pid);
END $fn$;
REVOKE ALL ON FUNCTION business.create_offer_proposal(uuid,uuid,integer,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.create_offer_proposal(uuid,uuid,integer,text,uuid) TO anna_business_runtime;
COMMIT;
