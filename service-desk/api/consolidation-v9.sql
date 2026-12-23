-- Additive consolidation: stable request keys and complete operational queues.
CREATE TABLE anna_sd.ticket_request_keys_v9(
 actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),unit_id uuid NOT NULL REFERENCES anna_sd.units(id),
 request_key uuid NOT NULL,payload_hash bytea NOT NULL CHECK(octet_length(payload_hash)=32),
 ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(actor_id,unit_id,request_key),UNIQUE(ticket_id)
);
ALTER TABLE anna_sd.ticket_request_keys_v9 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_request_keys_v9 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.ticket_request_keys_v9 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
CREATE FUNCTION anna_sd.scoped_create_ticket_v9(p_scope text,p_unit uuid,p_code text,p_title text,p_description text,p_priority text,p_key uuid)
RETURNS TABLE(id uuid,public_protocol text,category_label text,response_due_at timestamptz,resolution_due_at timestamptz,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;hash bytea;prior record;c record;
BEGIN
 PERFORM anna_sd.require_scope_v3(p_scope,p_unit,'create');
 IF p_key IS NULL THEN RAISE EXCEPTION 'invalid key' USING ERRCODE='22023';END IF;
 hash:=sha256(convert_to(jsonb_build_array(p_code,btrim(p_title),btrim(p_description),p_priority)::text,'UTF8'));
 PERFORM pg_advisory_xact_lock(hashtextextended('sd-request:'||actor::text||':'||p_unit::text||':'||p_key::text,0));
 SELECT k.ticket_id,k.payload_hash INTO prior FROM anna_sd.ticket_request_keys_v9 k WHERE k.actor_id=actor AND k.unit_id=p_unit AND k.request_key=p_key;
 IF FOUND THEN
  IF prior.payload_hash IS DISTINCT FROM hash THEN RAISE EXCEPTION 'request key conflict' USING ERRCODE='23505';END IF;
  RETURN QUERY SELECT t.id,t.public_protocol,t.category_label,s.response_due_at,s.resolution_due_at,true FROM anna_sd.tickets t LEFT JOIN anna_sd.ticket_sla_v4 s ON s.ticket_id=t.id AND s.unit_id=t.unit_id WHERE t.id=prior.ticket_id AND t.unit_id=p_unit AND t.requester_id=actor;RETURN;
 END IF;
 SELECT * INTO c FROM anna_sd.scoped_create_ticket_v5(p_scope,p_unit,p_code,p_title,p_description,p_priority);
 INSERT INTO anna_sd.ticket_request_keys_v9(actor_id,unit_id,request_key,payload_hash,ticket_id) VALUES(actor,p_unit,p_key,hash,c.id);
 RETURN QUERY SELECT c.id,c.public_protocol,c.category_label,c.response_due_at,c.resolution_due_at,false;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_create_ticket_v9(text,uuid,text,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_create_ticket_v9(text,uuid,text,text,text,text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_queue_v9(p_scope text,p_technical boolean,p_page integer,p_assignment text,p_status text,p_priority text,p_sla text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;unit uuid;result jsonb;
BEGIN
 IF r IS NULL OR (p_technical AND r='requester') THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 OR p_assignment IS NULL OR p_assignment NOT IN ('all','available','mine') OR p_status IS NULL OR p_status NOT IN ('all','open','in_progress','pending','resolved','closed') OR p_priority IS NULL OR p_priority NOT IN ('all','low','normal','high') OR p_sla IS NULL OR p_sla NOT IN ('all','not_configured','pending','overdue','met','late') OR (NOT p_technical AND p_assignment<>'all') THEN RAISE EXCEPTION 'invalid filters' USING ERRCODE='22023';END IF;
 IF p_scope<>'all' THEN unit:=p_scope::uuid;END IF;
 WITH scoped AS (
 SELECT t.id,t.public_protocol,t.title,t.description,t.category_label,t.status,t.priority,t.created_at,t.unit_id,u.name unit_name,o.name tenant_name,
 COALESCE(a.technician_id=actor,false) assigned_to_me,a.ticket_id IS NOT NULL assigned,
 s.priority_at_open,s.response_due_at,s.resolution_due_at,s.first_response_at,s.resolved_at,s.reopen_count,
 CASE WHEN s.response_due_at IS NULL THEN 'not_configured' WHEN s.first_response_at IS NOT NULL THEN CASE WHEN s.first_response_at<=s.response_due_at THEN 'met' ELSE 'late' END WHEN now()>s.response_due_at THEN 'overdue' ELSE 'pending' END response_sla,
 CASE WHEN s.resolution_due_at IS NULL THEN 'not_configured' WHEN s.resolved_at IS NOT NULL THEN CASE WHEN s.resolved_at<=s.resolution_due_at THEN 'met' ELSE 'late' END WHEN now()>s.resolution_due_at THEN 'overdue' ELSE 'pending' END resolution_sla
 FROM anna_sd.tickets t JOIN anna_sd.tenants o ON o.id=t.tenant_id LEFT JOIN anna_sd.units u ON u.id=t.unit_id AND u.tenant_id=t.tenant_id
 LEFT JOIN anna_sd.ticket_assignments a ON a.ticket_id=t.id AND a.tenant_id=t.tenant_id LEFT JOIN anna_sd.ticket_sla_v4 s ON s.ticket_id=t.id AND s.unit_id=t.unit_id
 WHERE (p_scope='all' AND r='master' OR t.unit_id=unit) AND (r<>'requester' OR t.requester_id=actor)
 AND (p_status='all' OR t.status=p_status) AND (p_priority='all' OR t.priority=p_priority)
 AND (p_assignment='all' OR p_assignment='mine' AND a.technician_id=actor OR p_assignment='available' AND a.ticket_id IS NULL AND t.status NOT IN ('resolved','closed'))
 ), filtered AS MATERIALIZED (SELECT * FROM scoped WHERE p_sla='all' OR response_sla=p_sla OR resolution_sla=p_sla)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'page',p_page,'tickets',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT * FROM filtered ORDER BY created_at DESC,id LIMIT 50 OFFSET (p_page-1)::bigint*50) x),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_queue_v9(text,boolean,integer,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_queue_v9(text,boolean,integer,text,text,text,text) TO anna_sd_api_runtime;
