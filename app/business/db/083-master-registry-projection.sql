-- 083: projeção cadastral mínima e bloqueio de novos vínculos inativos.
-- Sem copiar cadastro central, conceder acesso a tabelas public ou alterar registros.
CREATE FUNCTION business.master_registry_projection(p_scope uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_actor uuid:=NULLIF(current_setting('anna.actor_id',true),'')::uuid;
 v_tenant uuid:=NULLIF(current_setting('anna.tenant_id',true),'')::uuid;
 v_result jsonb;
BEGIN
 IF session_user<>'anna_business_runtime' OR v_actor IS NULL OR v_tenant IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=v_actor)
 OR NOT EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id
   WHERE m.tenant_id=v_tenant AND m.user_id=v_actor AND m.active AND t.kind='internal' AND t.status='active')
 THEN RAISE EXCEPTION 'Projeção não autorizada' USING ERRCODE='42501'; END IF;
 IF p_scope IS NULL OR cardinality(p_scope)>1000 OR array_position(p_scope,NULL::uuid) IS NOT NULL
 OR cardinality(p_scope)<>(SELECT count(DISTINCT x) FROM unnest(p_scope) AS u(x))
 THEN RAISE EXCEPTION 'Escopo inválido' USING ERRCODE='22023'; END IF;
 WITH scoped AS (
  SELECT i.id,i.name,i.status,i.client_code,i.organization_kind,
    CASE WHEN i.parent_institution_id=ANY(p_scope) THEN i.parent_institution_id END AS parent_institution_id,
    i.group_id FROM public.institutions i WHERE i.id=ANY(p_scope)
 ), groups_scoped AS (
  SELECT g.id,g.name FROM public.institution_groups g WHERE EXISTS(SELECT 1 FROM scoped s WHERE s.group_id=g.id)
 )
 SELECT jsonb_build_object(
   'institutions',COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.name,s.id) FROM scoped s),'[]'::jsonb),
   'groups',COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.name,g.id) FROM groups_scoped g),'[]'::jsonb),
   'scope_complete',(SELECT count(*) FROM scoped)=cardinality(p_scope)
 ) INTO v_result;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION business.master_registry_projection(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.master_registry_projection(uuid[]) TO anna_business_runtime;

CREATE FUNCTION business.institution_link_allowed(p_institution uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT session_user='anna_business_runtime'
 AND EXISTS(SELECT 1 FROM public.platform_admins pa
 WHERE pa.user_id=NULLIF(current_setting('anna.actor_id',true),'')::uuid)
 AND EXISTS(SELECT 1 FROM business.tenant_memberships m JOIN business.tenants t ON t.id=m.tenant_id
 WHERE m.user_id=NULLIF(current_setting('anna.actor_id',true),'')::uuid
 AND m.tenant_id=NULLIF(current_setting('anna.tenant_id',true),'')::uuid AND m.active AND m.role='owner'
 AND t.kind='internal' AND t.status='active')
 AND EXISTS(SELECT 1 FROM public.institutions i WHERE i.id=p_institution AND i.status='active')
$$;
REVOKE ALL ON FUNCTION business.institution_link_allowed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION business.institution_link_allowed(uuid) TO anna_business_runtime;
CREATE POLICY institution_links_current_master_active_insert ON core.institution_links
 AS RESTRICTIVE FOR INSERT TO anna_business_runtime WITH CHECK (business.institution_link_allowed(institution_id));
