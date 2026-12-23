CREATE OR REPLACE FUNCTION business.master_decide_commercial(p_actor uuid, p_allocation uuid, p_institution uuid, p_action text, p_reason text, p_operation uuid)
 RETURNS TABLE(decision_id uuid, reused boolean)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'business', 'public'
AS $function$
DECLARE old business.master_commercial_decisions%ROWTYPE; module uuid; result_id uuid; tenant uuid; review_id uuid; event_id uuid;
BEGIN
 IF p_actor IS NULL OR p_allocation IS NULL OR p_institution IS NULL OR p_operation IS NULL OR p_action IS NULL OR p_action NOT IN ('approve','revoke') OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 300 OR NOT EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=p_actor) THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_allocation::text,0));
 SELECT * INTO old FROM business.master_commercial_decisions d WHERE d.operation_id=p_operation;
 IF FOUND THEN
  IF old.actor_id=p_actor AND old.allocation_id=p_allocation AND old.institution_id=p_institution AND old.action=p_action AND old.reason=btrim(p_reason) THEN RETURN QUERY SELECT old.id,true; END IF;
  RETURN;
 END IF;
 IF p_action='approve' THEN
  SELECT c.module_id INTO module FROM business.master_commercial_candidates c WHERE c.allocation_id=p_allocation AND c.institution_id=p_institution;
 ELSE
  SELECT d.module_id INTO module FROM business.master_commercial_decisions d WHERE d.allocation_id=p_allocation AND d.institution_id=p_institution AND d.action='approve' ORDER BY d.created_at DESC,d.id DESC LIMIT 1;
 END IF;
 IF module IS NULL THEN RETURN; END IF;
 SELECT a.tenant_id INTO tenant FROM business.license_allocations a JOIN business.tenants t ON t.id=a.tenant_id AND t.kind='internal' WHERE a.id=p_allocation;
 IF tenant IS NULL THEN RETURN; END IF;
 INSERT INTO business.master_commercial_decisions(allocation_id,institution_id,module_id,operation_id,actor_id,action,reason) VALUES(p_allocation,p_institution,module,p_operation,p_actor,p_action,btrim(p_reason)) RETURNING id INTO result_id;
 PERFORM set_config('anna.tenant_id',tenant::text,true);
 PERFORM set_config('anna.actor_id',p_actor::text,true);
 SELECT e.event_id INTO event_id FROM business.enqueue_connect_event('master','commercial-entitlement.decision.v1','commercial-entitlement.decision.v1:'||result_id::text,p_allocation,p_action||':'||result_id::text,p_operation) e;
 IF event_id IS NULL THEN RAISE EXCEPTION 'decision outbox unavailable' USING ERRCODE='23514'; END IF;
 SELECT e.id INTO review_id FROM business.connect_events e WHERE e.tenant_id=tenant AND e.source='business' AND e.event_key='commercial-entitlement.review.v1:'||p_allocation::text AND e.status='queued';
 IF review_id IS NOT NULL THEN
  PERFORM * FROM business.transition_connect_event(review_id,'reconcile','Master decision '||result_id::text,gen_random_uuid());
 END IF;
 RETURN QUERY SELECT result_id,false;
END;
$function$
;
CREATE OR REPLACE FUNCTION business.enqueue_connect_event(p_source text, p_type text, p_key text, p_entity uuid, p_reference text, p_op uuid)
 RETURNS TABLE(event_id uuid)
 LANGUAGE sql
AS $function$
 WITH inserted AS (INSERT INTO business.connect_events(tenant_id,source,event_type,event_key,entity_id,reference,created_by)
 SELECT current_setting('anna.tenant_id',true)::uuid,p_source,p_type,btrim(p_key),p_entity,btrim(p_reference),current_setting('anna.actor_id',true)::uuid
 WHERE NOT EXISTS(SELECT 1 FROM business.connect_event_actions a WHERE a.tenant_id=current_setting('anna.tenant_id',true)::uuid AND a.operation_id=p_op)
 ON CONFLICT DO NOTHING RETURNING id,tenant_id,created_by),
 logged AS (INSERT INTO business.connect_event_actions(tenant_id,event_id,action,attempt,note,operation_id,actor_id) SELECT tenant_id,id,'enqueue',1,'Evento registrado; nenhuma transmissão automática',p_op,created_by FROM inserted)
 SELECT id FROM inserted
$function$
;
CREATE OR REPLACE FUNCTION business.transition_connect_event(p_id uuid, p_action text, p_note text, p_op uuid)
 RETURNS TABLE(event_id uuid)
 LANGUAGE sql
AS $function$
 WITH changed AS (UPDATE business.connect_events e SET status=CASE p_action WHEN 'fail' THEN 'failed' WHEN 'retry' THEN 'queued' WHEN 'reconcile' THEN 'reconciled' END,
 attempt=e.attempt+CASE WHEN p_action='retry' THEN 1 ELSE 0 END,updated_at=now(),result_reference=CASE WHEN p_action='retry' THEN NULL ELSE btrim(p_note) END
 WHERE e.tenant_id=current_setting('anna.tenant_id',true)::uuid AND e.id=p_id
 AND ((e.status='queued' AND p_action IN ('fail','reconcile')) OR (e.status='failed' AND p_action='retry' AND e.attempt<100))
 AND length(btrim(p_note)) BETWEEN 1 AND 300
 AND NOT EXISTS(SELECT 1 FROM business.connect_event_actions a WHERE a.tenant_id=e.tenant_id AND a.operation_id=p_op)
 RETURNING e.id,e.tenant_id,e.attempt),
 logged AS (INSERT INTO business.connect_event_actions(tenant_id,event_id,action,attempt,note,operation_id,actor_id) SELECT tenant_id,id,p_action,attempt,btrim(p_note),p_op,current_setting('anna.actor_id',true)::uuid FROM changed)
 SELECT id FROM changed
$function$
;

