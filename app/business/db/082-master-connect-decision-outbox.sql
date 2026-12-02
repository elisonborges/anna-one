-- 082: append a versioned decision event in existing Connect queue; no external delivery assumed.
CREATE OR REPLACE FUNCTION business.master_decide_commercial(p_actor uuid,p_allocation uuid,p_institution uuid,p_action text,p_reason text,p_operation uuid)
RETURNS TABLE(decision_id uuid,reused boolean) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,business,public AS $$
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
$$;

REVOKE EXECUTE ON FUNCTION business.master_decide_commercial(uuid,uuid,uuid,text,text,uuid) FROM PUBLIC,anna_business_runtime,authenticated;
