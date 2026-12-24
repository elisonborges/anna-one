-- Central database. Provision NOINHERIT restricted login anna_audit_collection_runner separately.
CREATE TABLE IF NOT EXISTS anna_audit.collector_scopes (
 institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
 source text NOT NULL CHECK(source IN ('flow','display')),
 enabled boolean NOT NULL DEFAULT false,
 cursor_id bigint NOT NULL DEFAULT 0 CHECK(cursor_id>=0),
 last_status text NOT NULL DEFAULT 'never' CHECK(last_status IN ('never','ok','failed')),
 last_error text,
 last_checked_at timestamptz,
 last_success_at timestamptz,
 PRIMARY KEY(institution_id,source)
);
CREATE TABLE IF NOT EXISTS anna_audit.collector_runs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 institution_id uuid NOT NULL,
 source text NOT NULL,
 run_id uuid NOT NULL,
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL CHECK(status IN ('ok','failed')),
 cursor_before bigint NOT NULL,
 cursor_after bigint NOT NULL,
 registered integer NOT NULL DEFAULT 0,
 already_registered integer NOT NULL DEFAULT 0,
 inspected integer NOT NULL DEFAULT 0,
 bounded boolean NOT NULL DEFAULT false,
 failure_code text,
 batch_digest text,
 FOREIGN KEY(institution_id,source) REFERENCES anna_audit.collector_scopes(institution_id,source) ON DELETE RESTRICT,
 UNIQUE(institution_id,source,run_id)
);
ALTER TABLE anna_audit.collector_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_audit.collector_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE anna_audit.collector_scopes,anna_audit.collector_runs FROM PUBLIC,anna_audit_collection_runner,anna_central_runtime;
GRANT USAGE ON SCHEMA anna_audit TO anna_audit_collection_runner;

CREATE OR REPLACE FUNCTION anna_audit.collector_effective_v1(p_institution uuid,p_source text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
AS $effect$
 SELECT EXISTS(SELECT 1 FROM anna_audit.collector_scopes s
 JOIN anna_audit.reference_source_policies p ON p.institution_id=s.institution_id AND p.source=s.source
 JOIN public.institutions i ON i.id=s.institution_id
 JOIN business.master_effective_institution_modules x ON x.institution_id=s.institution_id
 JOIN public.modules m ON m.id=x.module_id
 WHERE s.institution_id=p_institution AND s.source=p_source AND s.enabled AND p.enabled
   AND i.status='active' AND x.enabled AND m.status='available' AND m.code=CASE s.source WHEN 'flow' THEN 'anna-flow' WHEN 'display' THEN 'anna-display' END)
$effect$;
REVOKE ALL ON FUNCTION anna_audit.collector_effective_v1(uuid,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION anna_audit.collector_plan_v1()
RETURNS TABLE(institution_id uuid,source text,cursor_id bigint,effective boolean,last_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $plan$
 SELECT s.institution_id,s.source,s.cursor_id,anna_audit.collector_effective_v1(s.institution_id,s.source),s.last_status
 FROM anna_audit.collector_scopes s WHERE s.enabled ORDER BY s.institution_id,s.source LIMIT 20
$plan$;
REVOKE ALL ON FUNCTION anna_audit.collector_plan_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.collector_plan_v1() TO anna_audit_collection_runner;

CREATE OR REPLACE FUNCTION anna_audit.collector_commit_v1(p_institution uuid,p_source text,p_run uuid,p_cursor bigint,p_batch jsonb)
RETURNS TABLE(status text,cursor_after bigint,registered integer,already_registered integer,inspected integer,bounded boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $commit$
DECLARE scope anna_audit.collector_scopes%ROWTYPE; old_run anna_audit.collector_runs%ROWTYPE;
 e jsonb; v_id bigint; prev_id bigint; next_id bigint; n integer; added integer:=0; existing_count integer:=0; batch_hash text; res record;
BEGIN
 IF p_run IS NULL OR p_cursor IS NULL OR p_cursor<0 OR p_source NOT IN ('flow','display') OR jsonb_typeof(p_batch) IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'Invalid collector batch' USING ERRCODE='22023'; END IF;
 n:=jsonb_array_length(p_batch);IF n>100 THEN RAISE EXCEPTION 'Collector batch exceeds 100' USING ERRCODE='22023';END IF;
 batch_hash:=md5(p_batch::text);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_institution::text||':'||p_source,0));
 SELECT * INTO scope FROM anna_audit.collector_scopes s WHERE s.institution_id=p_institution AND s.source=p_source FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Scope not provisioned' USING ERRCODE='42501';END IF;
 SELECT * INTO old_run FROM anna_audit.collector_runs r WHERE r.institution_id=p_institution AND r.source=p_source AND r.run_id=p_run;
 IF FOUND THEN
   IF old_run.status='ok' AND old_run.batch_digest=batch_hash AND old_run.cursor_before=p_cursor THEN
     RETURN QUERY SELECT old_run.status,old_run.cursor_after,old_run.registered,old_run.already_registered,old_run.inspected,old_run.bounded;RETURN;
   END IF;
   RAISE EXCEPTION 'Run ID conflict' USING ERRCODE='23505';
 END IF;
 IF anna_audit.collector_effective_v1(p_institution,p_source) IS NOT TRUE THEN RAISE EXCEPTION 'Source no longer authorized' USING ERRCODE='42501';END IF;
 IF scope.cursor_id<>p_cursor THEN RAISE EXCEPTION 'Cursor changed' USING ERRCODE='40001';END IF;
 prev_id:=greatest(0,p_cursor-50);next_id:=p_cursor;
 FOR e IN SELECT value FROM jsonb_array_elements(p_batch) LOOP
   IF e->>'source' IS DISTINCT FROM p_source OR e->>'institution_id' IS DISTINCT FROM p_institution::text
      OR (e->>'source_id') IS NULL OR (e->>'source_id') !~ '^[1-9][0-9]{0,17}$' THEN RAISE EXCEPTION 'Invalid batch scope or ID' USING ERRCODE='22023';END IF;
   v_id:=(e->>'source_id')::bigint;IF v_id<=prev_id THEN RAISE EXCEPTION 'Batch must be ordered and unique in rewind window' USING ERRCODE='22023';END IF;
   prev_id:=v_id; next_id:=greatest(next_id,v_id);
 END LOOP;
 IF n>0 THEN
   SELECT * INTO res FROM anna_audit.register_module_references_v1(p_institution,p_batch);
   added:=res.registered; existing_count:=res.already_registered;
   IF added+existing_count<>n THEN RAISE EXCEPTION 'Incomplete registration' USING ERRCODE='22023';END IF;
 END IF;
 INSERT INTO anna_audit.collector_runs(institution_id,source,run_id,status,cursor_before,cursor_after,registered,already_registered,inspected,bounded,batch_digest)
 VALUES(p_institution,p_source,p_run,'ok',p_cursor,next_id,added,existing_count,n,n=100,batch_hash);
 UPDATE anna_audit.collector_scopes s SET cursor_id=next_id,last_status='ok',last_error=NULL,last_checked_at=clock_timestamp(),last_success_at=clock_timestamp()
 WHERE s.institution_id=p_institution AND s.source=p_source;
 IF scope.last_status IN ('never','failed') OR added>0 THEN
   INSERT INTO anna_audit.audit_logs(institution_id,action,entity_type,entity_id,details)
   VALUES(p_institution,CASE WHEN scope.last_status='failed' THEN 'audit.collector.recovered' WHEN scope.last_status='never' THEN 'audit.collector.initialized' ELSE 'audit.collector.imported' END,'audit_collection',p_source,jsonb_build_object('source',p_source,'registered',added,'already_registered',existing_count,'inspected',n,'bounded',n=100));
 END IF;
 RETURN QUERY SELECT 'ok'::text,next_id,added,existing_count,n,n=100;
END;
$commit$;
REVOKE ALL ON FUNCTION anna_audit.collector_commit_v1(uuid,text,uuid,bigint,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.collector_commit_v1(uuid,text,uuid,bigint,jsonb) TO anna_audit_collection_runner;

CREATE OR REPLACE FUNCTION anna_audit.collector_failure_v1(p_institution uuid,p_source text,p_run uuid,p_cursor bigint,p_code text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $failure$
DECLARE scope anna_audit.collector_scopes%ROWTYPE; prior text;
BEGIN
 IF p_run IS NULL OR p_cursor IS NULL OR p_cursor<0 OR p_code IS NULL OR p_code NOT IN ('source_unavailable','source_invalid','central_commit_failed','authorization_changed','timeout','config_missing') THEN RAISE EXCEPTION 'Invalid failure code' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_institution::text||':'||p_source,0));
 SELECT * INTO scope FROM anna_audit.collector_scopes s WHERE s.institution_id=p_institution AND s.source=p_source AND s.enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Scope not provisioned' USING ERRCODE='42501';END IF;
 SELECT r.status INTO prior FROM anna_audit.collector_runs r WHERE r.institution_id=p_institution AND r.source=p_source AND r.run_id=p_run;
 IF FOUND THEN RETURN prior;END IF;
 IF scope.cursor_id<>p_cursor THEN RETURN 'stale';END IF;
 INSERT INTO anna_audit.collector_runs(institution_id,source,run_id,status,cursor_before,cursor_after,failure_code)
 VALUES(p_institution,p_source,p_run,'failed',p_cursor,p_cursor,p_code);
 UPDATE anna_audit.collector_scopes s SET last_status='failed',last_error=p_code,last_checked_at=clock_timestamp() WHERE s.institution_id=p_institution AND s.source=p_source;
 IF scope.last_status<>'failed' OR scope.last_error IS DISTINCT FROM p_code THEN
   INSERT INTO anna_audit.audit_logs(institution_id,action,entity_type,entity_id,details)
   VALUES(p_institution,'audit.collector.failure.'||p_code,'audit_collection',p_source,jsonb_build_object('source',p_source,'failure_code',p_code));
 END IF;
 RETURN 'failed';
END;
$failure$;
REVOKE ALL ON FUNCTION anna_audit.collector_failure_v1(uuid,text,uuid,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.collector_failure_v1(uuid,text,uuid,bigint,text) TO anna_audit_collection_runner;
