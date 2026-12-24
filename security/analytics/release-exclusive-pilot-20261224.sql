-- AnnA Analytics pilot release, 24/12/2026.
-- Authorized explicitly for AnnA One. No individual grants, collection approval or property changes.
-- Single atomic statement. Unexpected existing state aborts completely; do not rerun after success.
DO $release$
DECLARE
  target_module CONSTANT uuid := '3231bf59-5048-4854-8852-c7b325d69f1d';
  target_org CONSTANT uuid := '2a17b944-5d32-426a-b73d-8ae2a870db86';
  current_status text;
  n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(20261224, 822);
  SELECT status INTO current_status FROM public.modules
   WHERE id=target_module AND code='anna-analytics' FOR UPDATE;
  IF NOT FOUND OR current_status IS DISTINCT FROM 'planned' THEN
    RAISE EXCEPTION 'analytics release: expected planned catalog entry';
  END IF;
  PERFORM id FROM public.institutions WHERE id=target_org AND slug='anna-one'
    AND status='active' AND parent_institution_id IS NULL AND organization_kind='independent' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'analytics release: expected active independent AnnA One'; END IF;
  IF EXISTS(SELECT 1 FROM public.institution_modules WHERE module_id=target_module)
    OR EXISTS(SELECT 1 FROM public.user_module_permissions WHERE module_id=target_module)
    OR EXISTS(SELECT 1 FROM business.master_effective_institution_modules WHERE module_id=target_module)
    OR EXISTS(SELECT 1 FROM anna_audit.audit_logs WHERE request_id IN
      ('analytics-pilot-20261224-catalog','analytics-pilot-20261224-institution')) THEN
    RAISE EXCEPTION 'analytics release: unexpected existing grants or audit reference; stop';
  END IF;

  UPDATE public.modules SET status='available'
    WHERE id=target_module AND code='anna-analytics' AND status='planned';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'analytics release: catalog row changed'; END IF;
  INSERT INTO public.institution_modules(institution_id,module_id,enabled)
    VALUES(target_org,target_module,true);
  -- Maintenance executed through bounded database tooling; do not impersonate an authenticated Portal actor.
  INSERT INTO anna_audit.audit_logs(actor_user_id,institution_id,action,entity_type,entity_id,details,request_id)
  VALUES
    (NULL,NULL,'module.status.updated','module',target_module::text,
      jsonb_build_object('source','authorized_maintenance','previous_status','planned','status','available',
        'authorization','Pilot exclusive AnnA One approved 24/12/2026 09:22 BRT','scope','AnnA One only; no collection approval'),
      'analytics-pilot-20261224-catalog'),
    (NULL,target_org,'institution.module.permission.updated','module',target_module::text,
      jsonb_build_object('source','authorized_maintenance','enabled',true,'scope','AnnA One only; no individual permissions or collection approval'),
      'analytics-pilot-20261224-institution');

  IF (SELECT count(*) FROM public.institution_modules WHERE module_id=target_module)<>1
    OR NOT EXISTS(SELECT 1 FROM public.institution_modules WHERE module_id=target_module AND institution_id=target_org AND enabled)
    OR (SELECT count(*) FROM business.master_effective_institution_modules WHERE module_id=target_module)<>1
    OR NOT EXISTS(SELECT 1 FROM business.master_effective_institution_modules WHERE module_id=target_module AND institution_id=target_org AND enabled)
    OR EXISTS(SELECT 1 FROM public.user_module_permissions WHERE module_id=target_module)
    OR NOT EXISTS(SELECT 1 FROM public.organization_permission_catalog(target_org) WHERE code='anna-analytics' AND can_grant)
    OR EXISTS(SELECT 1 FROM public.institutions i CROSS JOIN LATERAL public.organization_permission_catalog(i.id) c
      WHERE i.id<>target_org AND c.code='anna-analytics' AND c.can_grant) THEN
    RAISE EXCEPTION 'analytics release: invalid scope; rollback';
  END IF;
END $release$;
