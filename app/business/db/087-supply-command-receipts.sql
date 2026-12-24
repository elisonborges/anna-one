-- 087: recibos idempotentes de compras, estoque e patrimônio; sem alteração de registros anteriores.
-- Payload normalizado recebe apenas hash; resposta preserva IDs/revisões/códigos, não PII ou valores.
CREATE TABLE business.supply_command_receipts (
 tenant_id uuid NOT NULL REFERENCES business.tenants(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN ('purchase_create','purchase_advance','quote_create','order_create','order_decide','receipt_create','receipt_review','purchase_payable','stock_product','warehouse_create','stock_movement','stock_control','asset_create','asset_move','asset_event')),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 result jsonb CHECK(result IS NULL OR jsonb_typeof(result)='object'),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,actor_id,request_id)
);
ALTER TABLE business.supply_command_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.supply_command_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY supply_receipt_read ON business.supply_command_receipts FOR SELECT TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true)
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=supply_command_receipts.tenant_id AND m.user_id=supply_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
);
CREATE POLICY supply_receipt_insert ON business.supply_command_receipts FOR INSERT TO anna_business_runtime WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=supply_command_receipts.tenant_id AND m.user_id=supply_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
);
CREATE POLICY supply_receipt_finish ON business.supply_command_receipts FOR UPDATE TO anna_business_runtime USING(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=supply_command_receipts.tenant_id AND m.user_id=supply_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
) WITH CHECK(
 tenant_id::text=current_setting('anna.tenant_id',true) AND actor_id::text=current_setting('anna.actor_id',true) AND result IS NOT NULL
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=supply_command_receipts.tenant_id AND m.user_id=supply_command_receipts.actor_id AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
);
REVOKE ALL ON business.supply_command_receipts FROM PUBLIC;
GRANT SELECT,INSERT ON business.supply_command_receipts TO anna_business_runtime;
GRANT UPDATE(result) ON business.supply_command_receipts TO anna_business_runtime;

-- Dispatcher explícito (sem SQL dinâmico). Reserva, operação nativa, auditoria e recibo são atômicos.

-- Regularização documental é ato separado, atribuído ao proprietário e apoiado em nova referência de documento.
-- Quantidade física, divergência original e pedido nunca são reescritos.
CREATE TABLE business.purchase_receipt_reviews (
 tenant_id uuid NOT NULL,receipt_id uuid NOT NULL,review_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 corrected_total numeric(24,2) NOT NULL CHECK(corrected_total>=0),
 document_reference text NOT NULL CHECK(length(btrim(document_reference)) BETWEEN 1 AND 200),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 request_id uuid NOT NULL,created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,receipt_id),UNIQUE(tenant_id,request_id),
 FOREIGN KEY(tenant_id,receipt_id) REFERENCES business.purchase_receipts(tenant_id,id)
);
ALTER TABLE business.purchase_receipt_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.purchase_receipt_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY receipt_review_read ON business.purchase_receipt_reviews FOR SELECT TO anna_business_runtime USING (
 tenant_id::text=current_setting('anna.tenant_id',true) AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=purchase_receipt_reviews.tenant_id AND m.user_id::text=current_setting('anna.actor_id',true) AND m.active AND m.role IN ('owner','registry_editor') AND t.kind='internal' AND t.status='active')
);
CREATE POLICY receipt_review_insert ON business.purchase_receipt_reviews FOR INSERT TO anna_business_runtime WITH CHECK (
 tenant_id::text=current_setting('anna.tenant_id',true) AND created_by::text=current_setting('anna.actor_id',true)
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id WHERE m.tenant_id=purchase_receipt_reviews.tenant_id AND m.user_id::text=current_setting('anna.actor_id',true) AND m.active AND m.role='owner' AND t.kind='internal' AND t.status='active')
 AND EXISTS(SELECT 1 FROM business.purchase_receipts r JOIN business.purchase_orders o ON o.tenant_id=r.tenant_id AND o.id=r.order_id AND o.status='approved' WHERE r.tenant_id=purchase_receipt_reviews.tenant_id AND r.id=purchase_receipt_reviews.receipt_id AND r.status='divergent' AND r.expected_total=purchase_receipt_reviews.corrected_total AND lower(btrim(r.reference))<>lower(btrim(purchase_receipt_reviews.document_reference)) AND r.expected_total>0)
);
REVOKE ALL ON business.purchase_receipt_reviews FROM PUBLIC;
GRANT SELECT,INSERT ON business.purchase_receipt_reviews TO anna_business_runtime;
CREATE VIEW business.purchase_receipts_effective WITH (security_invoker=true) AS
 SELECT r.id,r.tenant_id,r.order_id,r.code,r.reference,r.received_on,r.notes,r.lines,
 COALESCE(v.corrected_total,r.document_total) AS document_total,r.expected_total,
 CASE WHEN v.review_id IS NOT NULL THEN 'matched' ELSE r.status END AS status,
 r.operation_id,r.created_by,r.created_at,r.document_total AS original_document_total,r.status AS original_status,
 v.review_id,v.document_reference AS review_reference,v.reason AS review_reason,v.created_at AS reviewed_at
 FROM business.purchase_receipts r LEFT JOIN business.purchase_receipt_reviews v ON v.tenant_id=r.tenant_id AND v.receipt_id=r.id;
REVOKE ALL ON business.purchase_receipts_effective FROM PUBLIC;
GRANT SELECT ON business.purchase_receipts_effective TO anna_business_runtime;
CREATE FUNCTION business.review_purchase_receipt(p_id uuid,p_amount numeric,p_ref text,p_reason text,p_request uuid)
RETURNS TABLE(review_id uuid) LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$
 WITH inserted AS (
 INSERT INTO business.purchase_receipt_reviews(tenant_id,receipt_id,corrected_total,document_reference,reason,request_id,created_by)
 SELECT r.tenant_id,r.id,p_amount,btrim(p_ref),btrim(p_reason),p_request,current_setting('anna.actor_id',true)::uuid
 FROM business.purchase_receipts r JOIN business.purchase_orders o ON o.tenant_id=r.tenant_id AND o.id=r.order_id AND o.status='approved'
 WHERE r.tenant_id=current_setting('anna.tenant_id',true)::uuid AND r.id=p_id AND r.status='divergent' AND r.expected_total>0 AND p_amount=r.expected_total
 AND p_amount=round(p_amount,2) AND length(btrim(p_ref)) BETWEEN 1 AND 200 AND lower(btrim(p_ref))<>lower(btrim(r.reference)) AND length(btrim(p_reason)) BETWEEN 1 AND 500
 ON CONFLICT DO NOTHING RETURNING tenant_id,receipt_id,purchase_receipt_reviews.review_id,created_by
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT tenant_id,created_by,'purchase_receipt',receipt_id,'update',p_request,jsonb_build_object('review_id',review_id,'documentary_review',true) FROM inserted
 ) SELECT inserted.review_id FROM inserted
$$;
REVOKE ALL ON FUNCTION business.review_purchase_receipt(uuid,numeric,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.review_purchase_receipt(uuid,numeric,text,text,uuid) TO anna_business_runtime;

CREATE FUNCTION business.run_supply_command(p_kind text,p_request uuid,p_payload jsonb)
RETURNS TABLE(item jsonb,reused boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='America/Fortaleza' AS $$
DECLARE
 v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;
 v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_fingerprint text;
 v_role text;
 v_count integer;
 v_old business.supply_command_receipts%ROWTYPE;
 v_result jsonb;
BEGIN
 SELECT m.role INTO v_role FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=v_tenant AND m.user_id=v_actor AND m.active AND t.kind='internal' AND t.status='active';
 IF v_role IS NULL OR v_role NOT IN ('owner','registry_editor') OR (v_role<>'owner' AND NOT (p_kind IN ('purchase_create','quote_create','order_create','receipt_create') OR (p_kind='purchase_advance' AND p_payload->>'status' IN ('submitted','cancelled'))))
 THEN RAISE EXCEPTION 'Comando de suprimentos não autorizado' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'Operação de suprimentos exige transação serializável' USING ERRCODE='40001'; END IF;
 IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('purchase_create','purchase_advance','quote_create','order_create','order_decide','receipt_create','receipt_review','purchase_payable','stock_product','warehouse_create','stock_movement','stock_control','asset_create','asset_move','asset_event')
 OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>32768
 THEN RAISE EXCEPTION 'Comando de suprimentos inválido' USING ERRCODE='22023'; END IF;
 v_fingerprint:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 INSERT INTO business.supply_command_receipts(tenant_id,actor_id,request_id,operation,fingerprint)
 VALUES(v_tenant,v_actor,p_request,p_kind,v_fingerprint) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN
  SELECT * INTO v_old FROM business.supply_command_receipts r WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request;
  IF NOT FOUND OR v_old.result IS NULL THEN RAISE EXCEPTION 'Operação concorrente; consulte o cadastro' USING ERRCODE='40001'; END IF;
  IF v_old.operation<>p_kind OR v_old.fingerprint<>v_fingerprint THEN RAISE EXCEPTION 'Identificador reutilizado com conteúdo diferente' USING ERRCODE='P0871'; END IF;
  RETURN QUERY SELECT v_old.result,true; RETURN;
 END IF;
 CASE p_kind
 WHEN 'purchase_create' THEN
  SELECT jsonb_build_object('purchase_id',x.purchase_id,'purchase_code',x.purchase_code::text) INTO v_result FROM business.create_purchase_request((p_payload->>'company_id')::uuid,(p_payload->>'supplier_id')::uuid,p_payload->>'title',p_payload->>'justification',(p_payload->>'needed_on')::date,p_payload->>'priority',p_payload->'lines',p_request) x;
 WHEN 'purchase_advance' THEN
  SELECT jsonb_build_object('purchase_id',x.purchase_id,'new_status',x.new_status,'new_revision',x.new_revision) INTO v_result FROM business.advance_purchase_request((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,p_payload->>'status',p_payload->>'reason',p_request) x;
 WHEN 'quote_create' THEN
  SELECT jsonb_build_object('quote_id',x.quote_id) INTO v_result FROM business.create_purchase_quote((p_payload->>'id')::uuid,(p_payload->>'supplier_id')::uuid,p_payload->>'reference',(p_payload->>'valid_until')::date,(p_payload->>'delivery_days')::integer,p_payload->>'payment_terms',p_payload->'lines',p_request) x;
 WHEN 'order_create' THEN
  SELECT jsonb_build_object('order_id',x.order_id) INTO v_result FROM business.create_purchase_order((p_payload->>'id')::uuid,(p_payload->>'quote_id')::uuid,p_payload->>'justification',p_request) x;
 WHEN 'order_decide' THEN
  SELECT jsonb_build_object('order_id',x.order_id) INTO v_result FROM business.decide_purchase_order((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,p_payload->>'status',p_payload->>'reason',p_request) x;
 WHEN 'receipt_create' THEN
  SELECT jsonb_build_object('receipt_id',x.receipt_id) INTO v_result FROM business.create_purchase_receipt((p_payload->>'id')::uuid,p_payload->>'reference',(p_payload->>'received_on')::date,p_payload->>'notes',p_payload->'lines',(p_payload->>'document_total')::numeric,p_request) x;
 WHEN 'receipt_review' THEN
  SELECT jsonb_build_object('review_id',x.review_id) INTO v_result FROM business.review_purchase_receipt((p_payload->>'id')::uuid,(p_payload->>'corrected_total')::numeric,p_payload->>'reference',p_payload->>'reason',p_request) x;
 WHEN 'purchase_payable' THEN
  SELECT jsonb_build_object('obligation_id',x.obligation_id,'obligation_code',x.obligation_code::text) INTO v_result FROM business.create_purchase_payable((p_payload->>'id')::uuid,(p_payload->>'first_due')::date,(p_payload->>'count')::integer,p_request) x;
 WHEN 'stock_product' THEN
  SELECT jsonb_build_object('product_id',x.product_id) INTO v_result FROM business.create_stock_product((p_payload->>'company_id')::uuid,(p_payload->>'catalog_item_id')::uuid,p_payload->>'sku',p_payload->>'tracking',p_payload->>'barcode',p_request) x;
 WHEN 'warehouse_create' THEN
  SELECT jsonb_build_object('warehouse_id',x.warehouse_id) INTO v_result FROM business.create_warehouse((p_payload->>'company_id')::uuid,(p_payload->>'establishment_id')::uuid,p_payload->>'code',p_payload->>'name',p_payload->>'location',p_payload->>'responsible',p_request) x;
 WHEN 'stock_movement' THEN
  SELECT jsonb_build_object('movement_id',x.movement_id,'revision',x.revision) INTO v_result FROM business.create_stock_movement((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,p_payload->>'kind',(p_payload->>'moved_on')::date,(p_payload->>'source_warehouse_id')::uuid,(p_payload->>'destination_warehouse_id')::uuid,p_payload->>'trace_key',(p_payload->>'quantity')::numeric,p_payload->>'reference',p_payload->>'reason',(p_payload->>'document_id')::uuid,p_request) x;
 WHEN 'stock_control' THEN
  SELECT jsonb_build_object('control_id',x.control_id,'movement_id',x.movement_id) INTO v_result FROM business.record_stock_control((p_payload->>'product_id')::uuid,(p_payload->>'revision')::integer,(p_payload->>'warehouse_id')::uuid,p_payload->>'kind',(p_payload->>'checked_on')::date,p_payload->>'trace_key',(p_payload->>'quantity')::numeric,(p_payload->>'receipt_id')::uuid,(p_payload->>'receipt_line_id')::uuid,p_payload->>'reason',p_request) x;
 WHEN 'asset_create' THEN
  SELECT jsonb_build_object('asset_id',x.asset_id) INTO v_result FROM business.create_asset((p_payload->>'company_id')::uuid,p_payload->>'tag',p_payload->>'title',p_payload->>'category',p_payload->>'ownership',(p_payload->>'owner_party_id')::uuid,p_payload->>'serial',(p_payload->>'registered_on')::date,(p_payload->>'acquisition_value')::numeric,(p_payload->>'document_id')::uuid,(p_payload->>'establishment_id')::uuid,p_payload->>'location',p_payload->>'responsible',p_payload->>'condition',p_payload->>'source_reference',p_request) x;
 WHEN 'asset_move' THEN
  SELECT jsonb_build_object('movement_id',x.movement_id,'revision',x.revision) INTO v_result FROM business.move_asset((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,(p_payload->>'moved_on')::date,(p_payload->>'establishment_id')::uuid,p_payload->>'location',p_payload->>'responsible',p_payload->>'condition',p_payload->>'reason',p_request) x;
 WHEN 'asset_event' THEN
  SELECT jsonb_build_object('event_id',x.event_id,'revision',x.revision) INTO v_result FROM business.record_asset_event((p_payload->>'id')::uuid,(p_payload->>'revision')::integer,p_payload->>'kind',(p_payload->>'event_on')::date,p_payload->>'description',p_payload->>'provider',(p_payload->>'warranty_from')::date,(p_payload->>'warranty_until')::date,p_payload->>'reference',(p_payload->>'cost')::numeric,(p_payload->>'document_id')::uuid,p_request) x;
 END CASE;
 IF v_result IS NULL THEN RAISE EXCEPTION 'Comando recusado pelas regras de suprimentos' USING ERRCODE='P0872'; END IF;
 UPDATE business.supply_command_receipts r SET result=v_result WHERE r.tenant_id=v_tenant AND r.actor_id=v_actor AND r.request_id=p_request AND r.result IS NULL;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count<>1 THEN RAISE EXCEPTION 'Não foi possível confirmar o recibo' USING ERRCODE='40001'; END IF;
 RETURN QUERY SELECT v_result,false;
END $$;
REVOKE ALL ON FUNCTION business.run_supply_command(text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.run_supply_command(text,uuid,jsonb) TO anna_business_runtime;

-- Compra de produto indivisível deve ser compatível com estoque; serviços e medidas fracionárias preservados.
CREATE OR REPLACE FUNCTION business.create_purchase_request(p_company uuid,p_supplier uuid,p_title text,p_justification text,p_needed date,p_priority text,p_lines jsonb,p_operation uuid)
RETURNS TABLE(purchase_id uuid,purchase_code bigint) LANGUAGE sql SECURITY INVOKER AS $$
 WITH input AS MATERIALIZED (SELECT item_id,quantity,estimated_unit_price FROM jsonb_to_recordset(p_lines) AS x(item_id uuid,quantity numeric,estimated_unit_price numeric)),
 eligible AS MATERIALIZED (SELECT i.id,i.code,i.name,i.unit,x.quantity,x.estimated_unit_price FROM input x JOIN business.catalog_items i ON i.tenant_id=current_setting('anna.tenant_id',true)::uuid AND i.id=x.item_id AND i.status='active' WHERE x.quantity>0 AND x.quantity<=999999.999 AND x.quantity=round(x.quantity,3) AND (i.kind<>'product' OR i.unit NOT IN ('unit','kit') OR x.quantity=trunc(x.quantity)) AND x.estimated_unit_price BETWEEN 0 AND 999999999999.99 AND x.estimated_unit_price=round(x.estimated_unit_price,2)),
 header AS (
 INSERT INTO business.purchase_requests(tenant_id,company_id,supplier_id,company_name,supplier_name,title,justification,needed_on,priority,request_id,created_by)
 SELECT b.tenant_id,b.party_id,p_supplier,c.legal_name,s.legal_name,btrim(p_title),btrim(p_justification),p_needed,p_priority,p_operation,current_setting('anna.actor_id',true)::uuid
 FROM business.companies b JOIN core.parties c ON c.tenant_id=b.tenant_id AND c.id=b.party_id AND c.status='active'
 LEFT JOIN core.parties s ON s.tenant_id=b.tenant_id AND s.id=p_supplier AND s.status='active'
 WHERE b.tenant_id=current_setting('anna.tenant_id',true)::uuid AND b.party_id=p_company AND (p_supplier IS NULL OR (s.id IS NOT NULL AND s.id<>b.party_id AND EXISTS(SELECT 1 FROM business.party_roles r WHERE r.tenant_id=b.tenant_id AND r.party_id=s.id AND r.role='supplier' AND r.active)))
 AND (p_needed IS NULL OR p_needed>=(now() AT TIME ZONE 'America/Fortaleza')::date)
 AND (SELECT count(*) FROM input) BETWEEN 1 AND 20 AND (SELECT count(*) FROM eligible)=(SELECT count(*) FROM input) AND (SELECT count(DISTINCT id) FROM eligible)=(SELECT count(*) FROM input)
 ON CONFLICT DO NOTHING RETURNING id,tenant_id,code,created_by
 ), lines AS (
 INSERT INTO business.purchase_request_lines(tenant_id,request_id,item_id,item_code,item_name,unit,quantity,estimated_unit_price)
 SELECT h.tenant_id,h.id,e.id,e.code,e.name,e.unit,e.quantity,e.estimated_unit_price FROM header h CROSS JOIN eligible e RETURNING request_id,estimated_total
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT h.tenant_id,h.created_by,'purchase_request',h.id,'create',p_operation,jsonb_build_object('items',count(*),'estimate',sum(l.estimated_total)) FROM header h JOIN lines l ON l.request_id=h.id GROUP BY h.tenant_id,h.created_by,h.id
 ) SELECT id,code FROM header
$$;

-- Entrada física indivisível não pode ficar sem destino no estoque por quantidade fracionária.
CREATE OR REPLACE FUNCTION business.create_purchase_receipt(p_order uuid,p_ref text,p_date date,p_notes text,p_lines jsonb,p_document numeric,p_op uuid)
RETURNS TABLE(receipt_id uuid) LANGUAGE sql SECURITY INVOKER AS $$
 WITH ord AS MATERIALIZED (
 SELECT o.* FROM business.purchase_orders o WHERE o.tenant_id=current_setting('anna.tenant_id',true)::uuid AND o.id=p_order AND o.status='approved'
 ), input AS MATERIALIZED (SELECT line_id,quantity,document_quantity,document_unit_price FROM jsonb_to_recordset(p_lines) AS x(line_id uuid,quantity numeric,document_quantity numeric,document_unit_price numeric)),
 previous AS MATERIALIZED (
 SELECT (l->>'line_id')::uuid AS line_id,sum((l->>'quantity')::numeric) AS received
 FROM business.purchase_receipts r CROSS JOIN LATERAL jsonb_array_elements(r.lines) l WHERE r.tenant_id=current_setting('anna.tenant_id',true)::uuid AND r.order_id=p_order GROUP BY 1
 ), eligible AS MATERIALIZED (
 SELECT i.*,l->>'item_name' AS item_name,l->>'unit' AS unit,(l->>'unit_price')::numeric AS ordered_price,(l->>'quantity')::numeric AS ordered_quantity,
 round(i.quantity*(l->>'unit_price')::numeric,2) AS expected,
 round(i.document_quantity*i.document_unit_price,2) AS documented
 FROM ord o CROSS JOIN LATERAL jsonb_array_elements(o.lines) l JOIN input i ON i.line_id=(l->>'line_id')::uuid LEFT JOIN previous p ON p.line_id=i.line_id
 WHERE i.quantity>=0 AND i.quantity=round(i.quantity,3) AND i.quantity<=999999.999 AND i.quantity+COALESCE(p.received,0)<=(l->>'quantity')::numeric
 AND (i.quantity=trunc(i.quantity) OR NOT EXISTS(SELECT 1 FROM business.purchase_request_lines rl JOIN business.catalog_items ci ON ci.tenant_id=rl.tenant_id AND ci.id=rl.item_id WHERE rl.tenant_id=o.tenant_id AND rl.request_id=o.request_id AND rl.id=i.line_id AND ci.kind='product' AND rl.unit IN ('unit','kit')))
 AND i.document_quantity BETWEEN 0 AND 999999.999 AND i.document_quantity=round(i.document_quantity,3)
 AND (i.quantity>0 OR i.document_quantity>0) AND i.document_unit_price BETWEEN 0 AND 999999999999.99 AND i.document_unit_price=round(i.document_unit_price,2)
 ), inserted AS (
 INSERT INTO business.purchase_receipts(tenant_id,order_id,reference,received_on,notes,lines,document_total,expected_total,status,operation_id,created_by)
 SELECT o.tenant_id,o.id,btrim(p_ref),p_date,btrim(p_notes),
 (SELECT jsonb_agg(jsonb_build_object('line_id',e.line_id,'item_name',e.item_name,'unit',e.unit,'quantity',e.quantity::text,'document_quantity',e.document_quantity::text,'document_unit_price',e.document_unit_price::text,'ordered_price',e.ordered_price::text,'expected',e.expected::text,'documented',e.documented::text) ORDER BY e.line_id) FROM eligible e),
 p_document,(SELECT sum(expected) FROM eligible),
 CASE WHEN EXISTS(SELECT 1 FROM eligible WHERE quantity<>document_quantity OR ordered_price<>document_unit_price) OR p_document<>(SELECT sum(documented) FROM eligible) THEN 'divergent' ELSE 'matched' END,
 p_op,current_setting('anna.actor_id',true)::uuid
 FROM ord o WHERE p_date BETWEEN (o.decided_at AT TIME ZONE 'America/Fortaleza')::date AND (now() AT TIME ZONE 'America/Fortaleza')::date
 AND p_document BETWEEN 0 AND 9999999999999999999999.99 AND p_document=round(p_document,2)
 AND (SELECT count(*) FROM input) BETWEEN 1 AND 20 AND (SELECT count(*) FROM eligible)=(SELECT count(*) FROM input) AND (SELECT count(DISTINCT line_id) FROM eligible)=(SELECT count(*) FROM input)
 ON CONFLICT DO NOTHING RETURNING id,tenant_id,created_by,status
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT tenant_id,created_by,'purchase_receipt',id,'create',p_op,jsonb_build_object('order',p_order,'status',status) FROM inserted
 ) SELECT id FROM inserted
$$;

CREATE OR REPLACE FUNCTION business.create_purchase_payable(p_receipt uuid,p_due date,p_count integer,p_operation uuid)
RETURNS TABLE(obligation_id uuid,obligation_code bigint) LANGUAGE sql SECURITY INVOKER AS $$
 WITH header AS (
 INSERT INTO business.financial_obligations(tenant_id,direction,company_id,counterparty_id,company_name,counterparty_name,purchase_receipt_id,title,reference,amount,issued_on,first_due,installment_count,request_id,created_by)
 SELECT r.tenant_id,'payable',o.company_id,o.supplier_id,o.company_name,o.supplier_name,r.id,'Compra PC-'||o.code::text||' / REC-'||r.code::text,COALESCE(r.review_reference,r.reference),r.document_total,r.received_on,p_due,p_count,p_operation,current_setting('anna.actor_id',true)::uuid
 FROM business.purchase_receipts_effective r JOIN business.purchase_orders o ON o.tenant_id=r.tenant_id AND o.id=r.order_id
 JOIN business.tenant_memberships m ON m.tenant_id=r.tenant_id AND m.user_id::text=current_setting('anna.actor_id',true) AND m.active AND m.role='owner'
 WHERE r.tenant_id=current_setting('anna.tenant_id',true)::uuid AND r.id=p_receipt AND r.status='matched' AND o.status='approved'
 AND r.document_total=r.expected_total AND r.document_total BETWEEN 0.01 AND 9999999999999999.99 AND p_count BETWEEN 1 AND 24 AND r.document_total*100>=p_count AND p_due BETWEEN r.received_on AND '9997-12-31'::date
 ON CONFLICT DO NOTHING RETURNING id,tenant_id,code,amount,first_due,installment_count,created_by
 ), installments AS (
 INSERT INTO business.financial_installments(tenant_id,obligation_id,installment_no,due_on,amount,remaining)
 SELECT h.tenant_id,h.id,n,(h.first_due+make_interval(months=>n-1))::date,(floor(h.amount*100/h.installment_count)+CASE WHEN n=h.installment_count THEN mod(h.amount*100,h.installment_count) ELSE 0 END)/100,(floor(h.amount*100/h.installment_count)+CASE WHEN n=h.installment_count THEN mod(h.amount*100,h.installment_count) ELSE 0 END)/100 FROM header h CROSS JOIN LATERAL generate_series(1,h.installment_count) n RETURNING obligation_id,amount
 ), logged AS (
 INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT h.tenant_id,h.created_by,'financial_obligation',h.id,'create',p_operation,jsonb_build_object('direction','payable','purchase_receipt_id',p_receipt,'amount',sum(i.amount),'installments',count(*)) FROM header h JOIN installments i ON i.obligation_id=h.id GROUP BY h.id,h.tenant_id,h.created_by
 ) SELECT id,code FROM header
$$;

CREATE OR REPLACE FUNCTION business.record_stock_control(p_product uuid,p_revision integer,p_warehouse uuid,p_kind text,p_date date,p_trace text,p_quantity numeric,p_receipt uuid,p_line uuid,p_reason text,p_op uuid)
RETURNS TABLE(control_id uuid,movement_id uuid) LANGUAGE sql SECURITY INVOKER AS $$
 WITH target AS MATERIALIZED (
 SELECT p.*,btrim(COALESCE(p_trace,'')) AS trace,COALESCE((SELECT max(m.revision) FROM business.stock_movements m WHERE m.tenant_id=p.tenant_id AND m.product_id=p.id),0) AS rev,
 (SELECT max(m.moved_on) FROM business.stock_movements m WHERE m.tenant_id=p.tenant_id AND m.product_id=p.id) AS last_on,
 COALESCE((SELECT sum(CASE WHEN m.destination_warehouse_id=p_warehouse THEN m.quantity ELSE 0 END-CASE WHEN m.source_warehouse_id=p_warehouse THEN m.quantity ELSE 0 END) FROM business.stock_movements m WHERE m.tenant_id=p.tenant_id AND m.product_id=p.id AND m.trace_key=btrim(COALESCE(p_trace,''))),0) AS balance
 FROM business.stock_products p JOIN business.warehouses w ON w.tenant_id=p.tenant_id AND w.company_id=p.company_id AND w.id=p_warehouse
 WHERE p.tenant_id=current_setting('anna.tenant_id',true)::uuid AND p.id=p_product AND p_quantity BETWEEN 0 AND 999999999999999.999 AND p_quantity=round(p_quantity,3)
 AND (p.unit NOT IN ('unit','kit') OR p_quantity=trunc(p_quantity)) AND ((p.tracking='none' AND btrim(COALESCE(p_trace,''))='') OR (p.tracking IN ('lot','serial') AND length(btrim(COALESCE(p_trace,''))) BETWEEN 1 AND 100))
 AND (p.tracking<>'serial' OR p_quantity IN (0,1)) AND p_date<=(now() AT TIME ZONE 'America/Fortaleza')::date
 AND length(btrim(p_reason)) BETWEEN 1 AND 500 AND NOT EXISTS(SELECT 1 FROM business.stock_controls c WHERE c.tenant_id=p.tenant_id AND c.operation_id=p_op)
 ), eligible AS MATERIALIZED (
 SELECT t.*,CASE WHEN p_kind='inventory' THEN t.balance ELSE r.remaining END AS expected,
 CASE WHEN p_kind='inventory' THEN p_quantity-t.balance ELSE p_quantity END AS delta
 FROM target t LEFT JOIN LATERAL(
 SELECT (l->>'quantity')::numeric-COALESCE((SELECT sum(c.actual_quantity) FROM business.stock_controls c WHERE c.tenant_id=t.tenant_id AND c.receipt_id=pr.id AND c.receipt_line_id=p_line),0) AS remaining
 FROM business.purchase_receipts_effective pr JOIN business.purchase_orders o ON o.tenant_id=pr.tenant_id AND o.id=pr.order_id AND o.status='approved' AND o.company_id=t.company_id
 CROSS JOIN LATERAL jsonb_array_elements(pr.lines) l JOIN business.purchase_request_lines rl ON rl.tenant_id=o.tenant_id AND rl.request_id=o.request_id AND rl.id=(l->>'line_id')::uuid AND rl.item_id=t.catalog_item_id AND rl.unit=t.unit
 WHERE pr.tenant_id=t.tenant_id AND pr.id=p_receipt AND pr.status='matched' AND (l->>'line_id')::uuid=p_line AND p_date>=pr.received_on
 ) r ON p_kind='receipt'
 WHERE t.rev=p_revision AND (t.last_on IS NULL OR p_date>=t.last_on) AND ((p_kind='inventory' AND p_receipt IS NULL AND p_line IS NULL) OR (p_kind='receipt' AND p_quantity>0 AND p_quantity<=r.remaining))
 ), moved AS MATERIALIZED (
 SELECT e.*,m.movement_id FROM eligible e LEFT JOIN LATERAL business.create_stock_movement(e.id,p_revision,CASE WHEN e.delta<0 THEN 'exit' ELSE 'entry' END,p_date,CASE WHEN e.delta<0 THEN p_warehouse END,CASE WHEN e.delta>0 THEN p_warehouse END,e.trace,abs(e.delta),CASE WHEN p_kind='receipt' THEN 'Recebimento '||p_receipt::text||' / '||p_line::text ELSE 'Inventário '||p_op::text END,p_reason,NULL,gen_random_uuid()) m ON e.delta<>0
 ), inserted AS (
 INSERT INTO business.stock_controls(tenant_id,company_id,product_id,warehouse_id,kind,checked_on,trace_key,expected_quantity,actual_quantity,receipt_id,receipt_line_id,movement_id,product_revision,reason,operation_id,created_by)
 SELECT e.tenant_id,e.company_id,e.id,p_warehouse,p_kind,p_date,e.trace,e.expected,p_quantity,p_receipt,p_line,e.movement_id,p_revision,btrim(p_reason),p_op,current_setting('anna.actor_id',true)::uuid FROM moved e WHERE e.delta=0 OR e.movement_id IS NOT NULL
 RETURNING id,tenant_id,stock_controls.movement_id,created_by
 ), logged AS (INSERT INTO business.audit_events(tenant_id,actor_id,entity_type,entity_id,action,request_id,details)
 SELECT tenant_id,created_by,'stock_control',id,'create',p_op,jsonb_build_object('kind',p_kind,'product_id',p_product,'movement_id',inserted.movement_id) FROM inserted)
 SELECT id,inserted.movement_id FROM inserted
$$;
