-- Additive: public lifecycle history, unit preferences, delivery audit and satisfaction.
CREATE TABLE anna_sd.email_preferences_v11 (
 unit_id uuid PRIMARY KEY REFERENCES anna_sd.units(id),
 opening boolean NOT NULL DEFAULT true, progress boolean NOT NULL DEFAULT false, closing boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid NOT NULL REFERENCES anna_sd.platform_users(id)
);
CREATE TABLE anna_sd.lifecycle_events_v11 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id),
 unit_id uuid NOT NULL REFERENCES anna_sd.units(id), actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),
 kind text NOT NULL CHECK(kind IN ('created','assigned','open','in_progress','pending','resolved','closed')),
 public_message text NOT NULL DEFAULT '' CHECK(length(public_message)<=1000),
 email_status text NOT NULL CHECK(email_status IN ('waiting','disabled','sent','failed','recipient_unavailable','not_configured')),
 provider_id uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), delivered_at timestamptz
);
CREATE UNIQUE INDEX sd_lifecycle_opening_v11 ON anna_sd.lifecycle_events_v11(ticket_id) WHERE kind='created';
CREATE INDEX sd_lifecycle_ticket_v11 ON anna_sd.lifecycle_events_v11(ticket_id,created_at DESC);
CREATE INDEX sd_lifecycle_unit_v11 ON anna_sd.lifecycle_events_v11(unit_id,created_at DESC);
CREATE TABLE anna_sd.ticket_ratings_v11 (
 event_id uuid PRIMARY KEY REFERENCES anna_sd.lifecycle_events_v11(id),
 ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id), score int NOT NULL CHECK(score BETWEEN 1 AND 5), created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE anna_sd.email_preferences_v11 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.email_preferences_v11 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.lifecycle_events_v11 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.lifecycle_events_v11 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_ratings_v11 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_ratings_v11 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.email_preferences_v11,anna_sd.lifecycle_events_v11,anna_sd.ticket_ratings_v11 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
CREATE FUNCTION anna_sd.email_manage_v11(p_scope text,p_admin boolean,p_open boolean DEFAULT NULL,p_progress boolean DEFAULT NULL,p_close boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record; result jsonb; BEGIN
 SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);
 IF s.unit_id IS NULL OR s.role NOT IN ('master','manager','supervisor') OR (s.role<>'master' AND p_admin IS DISTINCT FROM true) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 IF p_open IS NOT NULL AND p_progress IS NOT NULL AND p_close IS NOT NULL THEN
 INSERT INTO anna_sd.email_preferences_v11(unit_id,opening,progress,closing,updated_by) VALUES(s.unit_id,p_open,p_progress,p_close,NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid)
 ON CONFLICT(unit_id) DO UPDATE SET opening=excluded.opening,progress=excluded.progress,closing=excluded.closing,updated_at=now(),updated_by=excluded.updated_by;
 END IF;
 SELECT jsonb_build_object('opening',COALESCE(p.opening,true),'progress',COALESCE(p.progress,false),'closing',COALESCE(p.closing,false),
 'recent',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (SELECT t.public_protocol,e.kind,e.email_status,e.created_at FROM anna_sd.lifecycle_events_v11 e JOIN anna_sd.tickets t ON t.id=e.ticket_id WHERE e.unit_id=s.unit_id ORDER BY e.created_at DESC LIMIT 20) x),'[]'::jsonb),
 'ratings', (SELECT jsonb_build_object('count',count(*),'average',round(avg(r.score),2)) FROM anna_sd.ticket_ratings_v11 r JOIN anna_sd.lifecycle_events_v11 e ON e.id=r.event_id WHERE e.unit_id=s.unit_id))
 INTO result FROM (SELECT 1) a LEFT JOIN anna_sd.email_preferences_v11 p ON p.unit_id=s.unit_id;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION anna_sd.email_manage_v11(text,boolean,boolean,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.email_manage_v11(text,boolean,boolean,boolean,boolean) TO anna_sd_api_runtime;
-- Private helper: one immutable record per meaningful transition; never includes internal notes or recipient address.
CREATE FUNCTION anna_sd.lifecycle_record_v11(p_ticket uuid,p_kind text,p_message text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE; enabled boolean; e uuid; BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket;
 SELECT CASE WHEN p_kind='created' THEN COALESCE(p.opening,true) WHEN p_kind IN ('resolved','closed') THEN COALESCE(p.closing,false) ELSE COALESCE(p.progress,false) END
 INTO enabled FROM (SELECT 1) a LEFT JOIN anna_sd.email_preferences_v11 p ON p.unit_id=t.unit_id;
 INSERT INTO anna_sd.lifecycle_events_v11(ticket_id,unit_id,actor_id,kind,public_message,email_status)
 VALUES(t.id,t.unit_id,NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid,p_kind,COALESCE(p_message,''),CASE WHEN enabled THEN 'waiting' ELSE 'disabled' END)
 ON CONFLICT DO NOTHING RETURNING id INTO e;RETURN e;
END $$;
REVOKE ALL ON FUNCTION anna_sd.lifecycle_record_v11(uuid,text,text) FROM PUBLIC;
CREATE FUNCTION anna_sd.lifecycle_opening_v11(p_scope text,p_ticket uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE; BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket AND requester_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid FOR UPDATE;
 IF t.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;PERFORM anna_sd.require_scope_v3(p_scope,t.unit_id,'create');
 -- Only newly created ticket in this transaction; historical records never retroactively trigger email.
 IF t.created_at < transaction_timestamp() THEN RETURN NULL;END IF;
 RETURN anna_sd.lifecycle_record_v11(t.id,'created','');
END $$;
REVOKE ALL ON FUNCTION anna_sd.lifecycle_opening_v11(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.lifecycle_opening_v11(text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_technical_update_v11(p_scope text,p_ticket uuid,p_action text,p_value text,p_note text,p_public text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE; before_assignee uuid; after_assignee uuid; after_status text; kind text; BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket FOR UPDATE;
 IF t.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;PERFORM anna_sd.require_scope_v3(p_scope,t.unit_id,'technical');
 IF length(COALESCE(p_public,''))>1000 OR (COALESCE(p_public,'')<>'' AND NOT (p_action='status' AND p_value IN ('pending','resolved'))) THEN RAISE EXCEPTION 'invalid public message' USING ERRCODE='22023';END IF;
 SELECT technician_id INTO before_assignee FROM anna_sd.ticket_assignments WHERE ticket_id=t.id;
 PERFORM anna_sd.scoped_technical_update_v5(p_scope,p_ticket,p_action,p_value,p_note);
 SELECT status INTO after_status FROM anna_sd.tickets WHERE id=t.id;
 SELECT technician_id INTO after_assignee FROM anna_sd.ticket_assignments WHERE ticket_id=t.id;
 IF after_status IS DISTINCT FROM t.status THEN kind:=after_status;
 ELSIF after_assignee IS DISTINCT FROM before_assignee AND after_assignee IS NOT NULL THEN kind:='assigned'; END IF;
 IF kind IS NULL THEN RETURN NULL;END IF;
 RETURN anna_sd.lifecycle_record_v11(t.id,kind,CASE WHEN kind IN ('pending','resolved') THEN btrim(COALESCE(p_public,'')) ELSE '' END);
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_technical_update_v11(text,uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_technical_update_v11(text,uuid,text,text,text,text) TO anna_sd_api_runtime;
-- A single initiating actor may claim its own newly recorded event; never arbitrary recipient or replay.
CREATE FUNCTION anna_sd.lifecycle_delivery_v11(p_scope text,p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE e anna_sd.lifecycle_events_v11%ROWTYPE; t anna_sd.tickets%ROWTYPE; s record; central uuid; enabled boolean; BEGIN
 SELECT * INTO e FROM anna_sd.lifecycle_events_v11 WHERE id=p_event AND actor_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid FOR UPDATE;
 IF e.id IS NULL THEN RETURN NULL; END IF;
 PERFORM anna_sd.require_scope_v3(p_scope,e.unit_id,CASE WHEN e.kind='created' THEN 'create' ELSE 'technical' END);
 IF e.email_status<>'waiting' OR e.created_at<now()-interval '10 minutes' THEN RETURN NULL;END IF;
 SELECT CASE WHEN e.kind='created' THEN COALESCE(p.opening,true) WHEN e.kind IN ('resolved','closed') THEN COALESCE(p.closing,false) ELSE COALESCE(p.progress,false) END INTO enabled FROM (SELECT 1) a LEFT JOIN anna_sd.email_preferences_v11 p ON p.unit_id=e.unit_id;
 IF NOT enabled THEN UPDATE anna_sd.lifecycle_events_v11 SET email_status='disabled' WHERE id=e.id;RETURN NULL;END IF;
 SELECT * INTO t FROM anna_sd.tickets WHERE id=e.ticket_id;
 SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);
 SELECT central_user_id INTO central FROM anna_sd.portal_identity_links WHERE local_user_id=t.requester_id AND active;
 IF central IS NULL THEN UPDATE anna_sd.lifecycle_events_v11 SET email_status='recipient_unavailable' WHERE id=e.id;RETURN NULL;END IF;
 -- Claim before leaving transaction. Failure remains visible; no automatic repeat or uncertain double-send.
 UPDATE anna_sd.lifecycle_events_v11 SET email_status='failed' WHERE id=e.id;
 RETURN jsonb_build_object('id',e.id,'kind',e.kind,'central_id',central,'institution_id',s.central_id,'protocol',t.public_protocol,'message',e.public_message,'title',CASE WHEN e.kind='created' THEN t.title END,'category',CASE WHEN e.kind='created' THEN t.category_label END);
END $$;
REVOKE ALL ON FUNCTION anna_sd.lifecycle_delivery_v11(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.lifecycle_delivery_v11(text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.lifecycle_delivery_result_v11(p_scope text,p_event uuid,p_status text,p_provider uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE e anna_sd.lifecycle_events_v11%ROWTYPE; BEGIN
 SELECT * INTO e FROM anna_sd.lifecycle_events_v11 WHERE id=p_event AND actor_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid FOR UPDATE;
 IF e.id IS NULL OR e.email_status<>'failed' THEN RETURN;END IF;
 PERFORM anna_sd.require_scope_v3(p_scope,e.unit_id,CASE WHEN e.kind='created' THEN 'create' ELSE 'technical' END);
 IF p_status NOT IN ('sent','failed','recipient_unavailable','not_configured') THEN RAISE EXCEPTION 'invalid outcome' USING ERRCODE='22023'; END IF;
 UPDATE anna_sd.lifecycle_events_v11 SET email_status=p_status,provider_id=CASE WHEN p_status='sent' THEN p_provider END,delivered_at=CASE WHEN p_status='sent' THEN now() END WHERE id=e.id;
END $$;
REVOKE ALL ON FUNCTION anna_sd.lifecycle_delivery_result_v11(text,uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.lifecycle_delivery_result_v11(text,uuid,text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.lifecycle_view_v11(p_scope text,p_ticket uuid,p_score int DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE; a uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid; r text; closed_event uuid; rating int; BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket FOR UPDATE;
 IF t.id IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;r:=anna_sd.require_scope_v3(p_scope,t.unit_id,'create');
 IF r='requester' AND t.requester_id<>a THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 IF t.status='closed' THEN SELECT id INTO closed_event FROM anna_sd.lifecycle_events_v11 WHERE ticket_id=t.id AND kind='closed' ORDER BY created_at DESC,id DESC LIMIT 1;END IF;
 IF p_score IS NOT NULL THEN
 IF t.requester_id<>a OR closed_event IS NULL OR p_score NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'rating forbidden' USING ERRCODE='42501';END IF;
 INSERT INTO anna_sd.ticket_ratings_v11(event_id,ticket_id,score) VALUES(closed_event,t.id,p_score) ON CONFLICT DO NOTHING;
 END IF;
 SELECT score INTO rating FROM anna_sd.ticket_ratings_v11 WHERE event_id=closed_event;
 RETURN jsonb_build_object('events',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (SELECT kind,public_message,created_at FROM anna_sd.lifecycle_events_v11 WHERE ticket_id=t.id ORDER BY created_at DESC LIMIT 100) x),'[]'::jsonb),'rating',rating,'can_rate',t.requester_id=a AND closed_event IS NOT NULL AND rating IS NULL);
END $$;
REVOKE ALL ON FUNCTION anna_sd.lifecycle_view_v11(text,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.lifecycle_view_v11(text,uuid,integer) TO anna_sd_api_runtime;
