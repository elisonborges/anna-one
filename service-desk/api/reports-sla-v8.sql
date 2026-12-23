-- Complete scoped reporting and optional, deduplicated in-app SLA alerts.
CREATE TABLE anna_sd.sla_alert_settings_v8(unit_id uuid PRIMARY KEY REFERENCES anna_sd.units(id),enabled boolean NOT NULL DEFAULT false,warning_minutes integer NOT NULL CHECK(warning_minutes BETWEEN 1 AND 1440),updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE anna_sd.sla_alert_events_v8(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),unit_id uuid NOT NULL REFERENCES anna_sd.units(id),actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),before_value jsonb,after_value jsonb NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE anna_sd.sla_alert_dedupe_v8(ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id),recipient_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),kind text NOT NULL,deadline timestamptz NOT NULL,PRIMARY KEY(ticket_id,recipient_id,kind,deadline));
ALTER TABLE anna_sd.sla_alert_settings_v8 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.sla_alert_settings_v8 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.sla_alert_events_v8 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.sla_alert_events_v8 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.sla_alert_dedupe_v8 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.sla_alert_dedupe_v8 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.sla_alert_settings_v8,anna_sd.sla_alert_events_v8,anna_sd.sla_alert_dedupe_v8 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
CREATE INDEX sd_report_unit_date_v8 ON anna_sd.tickets(unit_id,created_at DESC,id);
CREATE FUNCTION anna_sd.scoped_report_v8(p_scope text,p_from date,p_to date,p_focus text,p_status text,p_priority text,p_page integer,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;result jsonb;unit uuid;today date:=(now() AT TIME ZONE 'America/Fortaleza')::date;
BEGIN
 IF r IS NULL THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 IF p_focus IS NULL OR p_focus NOT IN ('all','active','high') OR p_status IS NULL OR p_status NOT IN ('all','open','in_progress','pending','resolved','closed') OR p_priority IS NULL OR p_priority NOT IN ('all','low','normal','high') OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 OR p_limit NOT IN (50,1000) OR p_limit IS NULL OR (p_limit=1000 AND p_page<>1) OR p_from>p_to THEN RAISE EXCEPTION 'invalid filters' USING ERRCODE='22023';END IF;
 IF p_scope<>'all' THEN unit:=p_scope::uuid;END IF;
 WITH rows AS MATERIALIZED (
 SELECT t.id,t.public_protocol,t.title,t.category_label,t.status,t.priority,t.created_at,u.name unit_name,o.name tenant_name,
 s.response_due_at,s.resolution_due_at,s.first_response_at,s.resolved_at,
 CASE WHEN s.response_due_at IS NULL THEN 'not_configured' WHEN s.first_response_at IS NOT NULL THEN CASE WHEN s.first_response_at<=s.response_due_at THEN 'met' ELSE 'late' END WHEN now()>s.response_due_at THEN 'overdue' ELSE 'pending' END response_sla,
 CASE WHEN s.resolution_due_at IS NULL THEN 'not_configured' WHEN s.resolved_at IS NOT NULL THEN CASE WHEN s.resolved_at<=s.resolution_due_at THEN 'met' ELSE 'late' END WHEN now()>s.resolution_due_at THEN 'overdue' ELSE 'pending' END resolution_sla
 FROM anna_sd.tickets t JOIN anna_sd.tenants o ON o.id=t.tenant_id LEFT JOIN anna_sd.units u ON u.id=t.unit_id AND u.tenant_id=t.tenant_id LEFT JOIN anna_sd.ticket_sla_v4 s ON s.ticket_id=t.id AND s.unit_id=t.unit_id
 WHERE (p_scope='all' AND r='master' OR t.unit_id=unit) AND (r<>'requester' OR t.requester_id=actor)
 AND (p_from IS NULL OR t.created_at>=p_from::timestamp AT TIME ZONE 'America/Fortaleza')
 AND (p_to IS NULL OR t.created_at<(p_to+1)::timestamp AT TIME ZONE 'America/Fortaleza')
 AND (p_focus='all' OR t.status NOT IN ('resolved','closed') AND (p_focus='active' OR t.priority='high'))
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
REVOKE ALL ON FUNCTION anna_sd.scoped_report_v8(text,date,date,text,text,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_report_v8(text,date,date,text,text,text,integer,integer) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_alert_settings_v8(p_scope text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record;BEGIN SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);IF s.unit_id IS NULL THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;RETURN jsonb_build_object('enabled',COALESCE((SELECT x.enabled FROM anna_sd.sla_alert_settings_v8 x WHERE x.unit_id=s.unit_id),false),'warning_minutes',COALESCE((SELECT x.warning_minutes FROM anna_sd.sla_alert_settings_v8 x WHERE x.unit_id=s.unit_id),30));END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_alert_settings_v8(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_alert_settings_v8(text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_save_alert_settings_v8(p_scope text,p_admin boolean,p_enabled boolean,p_minutes integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record;before_value jsonb;after_value jsonb;BEGIN SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);
 IF s.unit_id IS NULL OR s.role NOT IN ('master','manager','supervisor') OR (s.role<>'master' AND p_admin IS DISTINCT FROM true) THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 IF p_enabled IS NULL OR p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 1440 THEN RAISE EXCEPTION 'invalid settings' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('sd-sla-alert:'||s.unit_id::text,0));
 before_value:=anna_sd.scoped_alert_settings_v8(p_scope);after_value:=jsonb_build_object('enabled',p_enabled,'warning_minutes',p_minutes);IF before_value=after_value THEN RETURN;END IF;
 INSERT INTO anna_sd.sla_alert_settings_v8(unit_id,enabled,warning_minutes) VALUES(s.unit_id,p_enabled,p_minutes) ON CONFLICT(unit_id) DO UPDATE SET enabled=excluded.enabled,warning_minutes=excluded.warning_minutes,updated_at=now();
 INSERT INTO anna_sd.sla_alert_events_v8(unit_id,actor_id,before_value,after_value) VALUES(s.unit_id,NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid,before_value,after_value);
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_save_alert_settings_v8(text,boolean,boolean,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_save_alert_settings_v8(text,boolean,boolean,integer) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_generate_sla_alerts_v8(p_scope text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;mins integer;inserted integer;
BEGIN
 IF r IS NULL THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 IF p_scope='all' OR r='requester' THEN RETURN 0;END IF;
 SELECT warning_minutes INTO mins FROM anna_sd.sla_alert_settings_v8 WHERE unit_id::text=p_scope AND enabled;IF mins IS NULL THEN RETURN 0;END IF;
 WITH candidates AS (
 SELECT t.id,t.unit_id,'sla_'||d.kind||CASE WHEN d.deadline<now() THEN '_overdue' ELSE '_warning' END kind,d.deadline
 FROM anna_sd.tickets t JOIN anna_sd.ticket_sla_v4 s ON s.ticket_id=t.id AND s.unit_id=t.unit_id
 CROSS JOIN LATERAL (VALUES ('response',s.response_due_at,s.first_response_at),('resolution',s.resolution_due_at,s.resolved_at)) d(kind,deadline,finished)
 WHERE t.unit_id::text=p_scope AND t.status NOT IN ('resolved','closed') AND d.finished IS NULL AND d.deadline<=now()+make_interval(mins=>mins)
 AND (r IN ('master','manager','supervisor') OR EXISTS(SELECT 1 FROM anna_sd.ticket_assignments a WHERE a.ticket_id=t.id AND a.tenant_id=t.tenant_id AND a.technician_id=actor))
 AND NOT EXISTS(SELECT 1 FROM anna_sd.sla_alert_dedupe_v8 a WHERE a.ticket_id=t.id AND a.recipient_id=actor AND a.kind='sla_'||d.kind||CASE WHEN d.deadline<now() THEN '_overdue' ELSE '_warning' END AND a.deadline=d.deadline)
 ORDER BY d.deadline,t.id,d.kind LIMIT 100
 ), inserted_keys AS (
 INSERT INTO anna_sd.sla_alert_dedupe_v8(ticket_id,recipient_id,kind,deadline) SELECT id,actor,kind,deadline FROM candidates ON CONFLICT DO NOTHING RETURNING ticket_id,kind,deadline
 )
 INSERT INTO anna_sd.notifications_v5(unit_id,ticket_id,recipient_id,kind,message)
 SELECT c.unit_id,c.id,actor,c.kind,CASE c.kind WHEN 'sla_response_warning' THEN 'Prazo de resposta próximo do vencimento.' WHEN 'sla_response_overdue' THEN 'Prazo de resposta vencido.' WHEN 'sla_resolution_warning' THEN 'Prazo de solução próximo do vencimento.' ELSE 'Prazo de solução vencido.' END
 FROM candidates c JOIN inserted_keys k ON k.ticket_id=c.id AND k.kind=c.kind AND k.deadline=c.deadline;
 GET DIAGNOSTICS inserted=ROW_COUNT;RETURN inserted;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_generate_sla_alerts_v8(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_generate_sla_alerts_v8(text) TO anna_sd_api_runtime;
