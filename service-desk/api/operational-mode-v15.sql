-- Classifications are additive, audited and never inferred from a future title.
CREATE TABLE anna_sd.ticket_modes_v15(
 ticket_id uuid PRIMARY KEY REFERENCES anna_sd.tickets(id),
 is_test boolean NOT NULL,allow_test_email boolean NOT NULL DEFAULT false,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 updated_by uuid REFERENCES anna_sd.platform_users(id),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(is_test OR NOT allow_test_email)
);
CREATE TABLE anna_sd.ticket_mode_audit_v15(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id),actor_id uuid REFERENCES anna_sd.platform_users(id),
 before_test boolean,after_test boolean NOT NULL,allow_test_email boolean NOT NULL,reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE anna_sd.ticket_modes_v15 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_modes_v15 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_mode_audit_v15 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_mode_audit_v15 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.ticket_modes_v15,anna_sd.ticket_mode_audit_v15 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
-- Explicit six previously verified fictional records, matched by both immutable IDs and protocols.
WITH known(id,protocol) AS (VALUES
 ('12d31507-2473-44c9-9be4-d5d7ac8886b2'::uuid,'TESTLAB-HD-2026-00000001'),
 ('d189e055-cf5b-435d-87f1-2be9b03fec6e'::uuid,'TESTB-HD-2026-00000001'),
 ('784a4c64-df73-4119-ad7f-103883af94a8'::uuid,'TESTLAB-HD-2026-00000003'),
 ('427c9abb-ca00-4452-a911-fe231edebbc3'::uuid,'TESTLAB-HD-2026-00000004'),
 ('4508add8-2315-4c41-bf12-823abba835f1'::uuid,'SD-2A17B9445D32426AB73D8-HD-2026-00000001'),
 ('1226710a-f4b0-4402-8407-7e2a22d7e4bb'::uuid,'SD-2A17B9445D32426AB73D8-HD-2026-00000002')
), inserted AS (
 INSERT INTO anna_sd.ticket_modes_v15(ticket_id,is_test,allow_test_email,reason)
 SELECT t.id,true,false,'Homologação fictícia confirmada anteriormente (migração de classificação).' FROM anna_sd.tickets t JOIN known k ON k.id=t.id AND k.protocol=t.public_protocol ON CONFLICT DO NOTHING RETURNING ticket_id,reason
) INSERT INTO anna_sd.ticket_mode_audit_v15(ticket_id,after_test,allow_test_email,reason) SELECT ticket_id,true,false,reason FROM inserted;
CREATE FUNCTION anna_sd.ticket_mode_set_v15(p_scope text,p_ticket uuid,p_admin boolean,p_test boolean,p_email boolean,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE;s record;prior anna_sd.ticket_modes_v15%ROWTYPE;a uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket FOR UPDATE;
 SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);
 IF t.id IS NULL OR s.unit_id IS NULL OR t.unit_id<>s.unit_id OR s.role NOT IN ('master','manager','supervisor') OR (s.role<>'master' AND p_admin IS DISTINCT FROM true) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 IF p_test IS NULL OR p_email IS NULL OR (p_email AND NOT p_test) OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'invalid mode' USING ERRCODE='22023';END IF;
 -- Only the current requester may receive email from a newly designated test; no real recipient is dragged into a test.
 IF p_test AND p_email AND t.requester_id<>a THEN RAISE EXCEPTION 'test recipient forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO prior FROM anna_sd.ticket_modes_v15 WHERE ticket_id=t.id;
 IF COALESCE(prior.is_test,false)=p_test AND COALESCE(prior.allow_test_email,false)=p_email THEN RETURN;END IF;
 INSERT INTO anna_sd.ticket_modes_v15(ticket_id,is_test,allow_test_email,reason,updated_by) VALUES(t.id,p_test,p_email,btrim(p_reason),a)
 ON CONFLICT(ticket_id) DO UPDATE SET is_test=excluded.is_test,allow_test_email=excluded.allow_test_email,reason=excluded.reason,updated_by=excluded.updated_by,updated_at=now();
 INSERT INTO anna_sd.ticket_mode_audit_v15(ticket_id,actor_id,before_test,after_test,allow_test_email,reason) VALUES(t.id,a,COALESCE(prior.is_test,false),p_test,p_email,btrim(p_reason));
END $$;
REVOKE ALL ON FUNCTION anna_sd.ticket_mode_set_v15(text,uuid,boolean,boolean,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.ticket_mode_set_v15(text,uuid,boolean,boolean,boolean,text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_create_ticket_v15(p_scope text,p_unit uuid,p_code text,p_title text,p_description text,p_priority text,p_key uuid,p_admin boolean,p_test boolean,p_email boolean)
RETURNS TABLE(id uuid,public_protocol text,category_label text,response_due_at timestamptz,resolution_due_at timestamptz,replayed boolean,client_protocol text,is_test boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE c record; s record;BEGIN
 IF p_test IS NULL OR p_email IS NULL OR p_email AND NOT p_test THEN RAISE EXCEPTION 'invalid mode' USING ERRCODE='22023';END IF;
 IF p_test THEN SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);IF s.unit_id IS NULL OR s.unit_id<>p_unit OR s.role NOT IN ('master','manager','supervisor') OR s.role<>'master' AND p_admin IS DISTINCT FROM true THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;END IF;
 SELECT * INTO c FROM anna_sd.scoped_create_ticket_v13(p_scope,p_unit,p_code,p_title,p_description,p_priority,p_key);
 IF c.replayed AND EXISTS(SELECT 1 FROM (SELECT 1) z LEFT JOIN anna_sd.ticket_modes_v15 m ON m.ticket_id=c.id WHERE COALESCE(m.is_test,false) IS DISTINCT FROM p_test OR COALESCE(m.allow_test_email,false) IS DISTINCT FROM p_email) THEN RAISE EXCEPTION 'request mode conflict' USING ERRCODE='23505';END IF;
 IF NOT c.replayed AND p_test THEN PERFORM anna_sd.ticket_mode_set_v15(p_scope,c.id,p_admin,true,p_email,'Chamado de homologação explicitamente selecionado na abertura.');END IF;
 RETURN QUERY SELECT c.id,c.public_protocol,c.category_label,c.response_due_at,c.resolution_due_at,c.replayed,c.client_protocol,COALESCE(m.is_test,false) FROM (SELECT 1) a LEFT JOIN anna_sd.ticket_modes_v15 m ON m.ticket_id=c.id;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_create_ticket_v15(text,uuid,text,text,text,text,uuid,boolean,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_create_ticket_v15(text,uuid,text,text,text,text,uuid,boolean,boolean,boolean) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.ticket_branding_v15(p_ticket uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ SELECT jsonb_build_object(
 'clientName',COALESCE(NULLIF(btrim(b.display_name),''),o.name),
 'supportEmail',COALESCE(b.contact_email,''),'supportPhone',COALESCE(b.contact_phone,''),
 'signature',COALESCE(NULLIF(btrim(b.signature),''),'Equipe AnnA Service Desk'),
 'logoUrl',CASE WHEN b.logo_url ~ '^https://anna-one.onrender.com/api/v1/branding-logo/[0-9a-f-]{36}$' AND l.public_id IS NOT NULL THEN 'https://anna-service-desk-api.elisonborg.workers.dev/api/v1/branding-logo/'||l.public_id::text ELSE COALESCE(b.logo_url,'') END)
 FROM anna_sd.tickets t JOIN anna_sd.tenants o ON o.id=t.tenant_id LEFT JOIN anna_sd.tenant_email_branding b ON b.tenant_id=t.tenant_id LEFT JOIN anna_sd.tenant_branding_logos l ON l.tenant_id=t.tenant_id WHERE t.id=p_ticket $$;
REVOKE ALL ON FUNCTION anna_sd.ticket_branding_v15(uuid) FROM PUBLIC;
CREATE FUNCTION anna_sd.lifecycle_delivery_v15(p_scope text,p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE d jsonb;e record;BEGIN
 d:=anna_sd.lifecycle_delivery_v13(p_scope,p_event);IF d IS NULL THEN RETURN NULL;END IF;
 SELECT x.ticket_id,COALESCE(m.is_test,false) is_test,COALESCE(m.allow_test_email,false) allow_test_email INTO e FROM anna_sd.lifecycle_events_v11 x LEFT JOIN anna_sd.ticket_modes_v15 m ON m.ticket_id=x.ticket_id WHERE x.id=p_event;
 IF e.is_test AND NOT e.allow_test_email THEN UPDATE anna_sd.lifecycle_events_v11 SET email_status='disabled' WHERE id=p_event;RETURN NULL;END IF;
 RETURN d||jsonb_build_object('is_test',e.is_test,'branding',anna_sd.ticket_branding_v15(e.ticket_id));
END $$;
REVOKE ALL ON FUNCTION anna_sd.lifecycle_delivery_v15(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.lifecycle_delivery_v15(text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.email_manage_v15(p_scope text,p_admin boolean,p_open boolean DEFAULT NULL,p_progress boolean DEFAULT NULL,p_close boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE d jsonb;ratings jsonb;test_ratings jsonb;BEGIN
 d:=anna_sd.email_manage_v13(p_scope,p_admin,p_open,p_progress,p_close);
 SELECT jsonb_build_object('count',count(*) FILTER(WHERE NOT COALESCE(m.is_test,false)),'average',round(avg(r.score) FILTER(WHERE NOT COALESCE(m.is_test,false)),2)),
 jsonb_build_object('count',count(*) FILTER(WHERE COALESCE(m.is_test,false)),'average',round(avg(r.score) FILTER(WHERE COALESCE(m.is_test,false)),2))
 INTO ratings,test_ratings FROM anna_sd.ticket_ratings_v11 r JOIN anna_sd.lifecycle_events_v11 e ON e.id=r.event_id LEFT JOIN anna_sd.ticket_modes_v15 m ON m.ticket_id=r.ticket_id WHERE e.unit_id::text=p_scope;
 RETURN d||jsonb_build_object('ratings',ratings,'test_ratings',test_ratings);
END $$;
REVOKE ALL ON FUNCTION anna_sd.email_manage_v15(text,boolean,boolean,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.email_manage_v15(text,boolean,boolean,boolean,boolean) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_queue_v15(p_scope text,p_technical boolean,p_page integer,p_assignment text,p_status text,p_priority text,p_sla text,p_protocol text,p_mode text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;unit uuid;result jsonb;
BEGIN
 IF r IS NULL OR (p_technical AND r='requester') THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 OR p_assignment IS NULL OR p_assignment NOT IN ('all','available','mine') OR p_status IS NULL OR p_status NOT IN ('all','open','in_progress','pending','resolved','closed') OR p_priority IS NULL OR p_priority NOT IN ('all','low','normal','high') OR p_sla IS NULL OR p_sla NOT IN ('all','not_configured','pending','overdue','met','late') OR (NOT p_technical AND p_assignment<>'all') THEN RAISE EXCEPTION 'invalid filters' USING ERRCODE='22023';END IF;
 IF p_mode IS NULL OR p_mode NOT IN ('all','real','test') THEN RAISE EXCEPTION 'invalid mode' USING ERRCODE='22023';END IF;
 IF p_protocol IS NOT NULL AND p_protocol !~ '^[A-Z0-9_-]{1,80}$' THEN RAISE EXCEPTION 'invalid protocol' USING ERRCODE='22023'; END IF;
 IF p_scope<>'all' THEN unit:=p_scope::uuid;END IF;
 WITH scoped AS (
 SELECT t.id,t.public_protocol,alias.client_protocol,COALESCE(m.is_test,false) is_test,t.title,t.description,t.category_label,t.status,t.priority,t.created_at,t.unit_id,u.name unit_name,o.name tenant_name,
 COALESCE(a.technician_id=actor,false) assigned_to_me,a.ticket_id IS NOT NULL assigned,
 s.priority_at_open,s.response_due_at,s.resolution_due_at,s.first_response_at,s.resolved_at,s.reopen_count,
 CASE WHEN s.response_due_at IS NULL THEN 'not_configured' WHEN s.first_response_at IS NOT NULL THEN CASE WHEN s.first_response_at<=s.response_due_at THEN 'met' ELSE 'late' END WHEN now()>s.response_due_at THEN 'overdue' ELSE 'pending' END response_sla,
 CASE WHEN s.resolution_due_at IS NULL THEN 'not_configured' WHEN s.resolved_at IS NOT NULL THEN CASE WHEN s.resolved_at<=s.resolution_due_at THEN 'met' ELSE 'late' END WHEN now()>s.resolution_due_at THEN 'overdue' ELSE 'pending' END resolution_sla
 FROM anna_sd.tickets t LEFT JOIN anna_sd.ticket_modes_v15 m ON m.ticket_id=t.id LEFT JOIN anna_sd.ticket_aliases_v13 alias ON alias.ticket_id=t.id JOIN anna_sd.tenants o ON o.id=t.tenant_id LEFT JOIN anna_sd.units u ON u.id=t.unit_id AND u.tenant_id=t.tenant_id
 LEFT JOIN anna_sd.ticket_assignments a ON a.ticket_id=t.id AND a.tenant_id=t.tenant_id LEFT JOIN anna_sd.ticket_sla_v4 s ON s.ticket_id=t.id AND s.unit_id=t.unit_id
 WHERE (p_scope='all' AND r='master' OR t.unit_id=unit) AND (r<>'requester' OR t.requester_id=actor)
 AND (p_mode='all' OR COALESCE(m.is_test,false)=(p_mode='test'))
 AND (p_protocol IS NULL OR upper(t.public_protocol)=p_protocol OR alias.client_protocol=p_protocol)
 AND (p_status='all' OR t.status=p_status) AND (p_priority='all' OR t.priority=p_priority)
 AND (p_assignment='all' OR p_assignment='mine' AND a.technician_id=actor OR p_assignment='available' AND a.ticket_id IS NULL AND t.status NOT IN ('resolved','closed'))
 ), filtered AS MATERIALIZED (SELECT * FROM scoped WHERE p_sla='all' OR response_sla=p_sla OR resolution_sla=p_sla)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'page',p_page,'tickets',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT * FROM filtered ORDER BY created_at DESC,id LIMIT 50 OFFSET (p_page-1)::bigint*50) x),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_queue_v15(text,boolean,integer,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_queue_v15(text,boolean,integer,text,text,text,text,text,text) TO anna_sd_api_runtime;


CREATE FUNCTION anna_sd.scoped_report_v15(p_scope text,p_from date,p_to date,p_focus text,p_status text,p_priority text,p_page integer,p_limit integer,p_protocol text,p_mode text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;result jsonb;unit uuid;today date:=(now() AT TIME ZONE 'America/Fortaleza')::date;
BEGIN
 IF r IS NULL THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 IF p_focus IS NULL OR p_focus NOT IN ('all','active','high') OR p_status IS NULL OR p_status NOT IN ('all','open','in_progress','pending','resolved','closed') OR p_priority IS NULL OR p_priority NOT IN ('all','low','normal','high') OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 OR p_limit NOT IN (50,1000) OR p_limit IS NULL OR (p_limit=1000 AND p_page<>1) OR p_from>p_to THEN RAISE EXCEPTION 'invalid filters' USING ERRCODE='22023';END IF;
 IF p_mode IS NULL OR p_mode NOT IN ('all','real','test') THEN RAISE EXCEPTION 'invalid mode' USING ERRCODE='22023';END IF;
 IF p_protocol IS NOT NULL AND p_protocol !~ '^[A-Z0-9_-]{1,80}$' THEN RAISE EXCEPTION 'invalid protocol' USING ERRCODE='22023';END IF;
 IF p_scope<>'all' THEN unit:=p_scope::uuid;END IF;
 WITH rows AS MATERIALIZED (
 SELECT t.id,t.public_protocol,alias.client_protocol,COALESCE(m.is_test,false) is_test,t.title,t.category_label,t.status,t.priority,t.created_at,u.name unit_name,o.name tenant_name,
 s.response_due_at,s.resolution_due_at,s.first_response_at,s.resolved_at,
 CASE WHEN s.response_due_at IS NULL THEN 'not_configured' WHEN s.first_response_at IS NOT NULL THEN CASE WHEN s.first_response_at<=s.response_due_at THEN 'met' ELSE 'late' END WHEN now()>s.response_due_at THEN 'overdue' ELSE 'pending' END response_sla,
 CASE WHEN s.resolution_due_at IS NULL THEN 'not_configured' WHEN s.resolved_at IS NOT NULL THEN CASE WHEN s.resolved_at<=s.resolution_due_at THEN 'met' ELSE 'late' END WHEN now()>s.resolution_due_at THEN 'overdue' ELSE 'pending' END resolution_sla
 FROM anna_sd.tickets t LEFT JOIN anna_sd.ticket_modes_v15 m ON m.ticket_id=t.id LEFT JOIN anna_sd.ticket_aliases_v13 alias ON alias.ticket_id=t.id JOIN anna_sd.tenants o ON o.id=t.tenant_id LEFT JOIN anna_sd.units u ON u.id=t.unit_id AND u.tenant_id=t.tenant_id LEFT JOIN anna_sd.ticket_sla_v4 s ON s.ticket_id=t.id AND s.unit_id=t.unit_id
 WHERE (p_scope='all' AND r='master' OR t.unit_id=unit) AND (r<>'requester' OR t.requester_id=actor)
 AND (p_from IS NULL OR t.created_at>=p_from::timestamp AT TIME ZONE 'America/Fortaleza')
 AND (p_to IS NULL OR t.created_at<(p_to+1)::timestamp AT TIME ZONE 'America/Fortaleza')
 AND (p_focus='all' OR t.status NOT IN ('resolved','closed') AND (p_focus='active' OR t.priority='high'))
 AND (p_mode='all' OR COALESCE(m.is_test,false)=(p_mode='test'))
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
REVOKE ALL ON FUNCTION anna_sd.scoped_report_v15(text,date,date,text,text,text,integer,integer,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_report_v15(text,date,date,text,text,text,integer,integer,text,text) TO anna_sd_api_runtime;

CREATE FUNCTION anna_sd.scoped_generate_sla_alerts_v15(p_scope text)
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
 WHERE t.unit_id::text=p_scope AND NOT EXISTS(SELECT 1 FROM anna_sd.ticket_modes_v15 m WHERE m.ticket_id=t.id AND m.is_test) AND t.status NOT IN ('resolved','closed') AND d.finished IS NULL AND d.deadline<=now()+make_interval(mins=>mins)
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
REVOKE ALL ON FUNCTION anna_sd.scoped_generate_sla_alerts_v15(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_generate_sla_alerts_v15(text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.read_public_branding_logo_v15(p_id uuid)
RETURNS TABLE(mime_type text,image_base64 text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ SELECT l.mime_type,encode(l.image_bytes,'base64') FROM anna_sd.tenant_branding_logos l JOIN anna_sd.tenants t ON t.id=l.tenant_id AND t.active WHERE l.public_id=p_id AND l.mime_type IN ('image/png','image/jpeg') AND octet_length(l.image_bytes)<=1048576 $$;
REVOKE ALL ON FUNCTION anna_sd.read_public_branding_logo_v15(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.read_public_branding_logo_v15(uuid) TO anna_sd_api_runtime;

-- Only operational records are exported to the existing read-only Business contract.
CREATE FUNCTION anna_sd.business_tickets_v15(p_org uuid,p_ticket uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record;actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;
BEGIN
 SELECT l.unit_id,l.tenant_id,anna_sd.scope_role_v3(l.unit_id::text) role INTO s FROM anna_sd.portal_active_units_v2 l WHERE l.central_institution_id=p_org;
 IF s.unit_id IS NULL OR s.role IS NULL OR s.role NOT IN ('master','manager','supervisor') THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('membership',jsonb_build_object('id',actor,'institution_id',p_org),'tickets',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (SELECT t.id,t.public_protocol ticket_number,t.status,t.priority,t.created_at FROM anna_sd.tickets t WHERE NOT EXISTS(SELECT 1 FROM anna_sd.ticket_modes_v15 m WHERE m.ticket_id=t.id AND m.is_test) AND t.tenant_id=s.tenant_id AND t.unit_id=s.unit_id AND (p_ticket IS NULL OR t.id=p_ticket) ORDER BY t.created_at DESC,t.id LIMIT 100)x),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION anna_sd.business_tickets_v15(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.business_tickets_v15(uuid,uuid) TO anna_sd_api_runtime;

CREATE FUNCTION anna_sd.scoped_ticket_view_v15(p_protocol text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE d jsonb;test boolean;BEGIN
 d:=anna_sd.scoped_ticket_view_v14(p_protocol);IF d IS NULL THEN RETURN NULL;END IF;
 SELECT COALESCE(m.is_test,false) INTO test FROM anna_sd.ticket_aliases_v13 a LEFT JOIN anna_sd.ticket_modes_v15 m ON m.ticket_id=a.ticket_id WHERE a.client_protocol=d->>'protocol';
 RETURN d||jsonb_build_object('is_test',COALESCE(test,false));
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_ticket_view_v15(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_ticket_view_v15(text) TO anna_sd_api_runtime;
