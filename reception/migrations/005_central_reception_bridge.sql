-- CENTRAL Portal database. No connection to student/withdrawal tables and no automatic publication.
CREATE SCHEMA reception_bridge;
REVOKE ALL ON SCHEMA reception_bridge FROM PUBLIC;
CREATE TABLE reception_bridge.policies(
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 kind text NOT NULL CHECK(kind IN ('flow','display')),
 enabled boolean NOT NULL DEFAULT false,
 generation uuid NOT NULL DEFAULT gen_random_uuid(),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 changed_by uuid NOT NULL,changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(institution_id,kind)
);
CREATE TABLE reception_bridge.flow_events(
 id uuid PRIMARY KEY,institution_id uuid NOT NULL REFERENCES public.institutions(id),
 generation uuid NOT NULL,unit_id bigint NOT NULL CHECK(unit_id>0),
 category text NOT NULL CHECK(category IN ('orientacao_secretaria','atendimento_institucional','apoio_operacional')),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),expires_at timestamptz NOT NULL,
 received_by uuid,received_at timestamptz,completed_by uuid,completed_at timestamptz,cancelled_by uuid,cancelled_at timestamptz,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '30 minutes'),
 CHECK((received_by IS NULL)=(received_at IS NULL)), CHECK((completed_by IS NULL)=(completed_at IS NULL)), CHECK((cancelled_by IS NULL)=(cancelled_at IS NULL)),
 CHECK(completed_at IS NULL OR (received_at IS NOT NULL AND cancelled_at IS NULL))
);
CREATE INDEX reception_flow_inbox ON reception_bridge.flow_events(institution_id,unit_id,created_at DESC);
CREATE TABLE reception_bridge.display_notices(
 id uuid PRIMARY KEY,institution_id uuid NOT NULL REFERENCES public.institutions(id),generation uuid NOT NULL,
 channel_id uuid NOT NULL,screen_id uuid NOT NULL,
 template text NOT NULL CHECK(template IN ('recep_aguarde','recep_secretaria','recep_documentos','recep_orientacoes')),
 starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),revoked_by uuid,revoked_at timestamptz,
 CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '24 hours'),
 CHECK((revoked_by IS NULL)=(revoked_at IS NULL))
);
CREATE INDEX reception_screen_feed ON reception_bridge.display_notices(institution_id,channel_id,screen_id,starts_at,ends_at) WHERE revoked_at IS NULL;
CREATE TABLE reception_bridge.history(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,institution_id uuid NOT NULL REFERENCES public.institutions(id),
 kind text NOT NULL CHECK(kind IN ('flow','display')), entity_id uuid,actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('enabled','disabled','sent','received','completed','cancelled','published','revoked')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON ALL TABLES IN SCHEMA reception_bridge FROM PUBLIC;
CREATE FUNCTION reception_bridge.module_enabled(p_org uuid,p_code text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH RECURSIVE module AS(SELECT id FROM public.modules WHERE code=p_code AND status='available' AND code IN ('anna-recepcao','anna-flow','anna-display')),
 chain AS(SELECT i.id,i.parent_institution_id,i.status,ARRAY[i.id] visited,false cycle FROM public.institutions i WHERE i.id=p_org
 UNION ALL SELECT p.id,p.parent_institution_id,p.status,c.visited||p.id,p.id=ANY(c.visited) FROM chain c JOIN public.institutions p ON p.id=c.parent_institution_id WHERE NOT c.cycle AND cardinality(c.visited)<64)
 SELECT EXISTS(SELECT 1 FROM module) AND EXISTS(SELECT 1 FROM chain WHERE id=p_org) AND NOT EXISTS(
 SELECT 1 FROM chain c WHERE c.cycle OR c.status<>'active'
 OR NOT EXISTS(SELECT 1 FROM business.master_effective_institution_modules e JOIN module m ON m.id=e.module_id WHERE e.institution_id=c.id AND e.enabled)
 OR (c.parent_institution_id IS NOT NULL AND (cardinality(c.visited)>=64 OR NOT EXISTS(SELECT 1 FROM public.institutions p WHERE p.id=c.parent_institution_id))))
$$;
CREATE FUNCTION reception_bridge.actor_role(p_actor uuid,p_org uuid,p_code text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM public.platform_admins a WHERE a.user_id=u.id) THEN 'master'
 WHEN reception_bridge.module_enabled(p_org,p_code) THEN (SELECT mb.role FROM public.memberships mb JOIN public.modules m ON m.code=p_code AND m.status='available'
 JOIN public.user_module_permissions up ON up.user_id=mb.user_id AND up.institution_id=mb.institution_id AND up.module_id=m.id AND up.enabled
 WHERE mb.user_id=u.id AND mb.institution_id=p_org AND mb.active LIMIT 1) ELSE NULL END
 FROM neon_auth."user" u JOIN public.institutions i ON i.id=p_org AND i.status='active'
 WHERE u.id=p_actor AND u."emailVerified" IS TRUE AND COALESCE(u.banned,false)=false AND p_code IN ('anna-recepcao','anna-flow')
$$;
CREATE FUNCTION reception_bridge.policy_active(p_org uuid,p_kind text,p_generation uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM reception_bridge.policies p WHERE p.institution_id=p_org AND p.kind=p_kind AND p.enabled AND p.generation=p_generation)
 AND reception_bridge.module_enabled(p_org,'anna-recepcao')
 AND reception_bridge.module_enabled(p_org,CASE p_kind WHEN 'flow' THEN 'anna-flow' WHEN 'display' THEN 'anna-display' END)
$$;
CREATE FUNCTION reception_bridge.flow_context(p_actor uuid) RETURNS TABLE(organization_id uuid,organization_name text,role text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT i.id,i.name,r.role FROM public.institutions i CROSS JOIN LATERAL (SELECT reception_bridge.actor_role(p_actor,i.id,'anna-flow') role) r WHERE i.status='active' AND r.role IN('master','institution_admin') ORDER BY i.name LIMIT 100
$$;
CREATE FUNCTION reception_bridge.set_policy(p_actor uuid,p_org uuid,p_kind text,p_enabled boolean,p_revision bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prev reception_bridge.policies%ROWTYPE;
BEGIN
 IF reception_bridge.actor_role(p_actor,p_org,'anna-recepcao') IS DISTINCT FROM 'master' OR p_kind NOT IN ('flow','display') OR p_enabled IS NULL OR p_revision<0 OR (p_enabled AND (NOT reception_bridge.module_enabled(p_org,'anna-recepcao') OR NOT reception_bridge.module_enabled(p_org,CASE p_kind WHEN 'flow' THEN 'anna-flow' ELSE 'anna-display' END))) THEN RETURN false; END IF;
 PERFORM 1 FROM public.institutions WHERE id=p_org FOR UPDATE;
 SELECT * INTO prev FROM reception_bridge.policies WHERE institution_id=p_org AND kind=p_kind FOR UPDATE;
 IF COALESCE(prev.revision,0)<>p_revision THEN RETURN false; END IF;
 IF prev.enabled IS NOT DISTINCT FROM p_enabled THEN RETURN true;END IF;
 INSERT INTO reception_bridge.policies(institution_id,kind,enabled,changed_by) VALUES(p_org,p_kind,p_enabled,p_actor)
 ON CONFLICT(institution_id,kind) DO UPDATE SET enabled=excluded.enabled,generation=gen_random_uuid(),revision=reception_bridge.policies.revision+1,changed_by=p_actor,changed_at=clock_timestamp();
 INSERT INTO reception_bridge.history(institution_id,kind,actor_id,action) VALUES(p_org,p_kind,p_actor,CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END);
 RETURN true;
END $$;
CREATE FUNCTION reception_bridge.management(p_actor uuid,p_org uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE role text:=reception_bridge.actor_role(p_actor,p_org,'anna-recepcao');manager boolean;
BEGIN
 IF role IS NULL THEN RETURN NULL; END IF;
 manager:=role IN ('master','institution_admin');
 RETURN jsonb_build_object('master',role='master','manager',manager,
 'policies',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM(SELECT k.kind,COALESCE(p.enabled,false) enabled,COALESCE(p.revision,0) revision,COALESCE(reception_bridge.policy_active(p_org,k.kind,p.generation),false) available FROM(VALUES('flow'),('display')) k(kind) LEFT JOIN reception_bridge.policies p ON p.institution_id=p_org AND p.kind=k.kind) x),'[]'::jsonb),
 'flow',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM(SELECT e.id,e.unit_id::text,e.category,e.created_at,e.expires_at,e.created_by=p_actor AS mine,CASE WHEN e.cancelled_at IS NOT NULL THEN 'cancelled' WHEN e.completed_at IS NOT NULL THEN 'completed' WHEN NOT reception_bridge.policy_active(p_org,'flow',e.generation) THEN 'disabled' WHEN e.expires_at<=now() THEN 'expired' WHEN e.received_at IS NOT NULL THEN 'received' ELSE 'pending' END status FROM reception_bridge.flow_events e WHERE e.institution_id=p_org AND (manager OR e.created_by=p_actor) ORDER BY e.created_at DESC,e.id LIMIT 100) x),'[]'::jsonb),
 'display',CASE WHEN manager THEN COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM(SELECT n.id,n.channel_id,n.screen_id,n.template,n.starts_at,n.ends_at,CASE WHEN n.revoked_at IS NOT NULL THEN 'revoked' WHEN n.ends_at<=now() THEN 'expired' WHEN NOT reception_bridge.policy_active(p_org,'display',n.generation) OR NOT business.master_display_screen_allowed(p_org,n.channel_id,n.screen_id) THEN 'disabled' WHEN n.starts_at>now() THEN 'scheduled' ELSE 'active' END status FROM reception_bridge.display_notices n WHERE n.institution_id=p_org ORDER BY n.created_at DESC,n.id LIMIT 100) x),'[]'::jsonb) ELSE '[]'::jsonb END);
END $$;
CREATE FUNCTION reception_bridge.send_flow(p_actor uuid,p_org uuid,p_id uuid,p_unit bigint,p_category text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p reception_bridge.policies%ROWTYPE; r uuid;
BEGIN
 IF reception_bridge.actor_role(p_actor,p_org,'anna-recepcao') IS NULL OR p_id IS NULL OR p_unit IS NULL OR p_unit<=0 OR p_category NOT IN ('orientacao_secretaria','atendimento_institucional','apoio_operacional') THEN RETURN NULL;END IF;
 SELECT * INTO p FROM reception_bridge.policies WHERE institution_id=p_org AND kind='flow' FOR UPDATE;
 IF NOT FOUND OR NOT reception_bridge.policy_active(p_org,'flow',p.generation) THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM reception_bridge.flow_events e WHERE e.id=p_id) THEN SELECT e.id INTO r FROM reception_bridge.flow_events e WHERE e.id=p_id AND e.institution_id=p_org AND e.unit_id=p_unit AND e.category=p_category AND e.created_by=p_actor AND e.generation=p.generation;RETURN r;END IF;
 IF (SELECT count(*) FROM reception_bridge.flow_events e WHERE e.institution_id=p_org AND e.generation=p.generation AND e.expires_at>now() AND e.cancelled_at IS NULL AND e.completed_at IS NULL)>=30 THEN RETURN NULL;END IF;
 INSERT INTO reception_bridge.flow_events(id,institution_id,generation,unit_id,category,created_by,expires_at) VALUES(p_id,p_org,p.generation,p_unit,p_category,p_actor,clock_timestamp()+interval '30 minutes') ON CONFLICT(id) DO NOTHING RETURNING id INTO r;
 IF r IS NOT NULL THEN INSERT INTO reception_bridge.history(institution_id,kind,entity_id,actor_id,action) VALUES(p_org,'flow',r,p_actor,'sent');END IF;RETURN r;
END $$;
CREATE FUNCTION reception_bridge.flow_inbox(p_actor uuid,p_org uuid,p_unit bigint) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF COALESCE(reception_bridge.actor_role(p_actor,p_org,'anna-flow'),'') NOT IN('master','institution_admin') THEN RETURN NULL;END IF;
 RETURN COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM(SELECT e.id,e.unit_id::text,e.category,e.created_at,e.expires_at,CASE WHEN e.cancelled_at IS NOT NULL THEN 'cancelled' WHEN e.completed_at IS NOT NULL THEN 'completed' WHEN e.expires_at<=now() THEN 'expired' WHEN e.received_at IS NOT NULL THEN 'received' ELSE 'pending' END status FROM reception_bridge.flow_events e WHERE e.institution_id=p_org AND e.unit_id=p_unit AND reception_bridge.policy_active(p_org,'flow',e.generation) ORDER BY e.created_at DESC,e.id LIMIT 100) x),'[]'::jsonb);
END $$;
CREATE FUNCTION reception_bridge.flow_transition(p_actor uuid,p_org uuid,p_unit bigint,p_id uuid,p_action text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r uuid; role text;
BEGIN
 IF p_action='cancelled' THEN role:=reception_bridge.actor_role(p_actor,p_org,'anna-recepcao');IF role IS NULL THEN RETURN false;END IF;
 UPDATE reception_bridge.flow_events e SET cancelled_at=clock_timestamp(),cancelled_by=p_actor WHERE e.id=p_id AND e.institution_id=p_org AND e.cancelled_at IS NULL AND e.completed_at IS NULL AND (e.created_by=p_actor OR role IN ('master','institution_admin')) RETURNING id INTO r;
 ELSE
 role:=reception_bridge.actor_role(p_actor,p_org,'anna-flow');IF COALESCE(role,'') NOT IN ('master','institution_admin') OR p_unit IS NULL THEN RETURN false;END IF;
 -- Serialize against disabling the policy; no acknowledged event after that point.
 PERFORM 1 FROM reception_bridge.policies WHERE institution_id=p_org AND kind='flow' FOR UPDATE;
 IF p_action='received' THEN UPDATE reception_bridge.flow_events e SET received_at=clock_timestamp(),received_by=p_actor WHERE e.id=p_id AND e.institution_id=p_org AND e.unit_id=p_unit AND e.received_at IS NULL AND e.cancelled_at IS NULL AND e.completed_at IS NULL AND e.expires_at>clock_timestamp() AND reception_bridge.policy_active(p_org,'flow',e.generation) RETURNING id INTO r;
 ELSIF p_action='completed' THEN UPDATE reception_bridge.flow_events e SET completed_at=clock_timestamp(),completed_by=p_actor WHERE e.id=p_id AND e.institution_id=p_org AND e.unit_id=p_unit AND e.received_at IS NOT NULL AND e.cancelled_at IS NULL AND e.completed_at IS NULL AND e.expires_at>clock_timestamp() AND reception_bridge.policy_active(p_org,'flow',e.generation) RETURNING id INTO r;
 ELSE RETURN false;END IF;END IF;
 IF r IS NULL THEN RETURN false;END IF;INSERT INTO reception_bridge.history(institution_id,kind,entity_id,actor_id,action) VALUES(p_org,'flow',r,p_actor,p_action);RETURN true;
END $$;
CREATE FUNCTION reception_bridge.publish_display(p_actor uuid,p_org uuid,p_id uuid,p_channel uuid,p_screen uuid,p_template text,p_starts timestamptz,p_ends timestamptz) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p reception_bridge.policies%ROWTYPE;r uuid;
BEGIN
 IF COALESCE(reception_bridge.actor_role(p_actor,p_org,'anna-recepcao'),'') NOT IN ('master','institution_admin') OR p_id IS NULL OR p_channel IS NULL OR p_screen IS NULL OR p_template NOT IN ('recep_aguarde','recep_secretaria','recep_documentos','recep_orientacoes') OR p_starts IS NULL OR p_ends IS NULL OR p_ends<=clock_timestamp() OR p_ends<=p_starts OR p_ends>p_starts+interval '24 hours' OR p_starts>now()+interval '31 days' OR NOT business.master_display_screen_allowed(p_org,p_channel,p_screen) THEN RETURN NULL;END IF;
 SELECT * INTO p FROM reception_bridge.policies WHERE institution_id=p_org AND kind='display' FOR UPDATE;
 IF NOT FOUND OR NOT reception_bridge.policy_active(p_org,'display',p.generation) THEN RETURN NULL;END IF;
 IF EXISTS(SELECT 1 FROM reception_bridge.display_notices n WHERE n.id=p_id) THEN SELECT n.id INTO r FROM reception_bridge.display_notices n WHERE n.id=p_id AND n.institution_id=p_org AND n.channel_id=p_channel AND n.screen_id=p_screen AND n.template=p_template AND n.starts_at=p_starts AND n.ends_at=p_ends AND n.created_by=p_actor AND n.generation=p.generation;RETURN r;END IF;
 IF (SELECT count(*) FROM reception_bridge.display_notices n WHERE n.institution_id=p_org AND n.generation=p.generation AND n.revoked_at IS NULL AND n.ends_at>now())>=30 THEN RETURN NULL;END IF;
 INSERT INTO reception_bridge.display_notices(id,institution_id,generation,channel_id,screen_id,template,starts_at,ends_at,created_by) VALUES(p_id,p_org,p.generation,p_channel,p_screen,p_template,p_starts,p_ends,p_actor) ON CONFLICT(id) DO NOTHING RETURNING id INTO r;
 IF r IS NOT NULL THEN INSERT INTO reception_bridge.history(institution_id,kind,entity_id,actor_id,action) VALUES(p_org,'display',r,p_actor,'published');END IF;RETURN r;
END $$;
CREATE FUNCTION reception_bridge.revoke_display(p_actor uuid,p_org uuid,p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r uuid;
BEGIN
 IF COALESCE(reception_bridge.actor_role(p_actor,p_org,'anna-recepcao'),'') NOT IN ('master','institution_admin') THEN RETURN false;END IF;
 UPDATE reception_bridge.display_notices SET revoked_at=clock_timestamp(),revoked_by=p_actor WHERE id=p_id AND institution_id=p_org AND revoked_at IS NULL RETURNING id INTO r;
 IF r IS NULL THEN RETURN false;END IF;INSERT INTO reception_bridge.history(institution_id,kind,entity_id,actor_id,action) VALUES(p_org,'display',r,p_actor,'revoked');RETURN true;
END $$;
CREATE FUNCTION reception_bridge.screen_feed(p_id uuid,p_channel uuid,p_screen uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.event_date,x.template),'[]'::jsonb)
 FROM(SELECT n.template,(n.starts_at AT TIME ZONE 'America/Fortaleza')::date event_date,NULL::text event_time,greatest(0,least(20,floor(extract(epoch FROM(n.ends_at-now())))::int)) ttl_seconds
 FROM reception_bridge.display_notices n WHERE n.institution_id=p_id AND n.channel_id=p_channel AND n.screen_id=p_screen AND n.revoked_at IS NULL AND n.starts_at<=now() AND n.ends_at>now()+interval '1 second' AND reception_bridge.policy_active(p_id,'display',n.generation) AND business.master_display_screen_allowed(p_id,p_channel,p_screen) ORDER BY n.starts_at,n.id LIMIT 12)x
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA reception_bridge FROM PUBLIC;
GRANT USAGE ON SCHEMA reception_bridge TO anna_reception_authority_runtime,anna_central_runtime,anna_master_worker;
GRANT EXECUTE ON FUNCTION reception_bridge.flow_context(uuid),reception_bridge.set_policy(uuid,uuid,text,boolean,bigint),reception_bridge.management(uuid,uuid),reception_bridge.send_flow(uuid,uuid,uuid,bigint,text),reception_bridge.flow_inbox(uuid,uuid,bigint),reception_bridge.flow_transition(uuid,uuid,bigint,uuid,text),reception_bridge.publish_display(uuid,uuid,uuid,uuid,uuid,text,timestamptz,timestamptz),reception_bridge.revoke_display(uuid,uuid,uuid) TO anna_reception_authority_runtime;
GRANT EXECUTE ON FUNCTION reception_bridge.screen_feed(uuid,uuid,uuid) TO anna_central_runtime,anna_master_worker;
