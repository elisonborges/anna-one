-- Optional service-specific distribution and private in-app notifications. No backfill.
CREATE TABLE anna_sd.routing_rules_v5(unit_id uuid NOT NULL REFERENCES anna_sd.units(id),code text NOT NULL CHECK(code ~ '^[A-Z0-9_-]{2,20}$'),enabled boolean NOT NULL DEFAULT false,technician_ids uuid[] NOT NULL DEFAULT '{}',max_open integer NOT NULL CHECK(max_open BETWEEN 1 AND 100),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(unit_id,code),CHECK(cardinality(technician_ids)<=5));
CREATE TABLE anna_sd.routing_events_v5(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),unit_id uuid NOT NULL REFERENCES anna_sd.units(id),code text NOT NULL,actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),before_value jsonb,after_value jsonb NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE anna_sd.notifications_v5(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),unit_id uuid NOT NULL REFERENCES anna_sd.units(id),ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id),recipient_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),kind text NOT NULL,message text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),read_at timestamptz);
CREATE INDEX sd_notifications_recipient_scope_v5 ON anna_sd.notifications_v5(recipient_id,unit_id,created_at DESC);
ALTER TABLE anna_sd.routing_rules_v5 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.routing_rules_v5 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.routing_events_v5 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.routing_events_v5 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.notifications_v5 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.notifications_v5 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.routing_rules_v5,anna_sd.routing_events_v5,anna_sd.notifications_v5 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
CREATE FUNCTION anna_sd.route_team_v5(p_unit uuid)
RETURNS TABLE(user_id uuid,central_id uuid,central_institution_id uuid,email text,open_count bigint,last_assigned timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ SELECT DISTINCT m.user_id,l.central_user_id,pm.central_institution_id,l.central_email,
 (SELECT count(*) FROM anna_sd.ticket_assignments a JOIN anna_sd.tickets t ON t.id=a.ticket_id AND t.tenant_id=a.tenant_id WHERE a.technician_id=m.user_id AND t.unit_id=p_unit AND t.status IN ('open','in_progress','pending')),
 (SELECT max(a.assigned_at) FROM anna_sd.ticket_assignments a JOIN anna_sd.tickets t ON t.id=a.ticket_id AND t.tenant_id=a.tenant_id WHERE a.technician_id=m.user_id AND t.unit_id=p_unit)
 FROM anna_sd.memberships m JOIN anna_sd.portal_managed_memberships pm ON pm.membership_id=m.id JOIN anna_sd.portal_active_units_v2 u ON u.central_institution_id=pm.central_institution_id AND u.unit_id=m.unit_id AND u.tenant_id=m.tenant_id JOIN anna_sd.portal_identity_links l ON l.local_user_id=m.user_id AND l.active WHERE m.unit_id=p_unit AND m.status='active' AND m.role='technician' AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id) $$;
REVOKE ALL ON FUNCTION anna_sd.route_team_v5(uuid) FROM PUBLIC;
CREATE FUNCTION anna_sd.routing_admin_v5(p_scope text,p_central_admin boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record; BEGIN SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);IF s.unit_id IS NULL OR s.role NOT IN ('master','manager','supervisor') OR (s.role<>'master' AND p_central_admin IS DISTINCT FROM true) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('services',COALESCE((SELECT jsonb_agg(jsonb_build_object('code',c.code,'label',c.label,'active',c.active,'enabled',COALESCE(r.enabled,false),'technician_ids',COALESCE(r.technician_ids,'{}'::uuid[]),'max_open',COALESCE(r.max_open,10)) ORDER BY c.label) FROM anna_sd.catalog_rows_v4(s.unit_id) c LEFT JOIN anna_sd.routing_rules_v5 r ON r.unit_id=s.unit_id AND r.code=c.code),'[]'::jsonb),'team',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.email) FROM anna_sd.route_team_v5(s.unit_id) x),'[]'::jsonb));END $$;
REVOKE ALL ON FUNCTION anna_sd.routing_admin_v5(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.routing_admin_v5(text,boolean) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_save_routing_v5(p_scope text,p_central_admin boolean,p_code text,p_enabled boolean,p_technicians uuid[],p_max integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record; before_value jsonb; after_value jsonb; BEGIN
 SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);IF s.unit_id IS NULL OR s.role NOT IN ('master','manager','supervisor') OR (s.role<>'master' AND p_central_admin IS DISTINCT FROM true) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 IF p_code IS NULL OR p_enabled IS NULL OR p_technicians IS NULL OR p_max IS NULL OR p_max NOT BETWEEN 1 AND 100 OR cardinality(p_technicians)>5 OR (SELECT count(DISTINCT x) FROM unnest(p_technicians) x)<>cardinality(p_technicians) OR (p_enabled AND cardinality(p_technicians)=0) THEN RAISE EXCEPTION 'invalid rule' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('sd-routing:'||s.unit_id::text,0));
 IF NOT EXISTS(SELECT 1 FROM anna_sd.catalog_rows_v4(s.unit_id) c WHERE c.code=p_code AND (c.active OR NOT p_enabled)) OR EXISTS(SELECT 1 FROM unnest(p_technicians) x WHERE NOT EXISTS(SELECT 1 FROM anna_sd.route_team_v5(s.unit_id) t WHERE t.user_id=x)) THEN RAISE EXCEPTION 'invalid team or service' USING ERRCODE='22023';END IF;
 SELECT jsonb_build_object('enabled',r.enabled,'technician_ids',r.technician_ids,'max_open',r.max_open) INTO before_value FROM anna_sd.routing_rules_v5 r WHERE r.unit_id=s.unit_id AND r.code=p_code;
 after_value:=jsonb_build_object('enabled',p_enabled,'technician_ids',p_technicians,'max_open',p_max);IF before_value IS NOT DISTINCT FROM after_value THEN RETURN;END IF;
 INSERT INTO anna_sd.routing_rules_v5(unit_id,code,enabled,technician_ids,max_open) VALUES(s.unit_id,p_code,p_enabled,p_technicians,p_max) ON CONFLICT(unit_id,code) DO UPDATE SET enabled=excluded.enabled,technician_ids=excluded.technician_ids,max_open=excluded.max_open,updated_at=now();
 INSERT INTO anna_sd.routing_events_v5(unit_id,code,actor_id,before_value,after_value) VALUES(s.unit_id,p_code,NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid,before_value,after_value);END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_save_routing_v5(text,boolean,text,boolean,uuid[],integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_save_routing_v5(text,boolean,text,boolean,uuid[],integer) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.routing_candidates_v5(p_scope text,p_ticket uuid)
RETURNS TABLE(user_id uuid,central_id uuid,central_institution_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE; BEGIN SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket AND requester_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;IF t.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;PERFORM anna_sd.require_scope_v3(p_scope,t.unit_id,'create');
 RETURN QUERY SELECT x.user_id,x.central_id,x.central_institution_id FROM anna_sd.routing_rules_v5 r CROSS JOIN LATERAL anna_sd.route_team_v5(t.unit_id) x WHERE r.unit_id=t.unit_id AND r.code=t.category_code AND r.enabled AND t.status='open' AND x.user_id=ANY(r.technician_ids) AND EXISTS(SELECT 1 FROM anna_sd.catalog_rows_v4(t.unit_id) c WHERE c.code=t.category_code AND c.active) AND NOT EXISTS(SELECT 1 FROM anna_sd.ticket_assignments a WHERE a.ticket_id=t.id) LIMIT 5; END $$;
REVOKE ALL ON FUNCTION anna_sd.routing_candidates_v5(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.routing_candidates_v5(text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.routing_apply_v5(p_scope text,p_ticket uuid,p_verified uuid[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE; chosen uuid; BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket AND requester_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid FOR UPDATE;IF t.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;PERFORM anna_sd.require_scope_v3(p_scope,t.unit_id,'create');
 IF p_verified IS NULL OR cardinality(p_verified)>5 OR t.status<>'open' OR EXISTS(SELECT 1 FROM anna_sd.ticket_assignments a WHERE a.ticket_id=t.id) THEN RETURN false;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('sd-routing:'||t.unit_id::text,0));
 SELECT x.user_id INTO chosen FROM anna_sd.routing_rules_v5 r CROSS JOIN LATERAL anna_sd.route_team_v5(t.unit_id) x WHERE r.unit_id=t.unit_id AND r.code=t.category_code AND r.enabled AND x.user_id=ANY(r.technician_ids) AND x.user_id=ANY(p_verified) AND x.open_count<r.max_open AND EXISTS(SELECT 1 FROM anna_sd.catalog_rows_v4(t.unit_id) c WHERE c.code=t.category_code AND c.active) ORDER BY x.open_count,x.last_assigned NULLS FIRST,x.user_id LIMIT 1;
 IF chosen IS NULL THEN RETURN false;END IF;
 INSERT INTO anna_sd.ticket_assignments(ticket_id,tenant_id,technician_id) VALUES(t.id,t.tenant_id,chosen) ON CONFLICT(ticket_id) DO NOTHING;IF NOT FOUND THEN RETURN false;END IF;
 INSERT INTO anna_sd.ticket_events(tenant_id,ticket_id,actor_id,kind,note,visibility) VALUES(t.tenant_id,t.id,t.requester_id,'assign','Distribuição automática por menor fila ativa','internal');
 INSERT INTO anna_sd.notifications_v5(unit_id,ticket_id,recipient_id,kind,message) VALUES(t.unit_id,t.id,chosen,'assigned','Novo chamado atribuído automaticamente.');
 IF chosen<>t.requester_id THEN INSERT INTO anna_sd.notifications_v5(unit_id,ticket_id,recipient_id,kind,message) VALUES(t.unit_id,t.id,t.requester_id,'assigned','Seu chamado foi encaminhado à equipe técnica.');END IF;
 RETURN true;END $$;
REVOKE ALL ON FUNCTION anna_sd.routing_apply_v5(text,uuid,uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.routing_apply_v5(text,uuid,uuid[]) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_create_ticket_v5(p_scope text,p_unit uuid,p_code text,p_title text,p_description text,p_priority text)
RETURNS TABLE(id uuid,public_protocol text,category_label text,response_due_at timestamptz,resolution_due_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE c record;BEGIN SELECT * INTO c FROM anna_sd.scoped_create_ticket_v4(p_scope,p_unit,p_code,p_title,p_description,p_priority);
 INSERT INTO anna_sd.notifications_v5(unit_id,ticket_id,recipient_id,kind,message) VALUES(p_unit,c.id,NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid,'created','Chamado registrado com sucesso.');RETURN QUERY SELECT c.id,c.public_protocol,c.category_label,c.response_due_at,c.resolution_due_at;END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_create_ticket_v5(text,uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_create_ticket_v5(text,uuid,text,text,text,text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_technical_update_v5(p_scope text,p_ticket uuid,p_action text,p_value text,p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE; old_assignee uuid; new_assignee uuid; actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid; after_status text; after_priority text; msg text; kind text; BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket FOR UPDATE;IF t.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;PERFORM anna_sd.require_scope_v3(p_scope,t.unit_id,'technical');
 SELECT technician_id INTO old_assignee FROM anna_sd.ticket_assignments WHERE ticket_id=t.id;PERFORM anna_sd.scoped_technical_update_v4(p_scope,p_ticket,p_action,p_value,p_note);SELECT technician_id INTO new_assignee FROM anna_sd.ticket_assignments WHERE ticket_id=t.id;SELECT status,priority INTO after_status,after_priority FROM anna_sd.tickets WHERE id=t.id;
 IF new_assignee IS DISTINCT FROM old_assignee AND new_assignee IS NOT NULL THEN
  IF new_assignee<>actor THEN INSERT INTO anna_sd.notifications_v5(unit_id,ticket_id,recipient_id,kind,message) VALUES(t.unit_id,t.id,new_assignee,'assigned','Um chamado foi atribuído a você.');END IF;
  IF old_assignee IS NOT NULL AND old_assignee<>actor THEN INSERT INTO anna_sd.notifications_v5(unit_id,ticket_id,recipient_id,kind,message) VALUES(t.unit_id,t.id,old_assignee,'reassigned','Um chamado foi reatribuído.');END IF;
  IF t.requester_id<>actor AND t.requester_id<>new_assignee THEN INSERT INTO anna_sd.notifications_v5(unit_id,ticket_id,recipient_id,kind,message) VALUES(t.unit_id,t.id,t.requester_id,'assigned','Seu chamado foi encaminhado à equipe técnica.');END IF;
 END IF;
 IF after_status IS DISTINCT FROM t.status THEN kind:='status';msg:=CASE after_status WHEN 'open' THEN 'Chamado reaberto.' WHEN 'in_progress' THEN 'Chamado em atendimento.' WHEN 'pending' THEN 'Chamado pendente.' WHEN 'resolved' THEN 'Chamado resolvido.' WHEN 'closed' THEN 'Chamado fechado.' END;
 ELSIF after_priority IS DISTINCT FROM t.priority THEN kind:='priority';msg:='Prioridade do chamado atualizada.';END IF;
 IF msg IS NOT NULL THEN INSERT INTO anna_sd.notifications_v5(unit_id,ticket_id,recipient_id,kind,message) SELECT t.unit_id,t.id,r.recipient,kind,msg FROM (SELECT t.requester_id recipient UNION SELECT new_assignee) r WHERE r.recipient IS NOT NULL AND r.recipient<>actor;END IF;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_technical_update_v5(text,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_technical_update_v5(text,uuid,text,text,text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_notifications_v5(p_scope text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid; BEGIN IF r IS NULL THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('unread',(SELECT count(*) FROM anna_sd.notifications_v5 n WHERE n.recipient_id=actor AND n.read_at IS NULL AND (r<>'requester' OR EXISTS(SELECT 1 FROM anna_sd.tickets t WHERE t.id=n.ticket_id AND t.requester_id=actor)) AND (p_scope='all' AND r='master' OR n.unit_id::text=p_scope)), 'items',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT n.id,n.ticket_id,t.public_protocol,n.kind,n.message,n.created_at,n.read_at FROM anna_sd.notifications_v5 n JOIN anna_sd.tickets t ON t.id=n.ticket_id WHERE n.recipient_id=actor AND (r<>'requester' OR t.requester_id=actor) AND (p_scope='all' AND r='master' OR n.unit_id::text=p_scope) ORDER BY n.created_at DESC,n.id LIMIT 50) x),'[]'::jsonb));END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_notifications_v5(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_notifications_v5(text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_read_notifications_v5(p_scope text,p_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;n int; BEGIN IF r IS NULL THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;UPDATE anna_sd.notifications_v5 x SET read_at=now() WHERE x.recipient_id=actor AND x.read_at IS NULL AND (r<>'requester' OR EXISTS(SELECT 1 FROM anna_sd.tickets t WHERE t.id=x.ticket_id AND t.requester_id=actor)) AND (p_id IS NULL OR x.id=p_id) AND (p_scope='all' AND r='master' OR x.unit_id::text=p_scope);GET DIAGNOSTICS n=ROW_COUNT;RETURN n;END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_read_notifications_v5(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_read_notifications_v5(text,uuid) TO anna_sd_api_runtime;
