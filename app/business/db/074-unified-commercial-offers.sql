-- 074: Catálogo unificado. Não cria pedidos ou cobranças.
BEGIN;
CREATE TABLE business.commercial_offers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, seller_id uuid NOT NULL,
 list_id uuid NOT NULL, code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9._-]{0,39}$'),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 150),
 kind text NOT NULL CHECK(kind IN ('plan','bundle')),
 scope_unit text NOT NULL CHECK(scope_unit IN ('unit','seat','device','institution','screen')),
 min_quantity integer NOT NULL CHECK(min_quantity BETWEEN 1 AND 1000000),
 max_quantity integer NOT NULL CHECK(max_quantity BETWEEN min_quantity AND 1000000),
 valid_from date NOT NULL, valid_until date NOT NULL CHECK(valid_until>=valid_from),
 discount_bp integer NOT NULL CHECK(discount_bp BETWEEN 0 AND 10000),
 operation_id uuid NOT NULL, created_by uuid NOT NULL REFERENCES public.app_users(id), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,id), UNIQUE(tenant_id,seller_id,code), UNIQUE(tenant_id,operation_id),
 FOREIGN KEY(tenant_id,seller_id) REFERENCES business.companies(tenant_id,party_id),
 FOREIGN KEY(tenant_id,list_id) REFERENCES business.price_lists(tenant_id,id));
CREATE TABLE business.commercial_offer_items (
 tenant_id uuid NOT NULL, offer_id uuid NOT NULL, item_id uuid NOT NULL, list_id uuid NOT NULL, price_from date NOT NULL,
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 1000000),
 module_id uuid REFERENCES public.modules(id) ON DELETE RESTRICT, module_code text,
 CHECK((module_id IS NULL AND module_code IS NULL) OR (module_id IS NOT NULL AND module_code IS NOT NULL AND length(btrim(module_code)) BETWEEN 1 AND 100)),
 PRIMARY KEY(tenant_id,offer_id,item_id),
 FOREIGN KEY(tenant_id,offer_id) REFERENCES business.commercial_offers(tenant_id,id),
 FOREIGN KEY(tenant_id,list_id,item_id,price_from) REFERENCES business.price_entries(tenant_id,list_id,item_id,valid_from));
CREATE TABLE business.commercial_offer_promotions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, offer_id uuid NOT NULL,
 code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9._-]{0,39}$'), kind text NOT NULL CHECK(kind IN ('coupon','courtesy')),
 discount_bp integer NOT NULL CHECK(discount_bp BETWEEN 1 AND 10000),
 valid_from date NOT NULL, valid_until date NOT NULL CHECK(valid_until>=valid_from),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 300),
 operation_id uuid NOT NULL, created_by uuid NOT NULL REFERENCES public.app_users(id), created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(kind<>'courtesy' OR discount_bp=10000),
 UNIQUE(tenant_id,offer_id,code), UNIQUE(tenant_id,operation_id),
 FOREIGN KEY(tenant_id,offer_id) REFERENCES business.commercial_offers(tenant_id,id));
CREATE TABLE business.commercial_offer_revocations (
 tenant_id uuid NOT NULL, offer_id uuid NOT NULL, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 300),
 operation_id uuid NOT NULL, created_by uuid NOT NULL REFERENCES public.app_users(id), created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,offer_id), UNIQUE(tenant_id,operation_id),
 FOREIGN KEY(tenant_id,offer_id) REFERENCES business.commercial_offers(tenant_id,id));
DO $policy$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['commercial_offers','commercial_offer_items','commercial_offer_promotions','commercial_offer_revocations'] LOOP
  EXECUTE format('ALTER TABLE business.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('ALTER TABLE business.%I FORCE ROW LEVEL SECURITY',tab);
  EXECUTE format('CREATE POLICY offer_read ON business.%I FOR SELECT USING(business.hr_admin(tenant_id))',tab);
  IF tab='commercial_offer_items' THEN
   EXECUTE format('CREATE POLICY offer_insert ON business.%I FOR INSERT WITH CHECK(business.hr_admin(tenant_id))',tab);
  ELSE
   EXECUTE format('CREATE POLICY offer_insert ON business.%I FOR INSERT WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting(''anna.actor_id'',true))',tab);
  END IF;
  EXECUTE format('REVOKE ALL ON business.%I FROM PUBLIC,anna_business_runtime',tab);
  EXECUTE format('GRANT SELECT,INSERT ON business.%I TO anna_business_runtime',tab);
 END LOOP;
END $policy$;
CREATE FUNCTION business.create_commercial_offer(p_seller uuid,p_list uuid,p_code text,p_name text,p_kind text,p_scope text,p_min integer,p_max integer,p_from date,p_until date,p_discount integer,p_items jsonb,p_op uuid)
RETURNS TABLE(offer_id uuid) LANGUAGE plpgsql SECURITY INVOKER AS $fn$
DECLARE t uuid:=current_setting('anna.tenant_id',true)::uuid; a uuid:=current_setting('anna.actor_id',true)::uuid; new_id uuid; n integer; inserted integer;
BEGIN
 IF NOT COALESCE(business.hr_admin(t),false) THEN RETURN; END IF;
 IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RETURN; END IF;
 n:=jsonb_array_length(p_items);
 IF n NOT BETWEEN 1 AND 20 OR (p_kind='plan' AND n<>1) OR (p_kind='bundle' AND n<2) THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM business.price_lists l JOIN core.parties p ON p.tenant_id=l.tenant_id AND p.id=l.seller_id WHERE l.tenant_id=t AND l.id=p_list AND l.seller_id=p_seller AND p.status='active') THEN RETURN; END IF;
 INSERT INTO business.commercial_offers(tenant_id,seller_id,list_id,code,name,kind,scope_unit,min_quantity,max_quantity,valid_from,valid_until,discount_bp,operation_id,created_by)
 VALUES(t,p_seller,p_list,p_code,btrim(p_name),p_kind,p_scope,p_min,p_max,p_from,p_until,p_discount,p_op) ON CONFLICT DO NOTHING RETURNING id INTO new_id;
 IF new_id IS NULL THEN RETURN; END IF;
 INSERT INTO business.commercial_offer_items(tenant_id,offer_id,item_id,list_id,price_from,quantity,module_id,module_code)
 SELECT t,new_id,i.id,p_list,e.valid_from,x.quantity,x.module_id,x.module_code
 FROM jsonb_to_recordset(p_items) AS x(item_id uuid,price_from date,quantity integer,module_id uuid,module_code text)
 JOIN business.catalog_items i ON i.tenant_id=t AND i.id=x.item_id AND i.status='active'
 JOIN business.price_entries e ON e.tenant_id=t AND e.list_id=p_list AND e.item_id=i.id AND e.valid_from=x.price_from AND e.unit=i.unit
 WHERE e.valid_from<=p_from AND (e.valid_until IS NULL OR e.valid_until>=p_until) AND (x.module_id IS NULL OR i.kind='license');
 GET DIAGNOSTICS inserted=ROW_COUNT;
 IF inserted<>n THEN RAISE EXCEPTION 'offer_items_invalid' USING ERRCODE='23514'; END IF;
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 VALUES(t,a,'commercial_offer',new_id,'create',p_op,jsonb_build_object('code',p_code,'items',n));
 RETURN QUERY SELECT new_id;
END $fn$;
CREATE FUNCTION business.add_offer_promotion(p_offer uuid,p_code text,p_kind text,p_discount integer,p_from date,p_until date,p_reason text,p_op uuid)
RETURNS TABLE(promotion_id uuid) LANGUAGE sql SECURITY INVOKER AS $fn$
 WITH inserted AS (
 INSERT INTO business.commercial_offer_promotions(tenant_id,offer_id,code,kind,discount_bp,valid_from,valid_until,reason,operation_id,created_by)
 SELECT o.tenant_id,o.id,p_code,p_kind,p_discount,p_from,p_until,btrim(p_reason),p_op,current_setting('anna.actor_id',true)::uuid
 FROM business.commercial_offers o WHERE o.id=p_offer AND business.hr_admin(o.tenant_id) AND p_from>=o.valid_from AND p_until<=o.valid_until AND NOT EXISTS(SELECT 1 FROM business.commercial_offer_revocations r WHERE r.tenant_id=o.tenant_id AND r.offer_id=o.id)
 ON CONFLICT DO NOTHING RETURNING id,tenant_id,created_by
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT tenant_id,created_by,'commercial_offer_promotion',id,'create',p_op,jsonb_build_object('offer_id',p_offer,'kind',p_kind) FROM inserted
 ) SELECT id FROM inserted
$fn$;
CREATE FUNCTION business.revoke_commercial_offer(p_offer uuid,p_reason text,p_op uuid)
RETURNS TABLE(offer_id uuid) LANGUAGE sql SECURITY INVOKER AS $fn$
 WITH inserted AS (
 INSERT INTO business.commercial_offer_revocations(tenant_id,offer_id,reason,operation_id,created_by)
 SELECT o.tenant_id,o.id,btrim(p_reason),p_op,current_setting('anna.actor_id',true)::uuid FROM business.commercial_offers o WHERE o.id=p_offer AND business.hr_admin(o.tenant_id)
 ON CONFLICT DO NOTHING RETURNING tenant_id,offer_id,created_by
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT tenant_id,created_by,'commercial_offer',offer_id,'deactivate',p_op,jsonb_build_object('reason',p_reason) FROM inserted
 ) SELECT inserted.offer_id FROM inserted
$fn$;
REVOKE ALL ON FUNCTION business.create_commercial_offer(uuid,uuid,text,text,text,text,integer,integer,date,date,integer,jsonb,uuid),business.add_offer_promotion(uuid,text,text,integer,date,date,text,uuid),business.revoke_commercial_offer(uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.create_commercial_offer(uuid,uuid,text,text,text,text,integer,integer,date,date,integer,jsonb,uuid),business.add_offer_promotion(uuid,text,text,integer,date,date,text,uuid),business.revoke_commercial_offer(uuid,text,uuid) TO anna_business_runtime;
COMMIT;
