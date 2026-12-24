-- AnnA Auditoria v1.3: governed, explicitly granted source scopes.
-- No grant is enabled by this migration. Historical references remain intact.
CREATE TABLE IF NOT EXISTS anna_audit.reference_source_policies (
 institution_id uuid NOT NULL REFERENCES public.institutions(id) ON DELETE RESTRICT,
 source text NOT NULL CHECK(source IN ('flow','display','inventory','service-desk','reception','nexus')),
 enabled boolean NOT NULL,
 revision bigint NOT NULL CHECK(revision>=1),
 changed_by uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL CHECK(reason IN ('pilot_authorized','operational_release','operational_pause','security_review','pilot_closed','maintenance')),
 PRIMARY KEY(institution_id,source)
);
ALTER TABLE anna_audit.reference_source_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE anna_audit.reference_source_policies FROM PUBLIC,anna_central_runtime;
CREATE OR REPLACE FUNCTION anna_audit.reference_source_catalog_v1()
RETURNS TABLE(source text,label text,module_code text,ready boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO pg_catalog
AS $cat$
 VALUES
 ('flow'::text,'AnnA Flow'::text,'anna-flow'::text,true),
 ('display','AnnA Display','anna-display',true),
 ('inventory','AnnA Inventory','inventario',true),
 ('service-desk','AnnA Service Desk','service-desk',true),
 ('reception','AnnA Recepção','anna-recepcao',false),
 ('nexus','AnnA Nexus','nexus',false)
$cat$;
REVOKE ALL ON FUNCTION anna_audit.reference_source_catalog_v1() FROM PUBLIC;

CREATE OR REPLACE FUNCTION anna_audit.audit_source_status_v1(p_actor uuid,p_institution uuid)
RETURNS TABLE(source text,label text,module_released boolean,adapter_ready boolean,requested boolean,effective boolean,revision bigint,changed_at timestamptz,reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog
AS $status$
BEGIN
 IF p_actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.platform_admins a WHERE a.user_id=p_actor)
 THEN RAISE EXCEPTION 'Master authorization required' USING ERRCODE='42501'; END IF;
 IF p_institution IS NULL OR NOT EXISTS(SELECT 1 FROM public.institutions i WHERE i.id=p_institution)
 THEN RAISE EXCEPTION 'Institution not found' USING ERRCODE='22023'; END IF;
 RETURN QUERY
 SELECT c.source,c.label,coalesce(g.released,false),c.ready,coalesce(p.enabled,false),
   (c.ready AND coalesce(g.released,false) AND coalesce(p.enabled,false)),
   coalesce(p.revision,0),p.changed_at,p.reason
 FROM anna_audit.reference_source_catalog_v1() c
 LEFT JOIN anna_audit.reference_source_policies p ON p.institution_id=p_institution AND p.source=c.source
 LEFT JOIN LATERAL (
   SELECT EXISTS(SELECT 1 FROM business.master_effective_institution_modules x
    JOIN public.modules m ON m.id=x.module_id JOIN public.institutions i ON i.id=x.institution_id
    WHERE x.institution_id=p_institution AND x.enabled AND m.code=c.module_code AND m.status='available' AND i.status='active') AS released
 ) g ON true
 ORDER BY c.label;
END;
$status$;
REVOKE ALL ON FUNCTION anna_audit.audit_source_status_v1(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.audit_source_status_v1(uuid,uuid) TO anna_central_runtime;

CREATE OR REPLACE FUNCTION anna_audit.audit_source_set_v1(p_actor uuid,p_institution uuid,p_source text,p_enabled boolean,p_expected bigint,p_reason text)
RETURNS TABLE(source text,enabled boolean,revision bigint,changed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO pg_catalog
AS $set$
DECLARE
 current_policy anna_audit.reference_source_policies%ROWTYPE;
 can_enable boolean;
 next_revision bigint;
BEGIN
 IF p_actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.platform_admins a WHERE a.user_id=p_actor)
 THEN RAISE EXCEPTION 'Master authorization required' USING ERRCODE='42501'; END IF;
 IF p_institution IS NULL OR p_enabled IS NULL OR p_expected IS NULL OR p_expected<0
    OR NOT EXISTS(SELECT 1 FROM public.institutions i WHERE i.id=p_institution)
    OR NOT EXISTS(SELECT 1 FROM anna_audit.reference_source_catalog_v1() c WHERE c.source=p_source)
    OR p_reason IS NULL OR p_reason NOT IN ('pilot_authorized','operational_release','operational_pause','security_review','pilot_closed','maintenance')
 THEN RAISE EXCEPTION 'Invalid source policy' USING ERRCODE='22023'; END IF;
 IF p_enabled AND p_reason NOT IN ('pilot_authorized','operational_release') OR NOT p_enabled AND p_reason NOT IN ('operational_pause','security_review','pilot_closed','maintenance')
 THEN RAISE EXCEPTION 'Invalid reason for operation' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_institution::text||':'||p_source,0));
 SELECT * INTO current_policy FROM anna_audit.reference_source_policies p WHERE p.institution_id=p_institution AND p.source=p_source;
 IF coalesce(current_policy.revision,0)<>p_expected
 THEN RAISE EXCEPTION 'Policy revision conflict' USING ERRCODE='40001'; END IF;
 SELECT s.adapter_ready AND s.module_released INTO can_enable FROM anna_audit.audit_source_status_v1(p_actor,p_institution) s WHERE s.source=p_source;
 IF p_enabled AND can_enable IS NOT TRUE THEN RAISE EXCEPTION 'Source not available for institution' USING ERRCODE='42501'; END IF;
 IF coalesce(current_policy.enabled,false)=p_enabled THEN RETURN QUERY SELECT p_source,p_enabled,coalesce(current_policy.revision,0),false; RETURN; END IF;
 next_revision:=coalesce(current_policy.revision,0)+1;
 INSERT INTO anna_audit.reference_source_policies(institution_id,source,enabled,revision,changed_by,reason)
 VALUES(p_institution,p_source,p_enabled,next_revision,p_actor,p_reason)
 ON CONFLICT ON CONSTRAINT reference_source_policies_pkey DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision,changed_by=excluded.changed_by,changed_at=clock_timestamp(),reason=excluded.reason;
 INSERT INTO anna_audit.audit_logs(actor_user_id,institution_id,action,entity_type,entity_id,details)
 VALUES(p_actor,p_institution,CASE WHEN p_enabled THEN 'audit.source.enabled' ELSE 'audit.source.disabled' END,
 'audit_source_policy',p_source,jsonb_build_object('source',p_source,'enabled',p_enabled,'revision',next_revision,'reason',p_reason));
 RETURN QUERY SELECT p_source,p_enabled,next_revision,true;
END;
$set$;
REVOKE ALL ON FUNCTION anna_audit.audit_source_set_v1(uuid,uuid,text,boolean,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.audit_source_set_v1(uuid,uuid,text,boolean,bigint,text) TO anna_central_runtime;

-- Harden the existing owner-operated importer; all new source policies start disabled.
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
       OR native_id IS NULL OR (CASE WHEN src IN ('flow','display') THEN native_id ~ '^[1-9][0-9]{0,18}$' WHEN src IN ('inventory','service-desk') THEN native_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' ELSE false END) IS NOT TRUE
       OR (CASE src
         WHEN 'flow' THEN act IN ('portal_institution_projected','display_screen_link','display_screen_revoked','issue','call','finish')
         WHEN 'display' THEN act IN ('credential_created','paired','rebound','revoked')
         WHEN 'inventory' THEN act IN ('INSERT','UPDATE','DELETE')
         WHEN 'service-desk' THEN act IN ('created')
         ELSE false END) IS NOT TRUE THEN
       RAISE EXCEPTION 'Invalid source, action, reference or scope' USING ERRCODE='22023';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM business.master_effective_institution_modules x
      JOIN public.modules m ON m.id=x.module_id
      WHERE x.institution_id=p_institution AND x.enabled AND m.code=(SELECT c.module_code FROM anna_audit.reference_source_catalog_v1() c WHERE c.source=src AND c.ready) AND m.status='available'
    ) THEN RAISE EXCEPTION 'Module not released for institution' USING ERRCODE='42501'; END IF;
    -- Use the same lock as governance changes, so revocation and ingestion cannot overlap.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_institution::text||':'||src,0));
    IF NOT EXISTS(SELECT 1 FROM anna_audit.reference_source_policies p WHERE p.institution_id=p_institution AND p.source=src AND p.enabled) THEN
      RAISE EXCEPTION 'Audit source not explicitly granted' USING ERRCODE='42501'; END IF;
    act:=lower(act);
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
