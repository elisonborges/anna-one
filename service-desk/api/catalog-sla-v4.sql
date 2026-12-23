-- Service catalog and SLA for each selected operational unit. No preexisting rows modified.
CREATE TABLE anna_sd.service_catalog_v4 (
 unit_id uuid NOT NULL REFERENCES anna_sd.units(id), code text NOT NULL CHECK(code ~ '^[A-Z0-9_-]{2,20}$'),
 label text NOT NULL CHECK(length(btrim(label)) BETWEEN 2 AND 100), active boolean NOT NULL DEFAULT true,
 rules jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(unit_id,code)
);
CREATE TABLE anna_sd.service_catalog_events_v4 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), unit_id uuid NOT NULL REFERENCES anna_sd.units(id),
 code text NOT NULL, actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id), before_value jsonb, after_value jsonb NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE anna_sd.ticket_sla_v4 (
 ticket_id uuid PRIMARY KEY REFERENCES anna_sd.tickets(id), unit_id uuid NOT NULL REFERENCES anna_sd.units(id),
 priority_at_open text NOT NULL CHECK(priority_at_open IN ('low','normal','high')),
 response_minutes integer, resolution_minutes integer, response_due_at timestamptz,resolution_due_at timestamptz,
 first_response_at timestamptz,resolved_at timestamptz,reopen_count integer NOT NULL DEFAULT 0 CHECK(reopen_count>=0),
 CHECK(response_minutes IS NULL OR response_minutes BETWEEN 1 AND 525600),CHECK(resolution_minutes IS NULL OR resolution_minutes BETWEEN 1 AND 525600)
);
ALTER TABLE anna_sd.service_catalog_v4 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.service_catalog_v4 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.service_catalog_events_v4 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.service_catalog_events_v4 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_sla_v4 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_sla_v4 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.service_catalog_v4,anna_sd.service_catalog_events_v4,anna_sd.ticket_sla_v4 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
CREATE FUNCTION anna_sd.catalog_scope_v4(p_scope text)
RETURNS TABLE(unit_id uuid,central_id uuid,role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ SELECT s.unit_id,l.central_institution_id,s.role FROM anna_sd.scope_options_v3() s JOIN anna_sd.portal_active_units_v2 l ON l.unit_id=s.unit_id WHERE s.unit_id::text=p_scope $$;
REVOKE ALL ON FUNCTION anna_sd.catalog_scope_v4(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.catalog_scope_v4(text) TO anna_sd_api_runtime;
-- Existing five service names remain available by default, without silently establishing SLA targets.
CREATE FUNCTION anna_sd.catalog_rows_v4(p_unit uuid)
RETURNS TABLE(code text,label text,active boolean,rules jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$
 SELECT c.code,c.label,c.active,c.rules FROM anna_sd.service_catalog_v4 c WHERE c.unit_id=p_unit
 UNION ALL SELECT d.code,d.label,true,'{"low":{"response":null,"resolution":null},"normal":{"response":null,"resolution":null},"high":{"response":null,"resolution":null}}'::jsonb
 FROM (VALUES ('SUPORTE','Suporte técnico'),('REDE','Rede e internet'),('EQUIPAMENTO','Equipamentos'),('SISTEMA','Sistemas'),('OUTROS','Outros')) d(code,label)
 WHERE NOT EXISTS(SELECT 1 FROM anna_sd.service_catalog_v4 c WHERE c.unit_id=p_unit AND c.code=d.code)
$$;
REVOKE ALL ON FUNCTION anna_sd.catalog_rows_v4(uuid) FROM PUBLIC;
CREATE FUNCTION anna_sd.scoped_catalog_v4(p_scope text,p_include_inactive boolean)
RETURNS TABLE(code text,label text,active boolean,rules jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record; BEGIN SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope); IF s.unit_id IS NULL THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501'; END IF;
 IF p_include_inactive AND s.role NOT IN ('master','manager','supervisor') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT c.code,c.label,c.active,c.rules FROM anna_sd.catalog_rows_v4(s.unit_id) c WHERE c.active OR p_include_inactive ORDER BY c.label,c.code;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_catalog_v4(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_catalog_v4(text,boolean) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.valid_catalog_rules_v4(p_rules jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path TO pg_catalog,pg_temp AS $$
DECLARE priority text; key text; v jsonb; minutes numeric; response numeric; resolution numeric;
BEGIN
 IF jsonb_typeof(p_rules) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_rules))<>3 THEN RETURN false; END IF;
 FOREACH priority IN ARRAY ARRAY['low','normal','high'] LOOP
  IF jsonb_typeof(p_rules->priority) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_rules->priority))<>2 THEN RETURN false; END IF;
  FOREACH key IN ARRAY ARRAY['response','resolution'] LOOP
   v:=p_rules->priority->key; IF v IS NULL OR jsonb_typeof(v) NOT IN ('null','number') THEN RETURN false; END IF;
   IF jsonb_typeof(v)='number' THEN minutes:=(v#>>'{}')::numeric; IF minutes<>trunc(minutes) OR minutes<1 OR minutes>525600 THEN RETURN false; END IF; END IF;
  END LOOP;
  response:=(p_rules->priority->>'response')::numeric; resolution:=(p_rules->priority->>'resolution')::numeric;
  IF response IS NOT NULL AND resolution IS NOT NULL AND resolution<response THEN RETURN false; END IF;
 END LOOP; RETURN true;
END $$;
REVOKE ALL ON FUNCTION anna_sd.valid_catalog_rules_v4(jsonb) FROM PUBLIC;
CREATE FUNCTION anna_sd.scoped_save_catalog_v4(p_scope text,p_central_admin boolean,p_code text,p_label text,p_active boolean,p_rules jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record; before_value jsonb; after_value jsonb; BEGIN
 SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);
 IF s.unit_id IS NULL OR s.role NOT IN ('master','manager','supervisor') OR (s.role<>'master' AND p_central_admin IS DISTINCT FROM true) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_code IS NULL OR p_code !~ '^[A-Z0-9_-]{2,20}$' OR length(btrim(coalesce(p_label,''))) NOT BETWEEN 2 AND 100 OR p_active IS NULL OR anna_sd.valid_catalog_rules_v4(p_rules) IS DISTINCT FROM true THEN RAISE EXCEPTION 'invalid catalog' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('sd-catalog:'||s.unit_id::text,0));
 SELECT to_jsonb(c) INTO before_value FROM anna_sd.catalog_rows_v4(s.unit_id) c WHERE c.code=p_code;
 IF before_value IS NULL AND (SELECT count(*) FROM anna_sd.catalog_rows_v4(s.unit_id))>=100 THEN RAISE EXCEPTION 'catalog capacity' USING ERRCODE='22023'; END IF;
 after_value:=jsonb_build_object('code',p_code,'label',btrim(p_label),'active',p_active,'rules',p_rules);
 IF before_value IS NOT DISTINCT FROM after_value THEN RETURN; END IF;
 INSERT INTO anna_sd.service_catalog_v4(unit_id,code,label,active,rules) VALUES(s.unit_id,p_code,btrim(p_label),p_active,p_rules)
 ON CONFLICT(unit_id,code) DO UPDATE SET label=excluded.label,active=excluded.active,rules=excluded.rules,updated_at=now();
 INSERT INTO anna_sd.service_catalog_events_v4(unit_id,code,actor_id,before_value,after_value) VALUES(s.unit_id,p_code,NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid,before_value,after_value);
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_save_catalog_v4(text,boolean,text,text,boolean,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_save_catalog_v4(text,boolean,text,text,boolean,jsonb) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_create_ticket_v4(p_scope text,p_unit uuid,p_code text,p_title text,p_description text,p_priority text)
RETURNS TABLE(id uuid,public_protocol text,category_label text,response_due_at timestamptz,resolution_due_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE c record; created record; response int; resolution int; opened timestamptz; r_due timestamptz; end_due timestamptz;
BEGIN
 PERFORM anna_sd.require_scope_v3(p_scope,p_unit,'create');
 IF p_priority IS NULL OR p_priority NOT IN ('low','normal','high') THEN RAISE EXCEPTION 'invalid priority' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('sd-catalog:'||p_unit::text,0));
 SELECT * INTO c FROM anna_sd.catalog_rows_v4(p_unit) x WHERE x.code=p_code AND x.active;
 IF c.code IS NULL THEN RAISE EXCEPTION 'service unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO created FROM anna_sd.scoped_create_ticket_v3(p_scope,p_unit,c.code,c.label,p_title,p_description,p_priority);
 SELECT t.created_at INTO opened FROM anna_sd.tickets t WHERE t.id=created.id;
 response:=(c.rules->p_priority->>'response')::int; resolution:=(c.rules->p_priority->>'resolution')::int;
 r_due:=opened+make_interval(mins=>response);end_due:=opened+make_interval(mins=>resolution);
 INSERT INTO anna_sd.ticket_sla_v4(ticket_id,unit_id,priority_at_open,response_minutes,resolution_minutes,response_due_at,resolution_due_at) VALUES(created.id,p_unit,p_priority,response,resolution,r_due,end_due);
 RETURN QUERY SELECT created.id,created.public_protocol,c.label,r_due,end_due;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_create_ticket_v4(text,uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_create_ticket_v4(text,uuid,text,text,text,text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_tickets_v4(p_scope text,p_technical boolean DEFAULT false)
RETURNS TABLE(id uuid,public_protocol text,title text,description text,category_label text,status text,priority text,created_at timestamptz,unit_id uuid,unit_name text,tenant_name text,assigned_to_me boolean,assigned boolean,priority_at_open text,response_due_at timestamptz,resolution_due_at timestamptz,first_response_at timestamptz,resolved_at timestamptz,response_sla text,resolution_sla text,reopen_count integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ SELECT t.*,s.priority_at_open,s.response_due_at,s.resolution_due_at,s.first_response_at,s.resolved_at,
 CASE WHEN s.response_due_at IS NULL THEN 'not_configured' WHEN s.first_response_at IS NOT NULL THEN CASE WHEN s.first_response_at<=s.response_due_at THEN 'met' ELSE 'late' END WHEN now()>s.response_due_at THEN 'overdue' ELSE 'pending' END,
 CASE WHEN s.resolution_due_at IS NULL THEN 'not_configured' WHEN s.resolved_at IS NOT NULL THEN CASE WHEN s.resolved_at<=s.resolution_due_at THEN 'met' ELSE 'late' END WHEN now()>s.resolution_due_at THEN 'overdue' ELSE 'pending' END,s.reopen_count
 FROM anna_sd.scoped_tickets_v3(p_scope,p_technical) t LEFT JOIN anna_sd.ticket_sla_v4 s ON s.ticket_id=t.id AND s.unit_id=t.unit_id ORDER BY t.created_at DESC,t.id $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_tickets_v4(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_tickets_v4(text,boolean) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_technical_update_v4(p_scope text,p_ticket uuid,p_action text,p_value text,p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE; after_status text; at_time timestamptz:=clock_timestamp(); BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket FOR UPDATE;
 IF t.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 PERFORM anna_sd.require_scope_v3(p_scope,t.unit_id,'technical');
 -- Enforce explicit lifecycle; elevated reopening/closing and solution note still checked by v3.
 IF p_action='status' AND NOT ((t.status='open' AND p_value IN ('in_progress','pending')) OR (t.status='in_progress' AND p_value IN ('pending','resolved')) OR (t.status='pending' AND p_value IN ('in_progress','resolved')) OR (t.status='resolved' AND p_value IN ('closed','open')) OR (t.status='closed' AND p_value='open')) THEN RAISE EXCEPTION 'invalid transition' USING ERRCODE='22023'; END IF;
 PERFORM anna_sd.scoped_technical_update_v3(p_scope,p_ticket,p_action,p_value,p_note);
 SELECT status INTO after_status FROM anna_sd.tickets WHERE id=p_ticket;
 UPDATE anna_sd.ticket_sla_v4 SET
 first_response_at=CASE WHEN p_action='claim' OR (p_action='status' AND after_status IN ('in_progress','pending','resolved')) THEN COALESCE(first_response_at,at_time) ELSE first_response_at END,
 resolved_at=CASE WHEN p_action='status' AND after_status='resolved' THEN at_time WHEN p_action='status' AND after_status='open' AND t.status IN ('resolved','closed') THEN NULL ELSE resolved_at END,
 reopen_count=reopen_count+CASE WHEN p_action='status' AND after_status='open' AND t.status IN ('resolved','closed') THEN 1 ELSE 0 END WHERE ticket_id=p_ticket;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_technical_update_v4(text,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_technical_update_v4(text,uuid,text,text,text) TO anna_sd_api_runtime;
