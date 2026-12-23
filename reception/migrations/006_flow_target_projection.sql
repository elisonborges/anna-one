-- Run on Flow database only. No write or read of tickets; projection exact organizational link and enabled integration feature.
CREATE SCHEMA reception_projection;
REVOKE ALL ON SCHEMA reception_projection FROM PUBLIC;
CREATE FUNCTION reception_projection.targets(p_inst uuid,p_actor uuid DEFAULT NULL,p_master boolean DEFAULT false,p_receiver boolean DEFAULT false)
RETURNS TABLE(unit_id text,unit_name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT u.id::text,u.name FROM public.flow_portal_institution_links l JOIN public.flow_clients c ON c.id=l.client_id AND c.active
 JOIN public.flow_client_units u ON u.client_id=l.client_id AND u.active
 JOIN public.flow_feature_entitlements e ON e.client_id=u.client_id AND e.feature='integrations' AND e.allowed IS TRUE AND (e.unit_ids IS NULL OR u.id=ANY(e.unit_ids))
 WHERE l.portal_institution_id=p_inst
 AND (NOT p_receiver OR p_master OR EXISTS(SELECT 1 FROM public.flow_portal_admin_links a JOIN public.flow_users fu ON fu.id=a.flow_user_id AND fu.client_id=a.client_id AND fu.active AND fu.role='admin' JOIN public.flow_user_units x ON x.user_id=fu.id AND x.client_id=fu.client_id AND x.unit_id=u.id WHERE a.portal_user_id=p_actor AND a.client_id=l.client_id))
 ORDER BY u.name,u.id LIMIT 100
$$;
REVOKE ALL ON FUNCTION reception_projection.targets(uuid,uuid,boolean,boolean) FROM PUBLIC;
GRANT USAGE ON SCHEMA reception_projection TO anna_reception_flow_targets;
GRANT EXECUTE ON FUNCTION reception_projection.targets(uuid,uuid,boolean,boolean) TO anna_reception_flow_targets;
