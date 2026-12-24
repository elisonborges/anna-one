-- AnnA Auditoria v1.2: minimal, idempotent references from genuine native events.
-- This is an owner-operated import, not an API or an automatic connector.
-- The source database remains authoritative. No historical rows are changed.
CREATE UNIQUE INDEX IF NOT EXISTS audit_logs_module_reference_v1_unique
ON anna_audit.audit_logs(request_id)
WHERE request_id LIKE 'auditref:v1:%';

CREATE OR REPLACE FUNCTION anna_audit.register_module_references_v1(p_institution uuid,p_batch jsonb)
RETURNS TABLE(registered integer,already_registered integer)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO pg_catalog
AS $body$
DECLARE
  e jsonb;
  src text;
  native_id text;
  act text;
  source_time timestamptz;
  actor_id uuid;
  actor_state text;
  ref text;
  affected integer;
  existing anna_audit.audit_logs%ROWTYPE;
BEGIN
  registered:=0;already_registered:=0;
  IF p_institution IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.institutions i WHERE i.id=p_institution AND i.status='active'
  ) THEN RAISE EXCEPTION 'Institution not active' USING ERRCODE='22023'; END IF;
  IF jsonb_typeof(p_batch) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid reference batch' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_batch) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid reference batch size' USING ERRCODE='22023';
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_batch) LOOP
    IF jsonb_typeof(e) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid reference' USING ERRCODE='22023'; END IF;
    IF EXISTS(SELECT 1 FROM jsonb_object_keys(e) AS k WHERE k NOT IN ('source','source_id','action','occurred_at','institution_id','actor_id')) THEN
      RAISE EXCEPTION 'Unexpected reference fields' USING ERRCODE='22023';
    END IF;
    src:=e->>'source'; native_id:=e->>'source_id'; act:=e->>'action';
    IF (e->>'institution_id') IS DISTINCT FROM p_institution::text
       OR native_id IS NULL OR native_id !~ '^[1-9][0-9]{0,18}$'
       OR (CASE src
         WHEN 'flow' THEN act IN ('portal_institution_projected','display_screen_link','display_screen_revoked','issue','call','finish')
         WHEN 'display' THEN act IN ('credential_created','paired','rebound','revoked')
         ELSE false END) IS NOT TRUE THEN
       RAISE EXCEPTION 'Invalid source, action, reference or scope' USING ERRCODE='22023';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM business.master_effective_institution_modules x
      JOIN public.modules m ON m.id=x.module_id
      WHERE x.institution_id=p_institution AND x.enabled AND m.code='anna-'||src AND m.status='available'
    ) THEN RAISE EXCEPTION 'Module not released for institution' USING ERRCODE='42501'; END IF;
    IF jsonb_typeof(e->'occurred_at') IS DISTINCT FROM 'string' OR (e->>'occurred_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
    THEN RAISE EXCEPTION 'Invalid event timestamp' USING ERRCODE='22023'; END IF;
    source_time:=(e->>'occurred_at')::timestamptz;
    IF source_time < '2020-01-01'::timestamptz OR source_time > clock_timestamp()+interval '5 minutes'
    THEN RAISE EXCEPTION 'Reference timestamp out of range' USING ERRCODE='22023'; END IF;
    actor_id:=NULL;
    actor_state:='source_actor_unavailable';
    IF e->>'actor_id' IS NOT NULL THEN
      IF (e->>'actor_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN RAISE EXCEPTION 'Invalid central actor reference' USING ERRCODE='22023'; END IF;
      SELECT u.id INTO actor_id FROM public.app_users u WHERE u.id=(e->>'actor_id')::uuid;
      actor_state:=CASE WHEN actor_id IS NULL THEN 'source_actor_unresolved' ELSE 'central_actor_matched' END;
    END IF;
    ref:='auditref:v1:'||src||':'||native_id;
    INSERT INTO anna_audit.audit_logs(occurred_at,actor_user_id,institution_id,action,entity_type,entity_id,details,request_id)
    VALUES(source_time,actor_id,p_institution,'module.'||src||'.'||act,'module_event_reference',src||':'||native_id,
      jsonb_build_object('reference_version',1,'source',src,'source_id',native_id,'actor_mapping',actor_state,'collection','manual_pilot_reference'),ref)
    ON CONFLICT (request_id) WHERE request_id LIKE 'auditref:v1:%' DO NOTHING;
    GET DIAGNOSTICS affected=ROW_COUNT;
    IF affected=1 THEN registered:=registered+1;
    ELSE
      SELECT * INTO STRICT existing FROM anna_audit.audit_logs WHERE request_id=ref;
      IF existing.institution_id IS DISTINCT FROM p_institution OR existing.occurred_at IS DISTINCT FROM source_time
         OR existing.action IS DISTINCT FROM 'module.'||src||'.'||act
         OR existing.entity_type IS DISTINCT FROM 'module_event_reference' OR existing.entity_id IS DISTINCT FROM src||':'||native_id
         OR existing.actor_user_id IS DISTINCT FROM actor_id OR existing.details->>'actor_mapping' IS DISTINCT FROM actor_state
      THEN RAISE EXCEPTION 'Reference conflict; existing evidence preserved' USING ERRCODE='23505'; END IF;
      already_registered:=already_registered+1;
    END IF;
  END LOOP;
  RETURN NEXT;
END;
$body$;
REVOKE ALL ON FUNCTION anna_audit.register_module_references_v1(uuid,jsonb) FROM PUBLIC;
