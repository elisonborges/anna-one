-- AnnA Auditoria v1.5: bounded reconciliation, independently of the forward cursor.
CREATE TABLE IF NOT EXISTS anna_audit.collector_reconcile_state (
 institution_id uuid NOT NULL,
 source text NOT NULL,
 generation bigint NOT NULL DEFAULT 0,
 phase text NOT NULL DEFAULT 'idle' CHECK(phase IN ('idle','running','failed')),
 window_from timestamptz,
 window_to timestamptz,
 cursor_id bigint NOT NULL DEFAULT 0 CHECK(cursor_id>=0),
 checked_count integer NOT NULL DEFAULT 0,
 registered_count integer NOT NULL DEFAULT 0,
 last_checked_at timestamptz,
 last_completed_at timestamptz,
 last_error text,
 FOREIGN KEY(institution_id,source) REFERENCES anna_audit.collector_scopes(institution_id,source) ON DELETE RESTRICT,
 PRIMARY KEY(institution_id,source)
);
CREATE TABLE IF NOT EXISTS anna_audit.collector_reconcile_batches (
 institution_id uuid NOT NULL,
 source text NOT NULL,
 generation bigint NOT NULL,
 cursor_before bigint NOT NULL,
 cursor_after bigint NOT NULL,
 inspected integer NOT NULL,
 registered integer NOT NULL,
 already_registered integer NOT NULL,
 completed boolean NOT NULL,
 batch_digest text NOT NULL,
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(institution_id,source) REFERENCES anna_audit.collector_reconcile_state(institution_id,source) ON DELETE RESTRICT,
 PRIMARY KEY(institution_id,source,generation,cursor_before)
);
ALTER TABLE anna_audit.collector_reconcile_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_audit.collector_reconcile_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE anna_audit.collector_reconcile_state,anna_audit.collector_reconcile_batches FROM PUBLIC,anna_audit_collection_runner,anna_central_runtime;

CREATE OR REPLACE FUNCTION anna_audit.collector_reconcile_plan_v1()
RETURNS TABLE(institution_id uuid,source text,generation bigint,window_from timestamptz,window_to timestamptz,cursor_id bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $plan$
DECLARE s record; state anna_audit.collector_reconcile_state%ROWTYPE; bound timestamptz;
BEGIN
 FOR s IN SELECT c.institution_id,c.source FROM anna_audit.collector_scopes c WHERE c.enabled AND anna_audit.collector_effective_v1(c.institution_id,c.source) ORDER BY c.institution_id,c.source LIMIT 20 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(s.institution_id::text||':'||s.source,0));
  IF anna_audit.collector_effective_v1(s.institution_id,s.source) IS NOT TRUE THEN CONTINUE;END IF;
  INSERT INTO anna_audit.collector_reconcile_state(institution_id,source) VALUES(s.institution_id,s.source) ON CONFLICT ON CONSTRAINT collector_reconcile_state_pkey DO NOTHING;
  SELECT * INTO state FROM anna_audit.collector_reconcile_state r WHERE r.institution_id=s.institution_id AND r.source=s.source FOR UPDATE;
  IF state.phase='idle' THEN
   IF state.last_completed_at IS NOT NULL AND state.last_completed_at>clock_timestamp()-interval '24 hours' THEN CONTINUE;END IF;
   bound:=date_trunc('milliseconds',clock_timestamp()-interval '60 seconds');
   UPDATE anna_audit.collector_reconcile_state r SET generation=r.generation+1,phase='running',window_from=bound-interval '48 hours',window_to=bound,cursor_id=0,checked_count=0,registered_count=0,last_error=NULL
   WHERE r.institution_id=s.institution_id AND r.source=s.source RETURNING * INTO state;
  END IF;
  RETURN QUERY SELECT state.institution_id,state.source,state.generation,state.window_from,state.window_to,state.cursor_id;
 END LOOP;
END;
$plan$;
REVOKE ALL ON FUNCTION anna_audit.collector_reconcile_plan_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.collector_reconcile_plan_v1() TO anna_audit_collection_runner;

CREATE OR REPLACE FUNCTION anna_audit.collector_reconcile_commit_v1(p_institution uuid,p_source text,p_generation bigint,p_cursor bigint,p_batch jsonb)
RETURNS TABLE(cursor_after bigint,registered integer,already_registered integer,inspected integer,completed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $commit$
DECLARE state anna_audit.collector_reconcile_state%ROWTYPE; prior anna_audit.collector_reconcile_batches%ROWTYPE; e jsonb; eid bigint; seq bigint; n integer; added integer:=0; existing_count integer:=0; done boolean; h text; result record; event_at timestamptz;
BEGIN
 IF p_generation IS NULL OR p_generation<=0 OR p_cursor IS NULL OR p_cursor<0 OR jsonb_typeof(p_batch) IS DISTINCT FROM 'array' OR p_source NOT IN ('flow','display') THEN RAISE EXCEPTION 'Invalid reconciliation batch' USING ERRCODE='22023';END IF;
 n:=jsonb_array_length(p_batch);IF n>100 THEN RAISE EXCEPTION 'Reconciliation limit' USING ERRCODE='22023';END IF;
 h:=md5(p_batch::text);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_institution::text||':'||p_source,0));
 SELECT * INTO state FROM anna_audit.collector_reconcile_state s WHERE s.institution_id=p_institution AND s.source=p_source FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'No reconciliation scope' USING ERRCODE='42501';END IF;
 SELECT * INTO prior FROM anna_audit.collector_reconcile_batches b WHERE b.institution_id=p_institution AND b.source=p_source AND b.generation=p_generation AND b.cursor_before=p_cursor;
 IF FOUND THEN
   IF prior.batch_digest<>h THEN RAISE EXCEPTION 'Reconciliation batch conflict' USING ERRCODE='23505';END IF;
   RETURN QUERY SELECT prior.cursor_after,prior.registered,prior.already_registered,prior.inspected,prior.completed;RETURN;
 END IF;
 IF anna_audit.collector_effective_v1(p_institution,p_source) IS NOT TRUE THEN RAISE EXCEPTION 'Source no longer authorized' USING ERRCODE='42501';END IF;
 IF state.generation<>p_generation OR state.cursor_id<>p_cursor OR state.phase NOT IN ('running','failed') THEN RAISE EXCEPTION 'Reconciliation cursor changed' USING ERRCODE='40001';END IF;
 seq:=p_cursor;
 FOR e IN SELECT value FROM jsonb_array_elements(p_batch) LOOP
  IF e->>'source' IS DISTINCT FROM p_source OR e->>'institution_id' IS DISTINCT FROM p_institution::text OR e->>'source_id' IS NULL OR (e->>'source_id') !~ '^[1-9][0-9]{0,17}$' THEN RAISE EXCEPTION 'Invalid reference scope' USING ERRCODE='22023';END IF;
  eid:=(e->>'source_id')::bigint;IF eid<=seq THEN RAISE EXCEPTION 'Invalid reference order' USING ERRCODE='22023';END IF;seq:=eid;
  IF jsonb_typeof(e->'occurred_at') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid event time' USING ERRCODE='22023';END IF;
  event_at:=(e->>'occurred_at')::timestamptz;
  IF event_at<state.window_from OR event_at>=state.window_to THEN RAISE EXCEPTION 'Reference outside reconciliation window' USING ERRCODE='22023';END IF;
 END LOOP;
 IF n>0 THEN SELECT * INTO result FROM anna_audit.register_module_references_v1(p_institution,p_batch);added:=result.registered;existing_count:=result.already_registered;IF added+existing_count<>n THEN RAISE EXCEPTION 'Incomplete reconciliation' USING ERRCODE='22023';END IF;END IF;
 done:=n<100;
 INSERT INTO anna_audit.collector_reconcile_batches(institution_id,source,generation,cursor_before,cursor_after,inspected,registered,already_registered,completed,batch_digest) VALUES(p_institution,p_source,p_generation,p_cursor,seq,n,added,existing_count,done,h);
 UPDATE anna_audit.collector_reconcile_state s SET phase=CASE WHEN done THEN 'idle' ELSE 'running' END,cursor_id=seq,checked_count=s.checked_count+n,registered_count=s.registered_count+added,last_checked_at=clock_timestamp(),last_completed_at=CASE WHEN done THEN clock_timestamp() ELSE s.last_completed_at END,last_error=NULL
 WHERE s.institution_id=p_institution AND s.source=p_source;
 IF done THEN
  INSERT INTO anna_audit.audit_logs(institution_id,action,entity_type,entity_id,details)
  VALUES(p_institution,'audit.reconcile.completed','audit_reconciliation',p_source,jsonb_build_object('source',p_source,'generation',p_generation,'inspected',state.checked_count+n,'registered',state.registered_count+added,'window_hours',48));
 ELSIF state.phase='failed' THEN
  INSERT INTO anna_audit.audit_logs(institution_id,action,entity_type,entity_id,details)
  VALUES(p_institution,'audit.reconcile.recovered','audit_reconciliation',p_source,jsonb_build_object('source',p_source,'generation',p_generation));
 END IF;
 RETURN QUERY SELECT seq,added,existing_count,n,done;
END;
$commit$;
REVOKE ALL ON FUNCTION anna_audit.collector_reconcile_commit_v1(uuid,text,bigint,bigint,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.collector_reconcile_commit_v1(uuid,text,bigint,bigint,jsonb) TO anna_audit_collection_runner;

CREATE OR REPLACE FUNCTION anna_audit.collector_reconcile_failure_v1(p_institution uuid,p_source text,p_generation bigint,p_cursor bigint,p_code text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $failure$
DECLARE state anna_audit.collector_reconcile_state%ROWTYPE; old_batch anna_audit.collector_reconcile_batches%ROWTYPE;
BEGIN
 IF p_generation IS NULL OR p_generation<=0 OR p_cursor IS NULL OR p_cursor<0 OR p_code IS NULL OR p_code NOT IN ('source_unavailable','source_invalid','central_commit_failed','authorization_changed','timeout','config_missing') THEN RAISE EXCEPTION 'Invalid reconciliation failure' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_institution::text||':'||p_source,0));
 SELECT * INTO state FROM anna_audit.collector_reconcile_state s WHERE s.institution_id=p_institution AND s.source=p_source FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Scope denied' USING ERRCODE='42501';END IF;
 SELECT * INTO old_batch FROM anna_audit.collector_reconcile_batches b WHERE b.institution_id=p_institution AND b.source=p_source AND b.generation=p_generation AND b.cursor_before=p_cursor;
 IF FOUND THEN RETURN 'ok';END IF;
 IF state.generation<>p_generation OR state.cursor_id<>p_cursor OR state.phase NOT IN ('running','failed') THEN RETURN 'stale';END IF;
 UPDATE anna_audit.collector_reconcile_state s SET phase='failed',last_checked_at=clock_timestamp(),last_error=p_code WHERE s.institution_id=p_institution AND s.source=p_source;
 IF state.phase<>'failed' OR state.last_error IS DISTINCT FROM p_code THEN
  INSERT INTO anna_audit.audit_logs(institution_id,action,entity_type,entity_id,details)
  VALUES(p_institution,'audit.reconcile.failure.'||p_code,'audit_reconciliation',p_source,jsonb_build_object('source',p_source,'generation',p_generation,'failure_code',p_code));
 END IF;
 RETURN 'failed';
END;
$failure$;
REVOKE ALL ON FUNCTION anna_audit.collector_reconcile_failure_v1(uuid,text,bigint,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.collector_reconcile_failure_v1(uuid,text,bigint,bigint,text) TO anna_audit_collection_runner;

CREATE OR REPLACE FUNCTION anna_audit.audit_collection_monitor_v1(p_actor uuid,p_institution uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $monitor$
DECLARE result jsonb;
BEGIN
 IF p_actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.platform_admins a WHERE a.user_id=p_actor) THEN RAISE EXCEPTION 'Master authorization required' USING ERRCODE='42501';END IF;
 IF p_institution IS NULL OR NOT EXISTS(SELECT 1 FROM public.institutions i WHERE i.id=p_institution) THEN RAISE EXCEPTION 'Institution not found' USING ERRCODE='22023';END IF;
 SELECT jsonb_build_object('checked_at',statement_timestamp(),'interval_hours',4,
 'sources',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.source) FROM (
  SELECT s.source,s.enabled AS configured,anna_audit.collector_effective_v1(s.institution_id,s.source) AS effective,s.cursor_id,s.last_status,s.last_error,s.last_checked_at,s.last_success_at,
    CASE WHEN NOT anna_audit.collector_effective_v1(s.institution_id,s.source) THEN 'blocked'
      WHEN s.last_status='failed' THEN 'failed'
      WHEN s.last_checked_at IS NULL THEN 'never'
      WHEN s.last_checked_at<statement_timestamp()-interval '5 hours' THEN 'late' ELSE 'ok' END AS health,
    coalesce(r.phase,'never') AS reconciliation,r.window_from,r.window_to,r.cursor_id AS reconciliation_cursor,r.checked_count,r.registered_count,r.last_completed_at,r.last_error AS reconciliation_error
  FROM anna_audit.collector_scopes s LEFT JOIN anna_audit.collector_reconcile_state r ON r.institution_id=s.institution_id AND r.source=s.source WHERE s.institution_id=p_institution
 ) q),'[]'::jsonb),
 'runs',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.checked_at DESC,q.id DESC) FROM (
  SELECT r.id,r.source,r.status,r.checked_at,r.cursor_before,r.cursor_after,r.inspected,r.registered,r.already_registered,r.bounded,r.failure_code
  FROM anna_audit.collector_runs r WHERE r.institution_id=p_institution ORDER BY r.checked_at DESC,r.id DESC LIMIT 10
 ) q),'[]'::jsonb),
 'reconciliation_batches',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.checked_at DESC,q.generation DESC) FROM (
  SELECT b.source,b.generation,b.checked_at,b.inspected,b.registered,b.already_registered,b.completed
  FROM anna_audit.collector_reconcile_batches b WHERE b.institution_id=p_institution ORDER BY b.checked_at DESC,b.generation DESC LIMIT 10
 ) q),'[]'::jsonb)) INTO result;
 RETURN result;
END;
$monitor$;
REVOKE ALL ON FUNCTION anna_audit.audit_collection_monitor_v1(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.audit_collection_monitor_v1(uuid,uuid) TO anna_central_runtime;
