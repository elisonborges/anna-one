-- Provider delivery receipts and bounded manual retries; no message body/recipient persisted.
CREATE TABLE anna_sd.email_attempts_v16(
 event_id uuid NOT NULL REFERENCES anna_sd.lifecycle_events_v11(id),attempt_no int NOT NULL CHECK(attempt_no BETWEEN 1 AND 2),
 claimed_by uuid REFERENCES anna_sd.platform_users(id),
 provider_id uuid UNIQUE,recipient_hash text CHECK(recipient_hash ~ '^[0-9a-f]{64}$'),payload_hash text CHECK(payload_hash ~ '^[0-9a-f]{64}$'),
 outcome text NOT NULL CHECK(outcome IN ('pending','sending','accepted','failed','recipient_unavailable','not_configured','payload_changed')),
 provider_status text CHECK(provider_status IN ('sent','delivered','delivery_delayed','bounced','failed','complained','suppressed')),
 provider_at timestamptz,provider_source text,tries int NOT NULL DEFAULT 0 CHECK(tries BETWEEN 0 AND 3),
 last_attempt_at timestamptz NOT NULL DEFAULT now(),created_at timestamptz NOT NULL DEFAULT now(),
 require_new_recipient boolean NOT NULL DEFAULT false,
 PRIMARY KEY(event_id,attempt_no)
);
CREATE TABLE anna_sd.email_webhook_events_v16(
 webhook_id text PRIMARY KEY CHECK(length(webhook_id) BETWEEN 1 AND 200),event_id uuid NOT NULL,attempt_no int NOT NULL,
 status text NOT NULL CHECK(status IN ('sent','delivered','delivery_delayed','bounced','failed','complained','suppressed')),
 occurred_at timestamptz NOT NULL,received_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(event_id,attempt_no) REFERENCES anna_sd.email_attempts_v16(event_id,attempt_no)
);
ALTER TABLE anna_sd.email_attempts_v16 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.email_attempts_v16 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.email_webhook_events_v16 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.email_webhook_events_v16 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.email_attempts_v16,anna_sd.email_webhook_events_v16 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
-- All legacy accepted IDs remain known; only the six verified pilot IDs are marked delivered from the dashboard observation.
INSERT INTO anna_sd.email_attempts_v16(event_id,attempt_no,claimed_by,provider_id,outcome,provider_status,provider_source,tries,last_attempt_at)
 SELECT e.id,1,e.actor_id,e.provider_id,'accepted',
 CASE WHEN e.provider_id::text IN ('01a2a138-9e25-7721-bec2-38737f21b070','01a2a138-80ba-750b-8153-80e548e436fe','01a2a138-6674-7a86-87ac-e32fdd4d77a4','01a2a137-da19-7c58-ba52-f2657aceeb37','01a2a137-9da5-7271-af71-435ac997b27a','01a2a137-40c5-725d-996e-d8bf614cbdfe') THEN 'delivered' END,
 CASE WHEN e.provider_id::text IN ('01a2a138-9e25-7721-bec2-38737f21b070','01a2a138-80ba-750b-8153-80e548e436fe','01a2a138-6674-7a86-87ac-e32fdd4d77a4','01a2a137-da19-7c58-ba52-f2657aceeb37','01a2a137-9da5-7271-af71-435ac997b27a','01a2a137-40c5-725d-996e-d8bf614cbdfe') THEN 'dashboard_homologation' END,
 1,COALESCE(e.delivered_at,e.created_at) FROM anna_sd.lifecycle_events_v11 e WHERE e.email_status='sent' AND e.provider_id IS NOT NULL ON CONFLICT DO NOTHING;
CREATE FUNCTION anna_sd.lifecycle_delivery_v16(p_scope text,p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE d jsonb;BEGIN
 d:=anna_sd.lifecycle_delivery_v15(p_scope,p_event);IF d IS NULL THEN RETURN NULL;END IF;
 INSERT INTO anna_sd.email_attempts_v16(event_id,attempt_no,claimed_by,outcome) VALUES(p_event,1,NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid,'pending') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN d||jsonb_build_object('attempt',1);
END $$;
REVOKE ALL ON FUNCTION anna_sd.lifecycle_delivery_v16(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.lifecycle_delivery_v16(text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.email_retry_claim_v16(p_scope text,p_event uuid,p_admin boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE e anna_sd.lifecycle_events_v11%ROWTYPE; t anna_sd.tickets%ROWTYPE; d anna_sd.email_attempts_v16%ROWTYPE;s record; central uuid;test boolean;allowed boolean;next_attempt int;a uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;BEGIN
 SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);
 IF s.unit_id IS NULL OR s.role NOT IN ('master','manager','supervisor') OR s.role<>'master' AND p_admin IS DISTINCT FROM true THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO e FROM anna_sd.lifecycle_events_v11 WHERE id=p_event AND unit_id=s.unit_id;
 IF e.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 SELECT * INTO t FROM anna_sd.tickets WHERE id=e.ticket_id;
 SELECT COALESCE(m.is_test,false),COALESCE(m.allow_test_email,false) INTO test,allowed FROM (SELECT 1) src LEFT JOIN anna_sd.ticket_modes_v15 m ON m.ticket_id=t.id;
 IF (test AND NOT allowed) OR e.created_at<now()-interval '23 hours' OR EXISTS(SELECT 1 FROM anna_sd.lifecycle_events_v11 x WHERE x.ticket_id=t.id AND x.created_at>e.created_at) THEN RETURN NULL;END IF;
 SELECT CASE WHEN e.kind='created' THEN COALESCE(p.opening,true) WHEN e.kind IN ('resolved','closed') THEN COALESCE(p.closing,false) ELSE COALESCE(p.progress,false) END INTO allowed FROM (SELECT 1) src LEFT JOIN anna_sd.email_preferences_v11 p ON p.unit_id=e.unit_id;
 IF NOT allowed THEN RETURN NULL;END IF;
 SELECT central_user_id INTO central FROM anna_sd.portal_identity_links WHERE local_user_id=t.requester_id AND active;IF central IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO d FROM anna_sd.email_attempts_v16 WHERE event_id=e.id ORDER BY attempt_no DESC LIMIT 1 FOR UPDATE;
 IF d.event_id IS NULL OR d.last_attempt_at>now()-interval '30 seconds' OR d.provider_status IN ('delivered','delivery_delayed','sent','complained') THEN RETURN NULL;END IF;
 IF d.provider_status IN ('failed','bounced','suppressed') AND d.attempt_no=1 THEN
  next_attempt:=2;
  INSERT INTO anna_sd.email_attempts_v16(event_id,attempt_no,claimed_by,outcome,require_new_recipient) VALUES(e.id,2,a,'pending',d.provider_status IN ('bounced','suppressed'));
 ELSIF d.provider_id IS NULL AND d.tries<3 AND (d.outcome IN ('failed','recipient_unavailable','not_configured','payload_changed') OR (d.outcome IN ('pending','sending') AND d.last_attempt_at<now()-interval '2 minutes')) THEN
  next_attempt:=d.attempt_no;
  UPDATE anna_sd.email_attempts_v16 SET claimed_by=a,outcome='pending',last_attempt_at=now() WHERE event_id=e.id AND attempt_no=next_attempt;
 ELSE RETURN NULL;END IF;
 RETURN jsonb_build_object('id',e.id,'attempt',next_attempt,'kind',e.kind,'central_id',central,'institution_id',s.central_id,'protocol',COALESCE((SELECT alias.client_protocol FROM anna_sd.ticket_aliases_v13 alias WHERE alias.ticket_id=t.id),t.public_protocol),'message',e.public_message,'title',CASE WHEN e.kind='created' THEN t.title END,'category',CASE WHEN e.kind='created' THEN t.category_label END,'is_test',test,'branding',anna_sd.ticket_branding_v15(t.id));
END $$;
REVOKE ALL ON FUNCTION anna_sd.email_retry_claim_v16(text,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.email_retry_claim_v16(text,uuid,boolean) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.email_attempt_prepare_v16(p_scope text,p_event uuid,p_attempt int,p_recipient text,p_payload text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE d anna_sd.email_attempts_v16%ROWTYPE;e anna_sd.lifecycle_events_v11%ROWTYPE;previous text;BEGIN
 SELECT * INTO e FROM anna_sd.lifecycle_events_v11 WHERE id=p_event;
 IF e.id IS NULL THEN RETURN false;END IF;PERFORM anna_sd.require_scope_v3(p_scope,e.unit_id,CASE WHEN e.kind='created' THEN 'create' ELSE 'technical' END);
 SELECT * INTO d FROM anna_sd.email_attempts_v16 WHERE event_id=p_event AND attempt_no=p_attempt AND claimed_by=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid FOR UPDATE;
 IF d.event_id IS NULL OR d.outcome<>'pending' OR d.tries>=3 OR p_recipient IS NULL OR p_payload IS NULL OR p_recipient !~ '^[0-9a-f]{64}$' OR p_payload !~ '^[0-9a-f]{64}$' THEN RETURN false;END IF;
 IF d.require_new_recipient THEN SELECT recipient_hash INTO previous FROM anna_sd.email_attempts_v16 WHERE event_id=p_event AND attempt_no=1;END IF;
 IF (d.recipient_hash IS NOT NULL AND d.recipient_hash<>p_recipient) OR (d.payload_hash IS NOT NULL AND d.payload_hash<>p_payload) OR (d.require_new_recipient AND (previous IS NULL OR previous=p_recipient)) THEN
  UPDATE anna_sd.email_attempts_v16 SET outcome='payload_changed',last_attempt_at=now(),tries=tries+1 WHERE event_id=p_event AND attempt_no=p_attempt;RETURN false;END IF;
 UPDATE anna_sd.email_attempts_v16 SET outcome='sending',recipient_hash=p_recipient,payload_hash=p_payload,tries=tries+1,last_attempt_at=now() WHERE event_id=p_event AND attempt_no=p_attempt;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION anna_sd.email_attempt_prepare_v16(text,uuid,integer,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.email_attempt_prepare_v16(text,uuid,integer,text,text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.email_attempt_finish_v16(p_scope text,p_event uuid,p_attempt int,p_status text,p_provider uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE d anna_sd.email_attempts_v16%ROWTYPE;e anna_sd.lifecycle_events_v11%ROWTYPE;BEGIN
 SELECT * INTO e FROM anna_sd.lifecycle_events_v11 WHERE id=p_event;
 IF e.id IS NULL THEN RETURN;END IF;PERFORM anna_sd.require_scope_v3(p_scope,e.unit_id,CASE WHEN e.kind='created' THEN 'create' ELSE 'technical' END);
 SELECT * INTO d FROM anna_sd.email_attempts_v16 WHERE event_id=p_event AND attempt_no=p_attempt AND claimed_by=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid FOR UPDATE;
 IF d.event_id IS NULL OR d.outcome NOT IN ('pending','sending') OR p_status NOT IN ('sent','failed','recipient_unavailable','not_configured') THEN RETURN;END IF;
 IF d.provider_id IS NOT NULL AND p_provider IS NOT NULL AND d.provider_id<>p_provider THEN RETURN;END IF;
 UPDATE anna_sd.email_attempts_v16 SET outcome=CASE WHEN p_status='sent' OR d.provider_id IS NOT NULL THEN 'accepted' ELSE p_status END,provider_id=COALESCE(d.provider_id,p_provider),last_attempt_at=now() WHERE event_id=p_event AND attempt_no=p_attempt;
 UPDATE anna_sd.lifecycle_events_v11 SET email_status=CASE WHEN e.provider_id IS NOT NULL OR p_status='sent' OR d.provider_id IS NOT NULL THEN 'sent' ELSE p_status END,provider_id=COALESCE(e.provider_id,d.provider_id,p_provider),delivered_at=CASE WHEN e.provider_id IS NOT NULL THEN e.delivered_at WHEN p_status='sent' OR d.provider_id IS NOT NULL THEN now() END WHERE id=p_event;
END $$;
REVOKE ALL ON FUNCTION anna_sd.email_attempt_finish_v16(text,uuid,integer,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.email_attempt_finish_v16(text,uuid,integer,text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.email_webhook_v16(p_webhook text,p_provider uuid,p_status text,p_at timestamptz,p_event uuid,p_attempt int)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE d anna_sd.email_attempts_v16%ROWTYPE;BEGIN
 IF p_provider IS NULL OR p_at IS NULL OR p_status NOT IN ('sent','delivered','delivery_delayed','bounced','failed','complained','suppressed') OR p_webhook IS NULL OR length(p_webhook) NOT BETWEEN 1 AND 200 THEN RETURN false;END IF;
 SELECT * INTO d FROM anna_sd.email_attempts_v16 WHERE provider_id=p_provider FOR UPDATE;
 IF d.event_id IS NULL AND p_event IS NOT NULL AND p_attempt IN (1,2) THEN
  SELECT * INTO d FROM anna_sd.email_attempts_v16 WHERE event_id=p_event AND attempt_no=p_attempt AND provider_id IS NULL AND outcome IN ('sending','failed') FOR UPDATE;
 END IF;
 IF d.event_id IS NULL THEN RETURN false;END IF;
 INSERT INTO anna_sd.email_webhook_events_v16(webhook_id,event_id,attempt_no,status,occurred_at) VALUES(p_webhook,d.event_id,d.attempt_no,p_status,p_at) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN true;END IF;
 UPDATE anna_sd.email_attempts_v16 SET provider_id=p_provider,outcome=CASE WHEN outcome IN ('sending','failed') THEN 'accepted' ELSE outcome END,
 provider_status=CASE WHEN provider_status='complained' THEN provider_status WHEN p_status='complained' THEN p_status WHEN provider_status='delivered' THEN provider_status
 WHEN p_status='delivered' THEN p_status WHEN provider_status IN ('bounced','failed','suppressed') AND p_status IN ('sent','delivery_delayed') THEN provider_status
 WHEN provider_at IS NULL OR p_at>=provider_at THEN p_status ELSE provider_status END,
 provider_at=GREATEST(COALESCE(provider_at,p_at),p_at),provider_source='verified_webhook' WHERE event_id=d.event_id AND attempt_no=d.attempt_no;
 UPDATE anna_sd.lifecycle_events_v11 SET provider_id=COALESCE(provider_id,p_provider),email_status='sent',delivered_at=COALESCE(delivered_at,now()) WHERE id=d.event_id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION anna_sd.email_webhook_v16(text,uuid,text,timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.email_webhook_v16(text,uuid,text,timestamptz,uuid,integer) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.email_manage_v16(p_scope text,p_admin boolean,p_open boolean DEFAULT NULL,p_progress boolean DEFAULT NULL,p_close boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE d jsonb;recent jsonb;BEGIN
 d:=anna_sd.email_manage_v15(p_scope,p_admin,p_open,p_progress,p_close);
 SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC),'[]'::jsonb) INTO recent FROM (
 SELECT e.id,t.public_protocol,alias.client_protocol,e.kind,e.email_status,e.created_at,COALESCE(a.provider_status,a.outcome,e.email_status) delivery_status,a.provider_source,COALESCE(a.tries,0) tries,a.attempt_no,COALESCE(m.is_test,false) is_test,
 COALESCE(e.created_at>now()-interval '23 hours' AND (NOT COALESCE(m.is_test,false) OR m.allow_test_email) AND a.last_attempt_at<now()-interval '30 seconds' AND NOT EXISTS(SELECT 1 FROM anna_sd.lifecycle_events_v11 n WHERE n.ticket_id=e.ticket_id AND n.created_at>e.created_at) AND
 ((a.provider_status IN ('failed','bounced','suppressed') AND a.attempt_no=1) OR (a.provider_id IS NULL AND a.tries<3 AND (a.outcome IN ('failed','recipient_unavailable','not_configured','payload_changed') OR (a.outcome IN ('pending','sending') AND a.last_attempt_at<now()-interval '2 minutes')))),false) can_retry
 FROM anna_sd.lifecycle_events_v11 e JOIN anna_sd.tickets t ON t.id=e.ticket_id LEFT JOIN anna_sd.ticket_aliases_v13 alias ON alias.ticket_id=t.id LEFT JOIN anna_sd.ticket_modes_v15 m ON m.ticket_id=t.id
 LEFT JOIN LATERAL (SELECT * FROM anna_sd.email_attempts_v16 x WHERE x.event_id=e.id ORDER BY x.attempt_no DESC LIMIT 1) a ON true
 WHERE e.unit_id::text=p_scope ORDER BY e.created_at DESC LIMIT 20)x;
 RETURN jsonb_set(d,'{recent}',recent);
END $$;
REVOKE ALL ON FUNCTION anna_sd.email_manage_v16(text,boolean,boolean,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.email_manage_v16(text,boolean,boolean,boolean,boolean) TO anna_sd_api_runtime;
