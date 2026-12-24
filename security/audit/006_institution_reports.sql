-- AnnA Auditoria v1.6. Default deny. No institutional release is created by migration.
CREATE TABLE IF NOT EXISTS anna_audit.institution_report_policies (
 institution_id uuid PRIMARY KEY REFERENCES public.institutions(id) ON DELETE RESTRICT,
 enabled boolean NOT NULL,revision bigint NOT NULL CHECK(revision>=1),
 changed_by uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL CHECK(reason IN ('pilot_authorized','operational_release','operational_pause','security_review','pilot_closed','maintenance'))
);
ALTER TABLE anna_audit.institution_report_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE anna_audit.institution_report_policies FROM PUBLIC,anna_central_runtime;
CREATE UNIQUE INDEX IF NOT EXISTS audit_logs_institution_export_v1_unique ON anna_audit.audit_logs(request_id) WHERE request_id LIKE 'auditexport:v1:%';

CREATE OR REPLACE FUNCTION anna_audit.report_access_v1(p_actor uuid,p_institution uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog
AS $access$
 SELECT EXISTS(SELECT 1 FROM public.institutions i WHERE i.id=p_institution)
 AND (EXISTS(SELECT 1 FROM public.platform_admins a WHERE a.user_id=p_actor)
 OR EXISTS(
 SELECT 1 FROM public.memberships m JOIN public.institutions i ON i.id=m.institution_id AND i.status='active'
 JOIN anna_audit.institution_report_policies p ON p.institution_id=m.institution_id AND p.enabled
 JOIN business.master_effective_institution_modules x ON x.institution_id=m.institution_id AND x.enabled
 JOIN public.modules mod ON mod.id=x.module_id AND mod.code='logs-e-auditoria' AND mod.status='available'
 JOIN public.user_module_permissions u ON u.institution_id=m.institution_id AND u.user_id=m.user_id AND u.module_id=mod.id AND u.enabled
 LEFT JOIN public.organization_membership_lifecycle l ON l.institution_id=m.institution_id AND l.user_id=m.user_id
 WHERE m.institution_id=p_institution AND m.user_id=p_actor AND m.active AND m.role='institution_admin' AND coalesce(l.state,'active')='active'))
$access$;
REVOKE ALL ON FUNCTION anna_audit.report_access_v1(uuid,uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION anna_audit.report_institutions_v1(p_actor uuid)
RETURNS TABLE(id uuid,name text,master boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $inst$
 SELECT i.id,i.name,EXISTS(SELECT 1 FROM public.platform_admins a WHERE a.user_id=p_actor)
 FROM public.institutions i WHERE anna_audit.report_access_v1(p_actor,i.id) ORDER BY i.name LIMIT 200
$inst$;
REVOKE ALL ON FUNCTION anna_audit.report_institutions_v1(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.report_institutions_v1(uuid) TO anna_central_runtime;

CREATE OR REPLACE FUNCTION anna_audit.report_policy_status_v1(p_actor uuid,p_institution uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $status$
DECLARE active_grant boolean; active_count bigint; pol anna_audit.institution_report_policies%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.platform_admins a WHERE a.user_id=p_actor) THEN RAISE EXCEPTION 'Master authorization required' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.institutions i WHERE i.id=p_institution) THEN RAISE EXCEPTION 'Institution not found' USING ERRCODE='22023';END IF;
 SELECT EXISTS(SELECT 1 FROM business.master_effective_institution_modules x JOIN public.modules m ON m.id=x.module_id JOIN public.institutions i ON i.id=x.institution_id WHERE x.institution_id=p_institution AND x.enabled AND m.code='logs-e-auditoria' AND m.status='available' AND i.status='active') INTO active_grant;
 SELECT count(*) INTO active_count FROM public.memberships m JOIN public.user_module_permissions u ON u.institution_id=m.institution_id AND u.user_id=m.user_id AND u.enabled JOIN public.modules mod ON mod.id=u.module_id AND mod.code='logs-e-auditoria' AND mod.status='available' LEFT JOIN public.organization_membership_lifecycle l ON l.institution_id=m.institution_id AND l.user_id=m.user_id
 WHERE m.institution_id=p_institution AND m.active AND m.role='institution_admin' AND coalesce(l.state,'active')='active';
 SELECT * INTO pol FROM anna_audit.institution_report_policies p WHERE p.institution_id=p_institution;
 RETURN jsonb_build_object('module_released',active_grant,'requested',coalesce(pol.enabled,false),'effective',active_grant AND coalesce(pol.enabled,false),'eligible_admins',active_count,'revision',coalesce(pol.revision,0),'changed_at',pol.changed_at,'reason',pol.reason);
END;
$status$;
REVOKE ALL ON FUNCTION anna_audit.report_policy_status_v1(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.report_policy_status_v1(uuid,uuid) TO anna_central_runtime;

CREATE OR REPLACE FUNCTION anna_audit.report_policy_set_v1(p_actor uuid,p_institution uuid,p_enabled boolean,p_expected bigint,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $set$
DECLARE existing anna_audit.institution_report_policies%ROWTYPE; newrev bigint; stat jsonb;
BEGIN
 stat:=anna_audit.report_policy_status_v1(p_actor,p_institution);
 IF p_enabled IS NULL OR p_expected IS NULL OR p_expected<0 OR p_reason IS NULL OR (p_enabled AND p_reason NOT IN ('pilot_authorized','operational_release')) OR (NOT p_enabled AND p_reason NOT IN ('operational_pause','security_review','pilot_closed','maintenance')) THEN RAISE EXCEPTION 'Invalid report policy' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_institution::text||':institution-report',0));
 stat:=anna_audit.report_policy_status_v1(p_actor,p_institution);
 SELECT * INTO existing FROM anna_audit.institution_report_policies p WHERE p.institution_id=p_institution;
 IF p_expected<>coalesce(existing.revision,0) THEN RAISE EXCEPTION 'Revision conflict' USING ERRCODE='40001';END IF;
 IF p_enabled AND (stat->>'module_released')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'Audit module not released' USING ERRCODE='42501';END IF;
 IF p_enabled=coalesce(existing.enabled,false) THEN RETURN stat;END IF;
 newrev:=coalesce(existing.revision,0)+1;
 INSERT INTO anna_audit.institution_report_policies(institution_id,enabled,revision,changed_by,reason) VALUES(p_institution,p_enabled,newrev,p_actor,p_reason)
 ON CONFLICT ON CONSTRAINT institution_report_policies_pkey DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision,changed_by=excluded.changed_by,changed_at=clock_timestamp(),reason=excluded.reason;
 INSERT INTO anna_audit.audit_logs(actor_user_id,institution_id,action,entity_type,entity_id,details)
 VALUES(p_actor,p_institution,CASE WHEN p_enabled THEN 'audit.report.access.granted' ELSE 'audit.report.access.revoked' END,'audit_report_policy','institution',jsonb_build_object('enabled',p_enabled,'revision',newrev,'reason',p_reason));
 RETURN anna_audit.report_policy_status_v1(p_actor,p_institution);
END;
$set$;
REVOKE ALL ON FUNCTION anna_audit.report_policy_set_v1(uuid,uuid,boolean,bigint,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.report_policy_set_v1(uuid,uuid,boolean,bigint,text) TO anna_central_runtime;

-- Projection only: strict categories, no arbitrary event details or entity identifiers.
CREATE OR REPLACE FUNCTION anna_audit.report_category_v1(p_action text,p_entity text)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog
AS $category$
 SELECT CASE
 WHEN p_entity='module_event_reference' AND p_action ~ '^module\.(flow|display|inventory|service-desk)\.[a-z_]+$' THEN 'modules'
 WHEN p_entity IN ('audit_source_policy','audit_report_policy','audit_report_export') AND p_action ~ '^audit\.(source\.(enabled|disabled)|report\.access\.(granted|revoked)|report\.export\.generated)$' THEN 'governance'
 WHEN p_entity IN ('audit_collection','audit_reconciliation') AND p_action ~ '^audit\.(collector\.(initialized|imported|recovered|failure\.[a-z_]+)|reconcile\.(completed|recovered|failure\.[a-z_]+))$' THEN 'collection'
 WHEN p_action IN ('institution.created','institution.updated','institution.profile.updated','institution.module.permission.updated','user.module.permission.updated','membership.admin.created','membership.created','institution.admin.invitation.pending','institution.admin.invitation.accepted','institution.admin.invitation.cancelled') THEN 'administration'
 ELSE NULL END
$category$;
REVOKE ALL ON FUNCTION anna_audit.report_category_v1(text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION anna_audit.report_query_v1(p_actor uuid,p_institution uuid,p_from date,p_to date,p_category text,p_before bigint,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog
AS $query$
DECLARE total bigint; result jsonb; org_name text; t_from timestamptz; t_to timestamptz;
BEGIN
 IF anna_audit.report_access_v1(p_actor,p_institution) IS NOT TRUE THEN RAISE EXCEPTION 'Report not authorized' USING ERRCODE='42501';END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>89 OR p_to>(statement_timestamp() AT TIME ZONE 'America/Fortaleza')::date OR p_category IS NULL OR p_category NOT IN ('all','administration','modules','governance','collection') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 OR (p_before IS NOT NULL AND p_before<=0)
 THEN RAISE EXCEPTION 'Invalid report filter' USING ERRCODE='22023';END IF;
 SELECT i.name INTO org_name FROM public.institutions i WHERE i.id=p_institution;
 t_from:=p_from::timestamp AT TIME ZONE 'America/Fortaleza';t_to:=(p_to+1)::timestamp AT TIME ZONE 'America/Fortaleza';
 SELECT count(*) INTO total FROM anna_audit.audit_logs a WHERE a.institution_id=p_institution AND a.occurred_at>=t_from AND a.occurred_at<t_to AND anna_audit.report_category_v1(a.action,a.entity_type) IS NOT NULL AND (p_category='all' OR anna_audit.report_category_v1(a.action,a.entity_type)=p_category);
 WITH visible AS (
 SELECT a.id,a.occurred_at,a.action,anna_audit.report_category_v1(a.action,a.entity_type) AS category,
 CASE WHEN a.actor_user_id IS NULL THEN CASE WHEN a.entity_type='module_event_reference' THEN 'Ator central não confirmado' ELSE 'Sistema' END
 WHEN EXISTS(SELECT 1 FROM public.platform_admins pm WHERE pm.user_id=a.actor_user_id) THEN 'Master da plataforma'
 WHEN EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=p_institution AND m.user_id=a.actor_user_id AND m.active AND NOT EXISTS(SELECT 1 FROM public.organization_membership_lifecycle l WHERE l.institution_id=m.institution_id AND l.user_id=m.user_id AND l.state<>'active')) THEN CASE WHEN u.display_name IS NULL OR btrim(u.display_name)='' OR u.display_name LIKE '%@%' THEN 'Usuário da instituição' ELSE left(btrim(u.display_name),120) END
 ELSE 'Ator fora do escopo' END AS actor_label,
 CASE WHEN a.entity_type='module_event_reference' THEN split_part(a.action,'.',2)
 WHEN a.entity_type IN ('audit_collection','audit_reconciliation','audit_source_policy') AND a.entity_id IN ('flow','display','inventory','service-desk','nexus','reception') THEN a.entity_id
 ELSE 'central' END AS source,
 CASE WHEN a.entity_type='module_event_reference' THEN 'Referência de origem' WHEN a.entity_type IN ('audit_collection','audit_reconciliation') THEN 'Operação automática' ELSE 'Evento administrativo' END AS event_kind
 FROM anna_audit.audit_logs a LEFT JOIN public.app_users u ON u.id=a.actor_user_id
 WHERE a.institution_id=p_institution AND a.occurred_at>=t_from AND a.occurred_at<t_to
 AND anna_audit.report_category_v1(a.action,a.entity_type) IS NOT NULL AND (p_category='all' OR anna_audit.report_category_v1(a.action,a.entity_type)=p_category)
 AND (p_before IS NULL OR a.id<p_before) ORDER BY a.id DESC LIMIT p_limit+1
 ), page AS (SELECT * FROM visible ORDER BY id DESC LIMIT p_limit)
 SELECT jsonb_build_object('institution_name',org_name,'from',p_from,'to',p_to,'category',p_category,'total',total,'generated_at',statement_timestamp(),
 'items',coalesce((SELECT jsonb_agg(jsonb_build_object('occurred_at',v.occurred_at,'action',v.action,'category',v.category,'actor_label',v.actor_label,'source',v.source,'event_kind',v.event_kind) ORDER BY v.id DESC) FROM page v),'[]'::jsonb),
 'next_cursor',CASE WHEN (SELECT count(*) FROM visible)>p_limit THEN (SELECT min(id)::text FROM page) ELSE NULL END) INTO result;
 RETURN result;
END;
$query$;
REVOKE ALL ON FUNCTION anna_audit.report_query_v1(uuid,uuid,date,date,text,bigint,integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION anna_audit.report_page_v1(p_actor uuid,p_institution uuid,p_from date,p_to date,p_category text,p_before bigint,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $page$
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid page size' USING ERRCODE='22023';END IF;
 RETURN anna_audit.report_query_v1(p_actor,p_institution,p_from,p_to,p_category,p_before,p_limit);
END;
$page$;
REVOKE ALL ON FUNCTION anna_audit.report_page_v1(uuid,uuid,date,date,text,bigint,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.report_page_v1(uuid,uuid,date,date,text,bigint,integer) TO anna_central_runtime;

CREATE OR REPLACE FUNCTION anna_audit.report_export_v1(p_actor uuid,p_institution uuid,p_from date,p_to date,p_category text,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $export$
DECLARE result jsonb; ref text; existing anna_audit.audit_logs%ROWTYPE; info jsonb; n integer;
BEGIN
 IF p_request IS NULL THEN RAISE EXCEPTION 'Missing export request ID' USING ERRCODE='22023';END IF;
 -- Recheck each invocation, including a retry. No stale data or export is available after revocation.
 IF anna_audit.report_access_v1(p_actor,p_institution) IS NOT TRUE THEN RAISE EXCEPTION 'Report not authorized' USING ERRCODE='42501';END IF;
 ref:='auditexport:v1:'||p_request::text;
 PERFORM pg_advisory_xact_lock(hashtextextended(ref,0));
 SELECT * INTO existing FROM anna_audit.audit_logs a WHERE a.request_id=ref;
 info:=jsonb_build_object('from',p_from,'to',p_to,'category',p_category,'format','csv');
 IF FOUND THEN
  IF existing.actor_user_id IS DISTINCT FROM p_actor OR existing.institution_id IS DISTINCT FROM p_institution OR existing.action<>'audit.report.export.generated' OR existing.details-'rows' IS DISTINCT FROM info
  THEN RAISE EXCEPTION 'Export request conflict' USING ERRCODE='23505';END IF;
  -- Don't regenerate a different export under the same ID. Caller may explicitly request a new export.
  RAISE EXCEPTION 'Export already generated' USING ERRCODE='40001';
 END IF;
 result:=anna_audit.report_query_v1(p_actor,p_institution,p_from,p_to,p_category,NULL,500);
 IF (result->>'total')::bigint>500 THEN RAISE EXCEPTION 'Export limit; reduce report period or category' USING ERRCODE='22023';END IF;
 n:=jsonb_array_length(result->'items');
 INSERT INTO anna_audit.audit_logs(actor_user_id,institution_id,action,entity_type,entity_id,details,request_id)
 VALUES(p_actor,p_institution,'audit.report.export.generated','audit_report_export','csv',info||jsonb_build_object('rows',n),ref);
 RETURN result;
END;
$export$;
REVOKE ALL ON FUNCTION anna_audit.report_export_v1(uuid,uuid,date,date,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_audit.report_export_v1(uuid,uuid,date,date,text,uuid) TO anna_central_runtime;
