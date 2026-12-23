-- Stable additive client protocols. Existing ticket IDs, protocol and counters remain untouched.
CREATE TABLE anna_sd.protocol_prefixes_v13 (
 tenant_id uuid PRIMARY KEY REFERENCES anna_sd.tenants(id),
 prefix text NOT NULL UNIQUE CHECK(prefix ~ '^[A-Z][A-Z0-9]{1,7}$'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE anna_sd.ticket_aliases_v13 (
 ticket_id uuid PRIMARY KEY REFERENCES anna_sd.tickets(id),
 client_protocol text NOT NULL UNIQUE CHECK(client_protocol ~ '^[A-Z][A-Z0-9]{1,7}-[0-9]{2}([0-9]{2})?-[0-9]{6,19}$'),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE anna_sd.protocol_prefixes_v13 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.protocol_prefixes_v13 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_aliases_v13 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_aliases_v13 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.protocol_prefixes_v13,anna_sd.ticket_aliases_v13 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
-- Reserve AO for AnnA One's canonical root; historical test organizations are not the same organization.
INSERT INTO anna_sd.protocol_prefixes_v13(tenant_id,prefix)
 SELECT tenant_id,'AO' FROM anna_sd.central_unit_links WHERE central_institution_id='2a17b944-5d32-426a-b73d-8ae2a870db86' AND parent_central_id IS NULL
 ON CONFLICT DO NOTHING;
CREATE FUNCTION anna_sd.ensure_protocol_prefix_v13(p_tenant uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE existing text;base text;candidate text;idx int:=1;name text;BEGIN
 SELECT prefix INTO existing FROM anna_sd.protocol_prefixes_v13 WHERE tenant_id=p_tenant;
 IF existing IS NOT NULL THEN RETURN existing;END IF;
 -- Serialize only first-time prefix allocation, not every ticket.
 PERFORM pg_advisory_xact_lock(hashtextextended('anna-sd-protocol-prefix-v13',0));
 SELECT prefix INTO existing FROM anna_sd.protocol_prefixes_v13 WHERE tenant_id=p_tenant;
 IF existing IS NOT NULL THEN RETURN existing;END IF;
 SELECT t.name INTO name FROM anna_sd.tenants t WHERE t.id=p_tenant;
 IF name IS NULL THEN RAISE EXCEPTION 'tenant unavailable' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM anna_sd.central_unit_links WHERE tenant_id=p_tenant AND central_institution_id='2a17b944-5d32-426a-b73d-8ae2a870db86' AND parent_central_id IS NULL) THEN base:='AO';
 ELSE
  SELECT left(string_agg(left(w,1),'' ORDER BY ord),3) INTO base FROM regexp_split_to_table(upper(translate(name,'áàãâéêíóôõúüçÁÀÃÂÉÊÍÓÔÕÚÜÇ','aaaaeeiooouucAAAAEEIOOOUUC')),'[^A-Z]+') WITH ORDINALITY AS words(w,ord) WHERE w<>'';
  base:=COALESCE(NULLIF(base,''),'ORG');IF length(base)=1 THEN base:=base||'X';END IF;IF base='AO' THEN base:='AOX';END IF;
 END IF;
 candidate:=base;
 WHILE EXISTS(SELECT 1 FROM anna_sd.protocol_prefixes_v13 WHERE prefix=candidate) LOOP
  idx:=idx+1;IF idx>99999 THEN RAISE EXCEPTION 'prefix capacity' USING ERRCODE='22023';END IF;candidate:=base||idx::text;
 END LOOP;
 INSERT INTO anna_sd.protocol_prefixes_v13(tenant_id,prefix) VALUES(p_tenant,candidate);
 RETURN candidate;
END $$;
REVOKE ALL ON FUNCTION anna_sd.ensure_protocol_prefix_v13(uuid) FROM PUBLIC;
CREATE FUNCTION anna_sd.ensure_ticket_alias_v13(p_ticket uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE;alias text;seq text;yr text;BEGIN
 SELECT client_protocol INTO alias FROM anna_sd.ticket_aliases_v13 WHERE ticket_id=p_ticket;
 IF alias IS NOT NULL THEN RETURN alias;END IF;
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket;
 IF t.id IS NULL OR t.protocol_year NOT BETWEEN 1 AND 9999 OR t.protocol_sequence<1 THEN RAISE EXCEPTION 'invalid protocol' USING ERRCODE='22023';END IF;
 seq:=t.protocol_sequence::text;yr:=CASE WHEN t.protocol_year BETWEEN 2000 AND 2099 THEN right(t.protocol_year::text,2) ELSE lpad(t.protocol_year::text,4,'0') END;
 alias:=anna_sd.ensure_protocol_prefix_v13(t.tenant_id)||'-'||yr||'-'||lpad(seq,greatest(6,length(seq)),'0');
 INSERT INTO anna_sd.ticket_aliases_v13(ticket_id,client_protocol) VALUES(t.id,alias) ON CONFLICT(ticket_id) DO NOTHING;
 SELECT client_protocol INTO alias FROM anna_sd.ticket_aliases_v13 WHERE ticket_id=t.id;RETURN alias;
END $$;
REVOKE ALL ON FUNCTION anna_sd.ensure_ticket_alias_v13(uuid) FROM PUBLIC;
CREATE FUNCTION anna_sd.ticket_alias_trigger_v13()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ BEGIN PERFORM anna_sd.ensure_ticket_alias_v13(NEW.id);RETURN NEW;END $$;
REVOKE ALL ON FUNCTION anna_sd.ticket_alias_trigger_v13() FROM PUBLIC;
CREATE TRIGGER sd_ticket_alias_v13 AFTER INSERT ON anna_sd.tickets FOR EACH ROW EXECUTE FUNCTION anna_sd.ticket_alias_trigger_v13();
-- Backfill only the separate alias registry; no changes to existing ticket rows.
SELECT anna_sd.ensure_ticket_alias_v13(id) FROM anna_sd.tickets ORDER BY tenant_id,protocol_year,protocol_sequence,id;
CREATE FUNCTION anna_sd.scoped_create_ticket_v13(p_scope text,p_unit uuid,p_code text,p_title text,p_description text,p_priority text,p_key uuid DEFAULT NULL)
RETURNS TABLE(id uuid,public_protocol text,category_label text,response_due_at timestamptz,resolution_due_at timestamptz,replayed boolean,client_protocol text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE c record;BEGIN
 IF p_key IS NOT NULL THEN SELECT * INTO c FROM anna_sd.scoped_create_ticket_v9(p_scope,p_unit,p_code,p_title,p_description,p_priority,p_key);
 RETURN QUERY SELECT c.id,c.public_protocol,c.category_label,c.response_due_at,c.resolution_due_at,c.replayed,a.client_protocol FROM anna_sd.ticket_aliases_v13 a WHERE a.ticket_id=c.id;
 ELSE SELECT * INTO c FROM anna_sd.scoped_create_ticket_v5(p_scope,p_unit,p_code,p_title,p_description,p_priority);
 RETURN QUERY SELECT c.id,c.public_protocol,c.category_label,c.response_due_at,c.resolution_due_at,false,a.client_protocol FROM anna_sd.ticket_aliases_v13 a WHERE a.ticket_id=c.id;END IF;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_create_ticket_v13(text,uuid,text,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_create_ticket_v13(text,uuid,text,text,text,text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.lifecycle_delivery_v13(p_scope text,p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE e jsonb;alias text;BEGIN
 e:=anna_sd.lifecycle_delivery_v11(p_scope,p_event);IF e IS NULL THEN RETURN NULL;END IF;
 SELECT a.client_protocol INTO alias FROM anna_sd.lifecycle_events_v11 x JOIN anna_sd.ticket_aliases_v13 a ON a.ticket_id=x.ticket_id WHERE x.id=p_event;
 RETURN jsonb_set(e,'{protocol}',to_jsonb(COALESCE(alias,e->>'protocol')));
END $$;
REVOKE ALL ON FUNCTION anna_sd.lifecycle_delivery_v13(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.lifecycle_delivery_v13(text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_notifications_v13(p_scope text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE d jsonb;rows jsonb;BEGIN
 d:=anna_sd.scoped_notifications_v5(p_scope);
 SELECT COALESCE(jsonb_agg(x.item||jsonb_build_object('client_protocol',a.client_protocol) ORDER BY ord),'[]'::jsonb) INTO rows
 FROM jsonb_array_elements(d->'items') WITH ORDINALITY x(item,ord) LEFT JOIN anna_sd.ticket_aliases_v13 a ON a.ticket_id=(x.item->>'ticket_id')::uuid;
 RETURN jsonb_set(d,'{items}',rows);
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_notifications_v13(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_notifications_v13(text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.email_manage_v13(p_scope text,p_admin boolean,p_open boolean DEFAULT NULL,p_progress boolean DEFAULT NULL,p_close boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE d jsonb;rows jsonb;BEGIN
 d:=anna_sd.email_manage_v11(p_scope,p_admin,p_open,p_progress,p_close);
 SELECT COALESCE(jsonb_agg(x.item||jsonb_build_object('client_protocol',a.client_protocol) ORDER BY ord),'[]'::jsonb) INTO rows
 FROM jsonb_array_elements(d->'recent') WITH ORDINALITY x(item,ord) LEFT JOIN anna_sd.tickets t ON t.public_protocol=x.item->>'public_protocol' AND t.unit_id::text=p_scope LEFT JOIN anna_sd.ticket_aliases_v13 a ON a.ticket_id=t.id;
 RETURN jsonb_set(d,'{recent}',rows);
END $$;
REVOKE ALL ON FUNCTION anna_sd.email_manage_v13(text,boolean,boolean,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.email_manage_v13(text,boolean,boolean,boolean,boolean) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_queue_v13(p_scope text,p_technical boolean,p_page integer,p_assignment text,p_status text,p_priority text,p_sla text,p_protocol text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;unit uuid;result jsonb;
BEGIN
 IF r IS NULL OR (p_technical AND r='requester') THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 OR p_assignment IS NULL OR p_assignment NOT IN ('all','available','mine') OR p_status IS NULL OR p_status NOT IN ('all','open','in_progress','pending','resolved','closed') OR p_priority IS NULL OR p_priority NOT IN ('all','low','normal','high') OR p_sla IS NULL OR p_sla NOT IN ('all','not_configured','pending','overdue','met','late') OR (NOT p_technical AND p_assignment<>'all') THEN RAISE EXCEPTION 'invalid filters' USING ERRCODE='22023';END IF;
 IF p_protocol IS NOT NULL AND p_protocol !~ '^[A-Z0-9_-]{1,80}$' THEN RAISE EXCEPTION 'invalid protocol' USING ERRCODE='22023'; END IF;
 IF p_scope<>'all' THEN unit:=p_scope::uuid;END IF;
 WITH scoped AS (
 SELECT t.id,t.public_protocol,alias.client_protocol,t.title,t.description,t.category_label,t.status,t.priority,t.created_at,t.unit_id,u.name unit_name,o.name tenant_name,
 COALESCE(a.technician_id=actor,false) assigned_to_me,a.ticket_id IS NOT NULL assigned,
 s.priority_at_open,s.response_due_at,s.resolution_due_at,s.first_response_at,s.resolved_at,s.reopen_count,
 CASE WHEN s.response_due_at IS NULL THEN 'not_configured' WHEN s.first_response_at IS NOT NULL THEN CASE WHEN s.first_response_at<=s.response_due_at THEN 'met' ELSE 'late' END WHEN now()>s.response_due_at THEN 'overdue' ELSE 'pending' END response_sla,
 CASE WHEN s.resolution_due_at IS NULL THEN 'not_configured' WHEN s.resolved_at IS NOT NULL THEN CASE WHEN s.resolved_at<=s.resolution_due_at THEN 'met' ELSE 'late' END WHEN now()>s.resolution_due_at THEN 'overdue' ELSE 'pending' END resolution_sla
 FROM anna_sd.tickets t LEFT JOIN anna_sd.ticket_aliases_v13 alias ON alias.ticket_id=t.id JOIN anna_sd.tenants o ON o.id=t.tenant_id LEFT JOIN anna_sd.units u ON u.id=t.unit_id AND u.tenant_id=t.tenant_id
 LEFT JOIN anna_sd.ticket_assignments a ON a.ticket_id=t.id AND a.tenant_id=t.tenant_id LEFT JOIN anna_sd.ticket_sla_v4 s ON s.ticket_id=t.id AND s.unit_id=t.unit_id
 WHERE (p_scope='all' AND r='master' OR t.unit_id=unit) AND (r<>'requester' OR t.requester_id=actor)
 AND (p_protocol IS NULL OR upper(t.public_protocol)=p_protocol OR alias.client_protocol=p_protocol)
 AND (p_status='all' OR t.status=p_status) AND (p_priority='all' OR t.priority=p_priority)
 AND (p_assignment='all' OR p_assignment='mine' AND a.technician_id=actor OR p_assignment='available' AND a.ticket_id IS NULL AND t.status NOT IN ('resolved','closed'))
 ), filtered AS MATERIALIZED (SELECT * FROM scoped WHERE p_sla='all' OR response_sla=p_sla OR resolution_sla=p_sla)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'page',p_page,'tickets',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT * FROM filtered ORDER BY created_at DESC,id LIMIT 50 OFFSET (p_page-1)::bigint*50) x),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_queue_v13(text,boolean,integer,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_queue_v13(text,boolean,integer,text,text,text,text,text) TO anna_sd_api_runtime;

CREATE FUNCTION anna_sd.scoped_report_v13(p_scope text,p_from date,p_to date,p_focus text,p_status text,p_priority text,p_page integer,p_limit integer,p_protocol text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;result jsonb;unit uuid;today date:=(now() AT TIME ZONE 'America/Fortaleza')::date;
BEGIN
 IF r IS NULL THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 IF p_focus IS NULL OR p_focus NOT IN ('all','active','high') OR p_status IS NULL OR p_status NOT IN ('all','open','in_progress','pending','resolved','closed') OR p_priority IS NULL OR p_priority NOT IN ('all','low','normal','high') OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 OR p_limit NOT IN (50,1000) OR p_limit IS NULL OR (p_limit=1000 AND p_page<>1) OR p_from>p_to THEN RAISE EXCEPTION 'invalid filters' USING ERRCODE='22023';END IF;
 IF p_protocol IS NOT NULL AND p_protocol !~ '^[A-Z0-9_-]{1,80}$' THEN RAISE EXCEPTION 'invalid protocol' USING ERRCODE='22023';END IF;
 IF p_scope<>'all' THEN unit:=p_scope::uuid;END IF;
 WITH rows AS MATERIALIZED (
 SELECT t.id,t.public_protocol,alias.client_protocol,t.title,t.category_label,t.status,t.priority,t.created_at,u.name unit_name,o.name tenant_name,
 s.response_due_at,s.resolution_due_at,s.first_response_at,s.resolved_at,
 CASE WHEN s.response_due_at IS NULL THEN 'not_configured' WHEN s.first_response_at IS NOT NULL THEN CASE WHEN s.first_response_at<=s.response_due_at THEN 'met' ELSE 'late' END WHEN now()>s.response_due_at THEN 'overdue' ELSE 'pending' END response_sla,
 CASE WHEN s.resolution_due_at IS NULL THEN 'not_configured' WHEN s.resolved_at IS NOT NULL THEN CASE WHEN s.resolved_at<=s.resolution_due_at THEN 'met' ELSE 'late' END WHEN now()>s.resolution_due_at THEN 'overdue' ELSE 'pending' END resolution_sla
 FROM anna_sd.tickets t LEFT JOIN anna_sd.ticket_aliases_v13 alias ON alias.ticket_id=t.id JOIN anna_sd.tenants o ON o.id=t.tenant_id LEFT JOIN anna_sd.units u ON u.id=t.unit_id AND u.tenant_id=t.tenant_id LEFT JOIN anna_sd.ticket_sla_v4 s ON s.ticket_id=t.id AND s.unit_id=t.unit_id
 WHERE (p_scope='all' AND r='master' OR t.unit_id=unit) AND (r<>'requester' OR t.requester_id=actor)
 AND (p_from IS NULL OR t.created_at>=p_from::timestamp AT TIME ZONE 'America/Fortaleza')
 AND (p_to IS NULL OR t.created_at<(p_to+1)::timestamp AT TIME ZONE 'America/Fortaleza')
 AND (p_focus='all' OR t.status NOT IN ('resolved','closed') AND (p_focus='active' OR t.priority='high'))
 AND (p_protocol IS NULL OR upper(t.public_protocol)=p_protocol OR alias.client_protocol=p_protocol)
 AND (p_status='all' OR t.status=p_status) AND (p_priority='all' OR t.priority=p_priority)
 ), summary AS (
 SELECT count(*) total,count(*) FILTER(WHERE priority='high' AND status NOT IN ('resolved','closed')) critical,
 round(avg(extract(epoch FROM first_response_at-created_at)/60) FILTER(WHERE first_response_at>=created_at),1) response_avg_minutes,
 round(avg(extract(epoch FROM resolved_at-created_at)/60) FILTER(WHERE resolved_at>=created_at),1) resolution_avg_minutes FROM rows
 )
 SELECT jsonb_build_object('total',summary.total,'critical',summary.critical,'response_avg_minutes',summary.response_avg_minutes,'resolution_avg_minutes',summary.resolution_avg_minutes,
 'status',COALESCE((SELECT jsonb_object_agg(k,n) FROM (SELECT status k,count(*) n FROM rows GROUP BY status) x),'{}'::jsonb),
 'priority',COALESCE((SELECT jsonb_object_agg(k,n) FROM (SELECT priority k,count(*) n FROM rows GROUP BY priority) x),'{}'::jsonb),
 'categories',COALESCE((SELECT jsonb_object_agg(k,n) FROM (SELECT COALESCE(NULLIF(btrim(category_label),''),'Sem categoria') k,count(*) n FROM rows GROUP BY 1) x),'{}'::jsonb),
 'response_sla',COALESCE((SELECT jsonb_object_agg(k,n) FROM (SELECT response_sla k,count(*) n FROM rows GROUP BY response_sla) x),'{}'::jsonb),
 'resolution_sla',COALESCE((SELECT jsonb_object_agg(k,n) FROM (SELECT resolution_sla k,count(*) n FROM rows GROUP BY resolution_sla) x),'{}'::jsonb),
 'week',COALESCE((SELECT jsonb_object_agg(k,n) FROM (SELECT (created_at AT TIME ZONE 'America/Fortaleza')::date k,count(*) n FROM rows WHERE created_at>=(today-6)::timestamp AT TIME ZONE 'America/Fortaleza' AND created_at<(today+1)::timestamp AT TIME ZONE 'America/Fortaleza' GROUP BY 1) x),'{}'::jsonb),
 'tickets',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT * FROM rows ORDER BY created_at DESC,id LIMIT p_limit OFFSET (p_page-1)::bigint*p_limit) x),'[]'::jsonb))
 INTO result FROM summary;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_report_v13(text,date,date,text,text,text,integer,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_report_v13(text,date,date,text,text,text,integer,integer,text) TO anna_sd_api_runtime;
