-- Opt-in Connect incident intake. Only a hashed per-unit/source capability is stored.
CREATE TABLE anna_sd.incident_routes_v10(unit_id uuid NOT NULL REFERENCES anna_sd.units(id),source text NOT NULL CHECK(source IN ('display','infra')),enabled boolean NOT NULL DEFAULT false,key_hash bytea,category_code text NOT NULL,priority text NOT NULL CHECK(priority IN ('low','normal','high')),system_actor uuid REFERENCES anna_sd.platform_users(id),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(unit_id,source),CHECK(NOT enabled OR octet_length(key_hash)=32));
CREATE TABLE anna_sd.incident_route_events_v10(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),unit_id uuid NOT NULL REFERENCES anna_sd.units(id),actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),source text NOT NULL,enabled boolean NOT NULL,category_code text NOT NULL,priority text NOT NULL,rotated boolean NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE anna_sd.incident_cases_v10(unit_id uuid NOT NULL REFERENCES anna_sd.units(id),source text NOT NULL,device_id uuid NOT NULL,kind text NOT NULL,ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id),last_seen timestamptz NOT NULL DEFAULT now(),observations integer NOT NULL DEFAULT 1,PRIMARY KEY(unit_id,source,device_id,kind));
CREATE TABLE anna_sd.incident_keys_v10(unit_id uuid NOT NULL REFERENCES anna_sd.units(id),source text NOT NULL,event_id uuid NOT NULL,device_id uuid NOT NULL,kind text NOT NULL,ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id),occurred_at timestamptz NOT NULL,received_at timestamptz NOT NULL DEFAULT now(),opened boolean NOT NULL,PRIMARY KEY(unit_id,source,event_id));
CREATE INDEX sd_incident_received_v10 ON anna_sd.incident_keys_v10(unit_id,received_at);
ALTER TABLE anna_sd.incident_routes_v10 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.incident_routes_v10 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.incident_route_events_v10 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.incident_route_events_v10 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.incident_cases_v10 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.incident_cases_v10 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.incident_keys_v10 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.incident_keys_v10 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.incident_routes_v10,anna_sd.incident_route_events_v10,anna_sd.incident_cases_v10,anna_sd.incident_keys_v10 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
CREATE FUNCTION anna_sd.incident_config_v10(p_scope text,p_admin boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record;BEGIN SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);
 IF s.unit_id IS NULL OR s.role NOT IN ('master','manager','supervisor') OR (s.role<>'master' AND p_admin IS DISTINCT FROM true) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('routes',(SELECT jsonb_agg(jsonb_build_object('source',v.source,'enabled',COALESCE(r.enabled,false),'category_code',COALESCE(r.category_code,'OUTROS'),'priority',COALESCE(r.priority,'normal'),'has_key',r.key_hash IS NOT NULL) ORDER BY v.source) FROM (VALUES('display'),('infra')) v(source) LEFT JOIN anna_sd.incident_routes_v10 r ON r.unit_id=s.unit_id AND r.source=v.source),'services',(SELECT COALESCE(jsonb_agg(jsonb_build_object('code',c.code,'label',c.label) ORDER BY c.label),'[]'::jsonb) FROM anna_sd.catalog_rows_v4(s.unit_id)c WHERE c.active));END $$;
REVOKE ALL ON FUNCTION anna_sd.incident_config_v10(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.incident_config_v10(text,boolean) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.incident_save_v10(p_scope text,p_admin boolean,p_source text,p_enabled boolean,p_code text,p_priority text,p_hash bytea)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record;prior record;BEGIN
 SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);IF s.unit_id IS NULL OR s.role NOT IN ('master','manager','supervisor') OR (s.role<>'master' AND p_admin IS DISTINCT FROM true) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 IF p_source IS NULL OR p_source NOT IN ('display','infra') OR p_priority IS NULL OR p_priority NOT IN ('low','normal','high') OR p_enabled IS NULL OR p_code IS NULL OR p_code !~ '^[A-Z0-9_-]{2,20}$' OR (p_hash IS NOT NULL AND octet_length(p_hash)<>32) THEN RAISE EXCEPTION 'invalid route' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('sd-incident:'||s.unit_id::text,0));
 SELECT * INTO prior FROM anna_sd.incident_routes_v10 r WHERE r.unit_id=s.unit_id AND r.source=p_source;
 IF p_enabled AND (COALESCE(p_hash,prior.key_hash) IS NULL OR NOT EXISTS(SELECT 1 FROM anna_sd.catalog_rows_v4(s.unit_id)c WHERE c.code=p_code AND c.active)) THEN RAISE EXCEPTION 'invalid route' USING ERRCODE='22023';END IF;
 IF NOT p_enabled THEN p_hash:=NULL;END IF;
 INSERT INTO anna_sd.incident_routes_v10(unit_id,source,enabled,key_hash,category_code,priority) VALUES(s.unit_id,p_source,p_enabled,p_hash,p_code,p_priority)
 ON CONFLICT(unit_id,source) DO UPDATE SET enabled=excluded.enabled,key_hash=CASE WHEN NOT excluded.enabled THEN NULL ELSE COALESCE(excluded.key_hash,anna_sd.incident_routes_v10.key_hash) END,category_code=excluded.category_code,priority=excluded.priority,updated_at=now();
 INSERT INTO anna_sd.incident_route_events_v10(unit_id,actor_id,source,enabled,category_code,priority,rotated) VALUES(s.unit_id,NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid,p_source,p_enabled,p_code,p_priority,p_hash IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION anna_sd.incident_save_v10(text,boolean,text,boolean,text,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.incident_save_v10(text,boolean,text,boolean,text,text,bytea) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.incident_probe_v10(p_org uuid,p_source text,p_hash bytea)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ SELECT l.unit_id FROM anna_sd.portal_active_units_v2 l JOIN anna_sd.incident_routes_v10 r ON r.unit_id=l.unit_id WHERE l.central_institution_id=p_org AND r.source=p_source AND r.enabled AND r.key_hash=p_hash $$;
REVOKE ALL ON FUNCTION anna_sd.incident_probe_v10(uuid,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.incident_probe_v10(uuid,text,bytea) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.incident_ingest_v10(p_org uuid,p_source text,p_hash bytea,p_event uuid,p_device uuid,p_kind text,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE unit uuid;route record;link record;c record;k record;inc record;t uuid;actor uuid;year_no integer;seq bigint;protocol text;opened boolean:=false;meta jsonb;response int;resolution int;
BEGIN
 IF p_event IS NULL OR p_device IS NULL OR p_at IS NULL OR p_at>now()+interval '5 minutes' OR p_at<now()-interval '7 days' OR p_kind IS NULL OR NOT ((p_source='display' AND p_kind IN ('offline','player_error')) OR (p_source='infra' AND p_kind IN ('offline','agent_error'))) THEN RAISE EXCEPTION 'invalid incident' USING ERRCODE='22023';END IF;
 unit:=anna_sd.incident_probe_v10(p_org,p_source,p_hash);IF unit IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('sd-incident:'||unit::text,0));
 IF anna_sd.incident_probe_v10(p_org,p_source,p_hash) IS DISTINCT FROM unit THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO route FROM anna_sd.incident_routes_v10 r WHERE r.unit_id=unit AND r.source=p_source;
 SELECT * INTO k FROM anna_sd.incident_keys_v10 x WHERE x.unit_id=unit AND x.source=p_source AND x.event_id=p_event;
 IF FOUND THEN IF k.device_id<>p_device OR k.kind<>p_kind OR k.occurred_at<>p_at THEN RAISE EXCEPTION 'event conflict' USING ERRCODE='23505';END IF;RETURN jsonb_build_object('ticket_id',k.ticket_id,'result','replayed');END IF;
 IF (SELECT count(*) FROM anna_sd.incident_keys_v10 x WHERE x.unit_id=unit AND x.received_at>=now()-interval '24 hours')>=200 THEN RAISE EXCEPTION 'incident quota' USING ERRCODE='54000';END IF;
 SELECT z.*,x.status INTO inc FROM anna_sd.incident_cases_v10 z JOIN anna_sd.tickets x ON x.id=z.ticket_id WHERE z.unit_id=unit AND z.source=p_source AND z.device_id=p_device AND z.kind=p_kind;
 IF FOUND AND (inc.status NOT IN ('resolved','closed') OR inc.last_seen>=now()-interval '60 minutes') THEN
  t:=inc.ticket_id;UPDATE anna_sd.incident_cases_v10 SET observations=observations+1,last_seen=now() WHERE unit_id=unit AND source=p_source AND device_id=p_device AND kind=p_kind;
 ELSE
  IF (SELECT count(*) FROM anna_sd.incident_keys_v10 x WHERE x.unit_id=unit AND x.opened AND x.received_at>=now()-interval '24 hours')>=20 THEN RAISE EXCEPTION 'incident ticket quota' USING ERRCODE='54000';END IF;
  SELECT * INTO c FROM anna_sd.catalog_rows_v4(unit) x WHERE x.code=route.category_code AND x.active;IF c.code IS NULL THEN RAISE EXCEPTION 'route unavailable' USING ERRCODE='22023';END IF;
  SELECT l.tenant_id,o.code INTO link FROM anna_sd.portal_active_units_v2 l JOIN anna_sd.tenants o ON o.id=l.tenant_id WHERE l.unit_id=unit AND l.central_institution_id=p_org;IF link.tenant_id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
  actor:=route.system_actor;
  IF actor IS NULL THEN actor:=gen_random_uuid();INSERT INTO anna_sd.platform_users(id) VALUES(actor);UPDATE anna_sd.incident_routes_v10 SET system_actor=actor WHERE unit_id=unit AND source=p_source;END IF;
  year_no:=extract(year from now() AT TIME ZONE 'America/Fortaleza')::int;
  INSERT INTO anna_sd.protocol_counters(tenant_id,year,last_sequence) VALUES(link.tenant_id,year_no,1) ON CONFLICT(tenant_id,year) DO UPDATE SET last_sequence=anna_sd.protocol_counters.last_sequence+1 RETURNING last_sequence INTO seq;
  protocol:=link.code||'-HD-'||year_no::text||'-'||lpad(seq::text,8,'0');
  INSERT INTO anna_sd.tickets(tenant_id,requester_id,unit_id,category_code,category_label,protocol_year,protocol_sequence,public_protocol,title,description,priority) VALUES(link.tenant_id,actor,unit,c.code,c.label,year_no,seq,protocol,'Incidente automático · '||CASE p_source WHEN 'display' THEN 'AnnA Display' ELSE 'AnnA Infra' END,'Evento autorizado via AnnA Connect. Dispositivo: '||p_device::text||'. Tipo: '||p_kind||'.',route.priority) RETURNING id INTO t;
  meta:=c.rules->route.priority;response:=(meta->>'response')::int;resolution:=(meta->>'resolution')::int;
  INSERT INTO anna_sd.ticket_sla_v4(ticket_id,unit_id,priority_at_open,response_minutes,resolution_minutes,response_due_at,resolution_due_at) VALUES(t,unit,route.priority,response,resolution,now()+make_interval(mins=>response),now()+make_interval(mins=>resolution));
  INSERT INTO anna_sd.ticket_events(tenant_id,ticket_id,actor_id,kind,note,visibility) VALUES(link.tenant_id,t,actor,'incident','Registro automático via AnnA Connect; sem diagnóstico sensível.','internal');
  INSERT INTO anna_sd.incident_cases_v10(unit_id,source,device_id,kind,ticket_id) VALUES(unit,p_source,p_device,p_kind,t) ON CONFLICT(unit_id,source,device_id,kind) DO UPDATE SET ticket_id=excluded.ticket_id,last_seen=now(),observations=1;
  opened:=true;
 END IF;
 INSERT INTO anna_sd.incident_keys_v10(unit_id,source,event_id,device_id,kind,ticket_id,occurred_at,opened) VALUES(unit,p_source,p_event,p_device,p_kind,t,p_at,opened);
 RETURN jsonb_build_object('ticket_id',t,'result',CASE WHEN opened THEN 'created' ELSE 'correlated' END);
END $$;
REVOKE ALL ON FUNCTION anna_sd.incident_ingest_v10(uuid,text,bytea,uuid,uuid,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.incident_ingest_v10(uuid,text,bytea,uuid,uuid,text,timestamptz) TO anna_sd_api_runtime;
-- Business read-only, minimal ticket projection; exact configured central institution.
CREATE FUNCTION anna_sd.business_tickets_v10(p_org uuid,p_ticket uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record;actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;
BEGIN
 SELECT l.unit_id,l.tenant_id,anna_sd.scope_role_v3(l.unit_id::text) role INTO s FROM anna_sd.portal_active_units_v2 l WHERE l.central_institution_id=p_org;
 IF s.unit_id IS NULL OR s.role IS NULL OR s.role NOT IN ('master','manager','supervisor') THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('membership',jsonb_build_object('id',actor,'institution_id',p_org),'tickets',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT t.id,t.public_protocol ticket_number,t.status,t.priority,t.created_at FROM anna_sd.tickets t WHERE t.tenant_id=s.tenant_id AND t.unit_id=s.unit_id AND (p_ticket IS NULL OR t.id=p_ticket) ORDER BY t.created_at DESC,t.id LIMIT 100)x),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION anna_sd.business_tickets_v10(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.business_tickets_v10(uuid,uuid) TO anna_sd_api_runtime;
