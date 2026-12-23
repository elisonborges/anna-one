-- Additive: requester can answer a pending request through the authenticated Portal.
CREATE TABLE anna_sd.requester_replies_v12 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id),
 unit_id uuid NOT NULL REFERENCES anna_sd.units(id),
 requester_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),
 request_key uuid NOT NULL,
 message text NOT NULL CHECK(length(btrim(message)) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(ticket_id,request_key)
);
CREATE INDEX sd_requester_replies_ticket_v12 ON anna_sd.requester_replies_v12(ticket_id,created_at DESC);
ALTER TABLE anna_sd.requester_replies_v12 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.requester_replies_v12 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.requester_replies_v12 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
CREATE FUNCTION anna_sd.lifecycle_view_v12(p_scope text,p_ticket uuid,p_score int DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE; base jsonb; BEGIN
 -- Reuse v11 exact scope, visibility and rating checks.
 base:=anna_sd.lifecycle_view_v11(p_scope,p_ticket,p_score);
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket;
 RETURN base||jsonb_build_object('can_reply', t.status IN ('open','in_progress','pending') AND t.requester_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid,
 'replies',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (SELECT id,message,created_at FROM anna_sd.requester_replies_v12 WHERE ticket_id=t.id ORDER BY created_at DESC LIMIT 100) x),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION anna_sd.lifecycle_view_v12(text,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.lifecycle_view_v12(text,uuid,integer) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.requester_reply_v12(p_scope text,p_ticket uuid,p_key uuid,p_message text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE; a uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid; existing anna_sd.requester_replies_v12%ROWTYPE; assigned uuid; BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket FOR UPDATE;
 IF t.id IS NULL OR t.requester_id IS DISTINCT FROM a THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 PERFORM anna_sd.require_scope_v3(p_scope,t.unit_id,'create');
 IF p_key IS NULL OR p_message IS NULL OR length(btrim(p_message)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'invalid reply' USING ERRCODE='22023';END IF;
 SELECT * INTO existing FROM anna_sd.requester_replies_v12 WHERE ticket_id=t.id AND request_key=p_key;
 IF existing.id IS NOT NULL THEN
  IF existing.message<>btrim(p_message) THEN RAISE EXCEPTION 'request key conflict' USING ERRCODE='23505';END IF;
  RETURN anna_sd.lifecycle_view_v12(p_scope,p_ticket,NULL)||jsonb_build_object('replayed',true);
 END IF;
 IF t.status NOT IN ('open','in_progress','pending') THEN RAISE EXCEPTION 'ticket not active' USING ERRCODE='22023';END IF;
 IF (SELECT count(*) FROM anna_sd.requester_replies_v12 WHERE ticket_id=t.id AND created_at>now()-interval '24 hours')>=20 THEN RAISE EXCEPTION 'reply limit' USING ERRCODE='22023';END IF;
 INSERT INTO anna_sd.requester_replies_v12(ticket_id,unit_id,requester_id,request_key,message) VALUES(t.id,t.unit_id,a,p_key,btrim(p_message));
 SELECT technician_id INTO assigned FROM anna_sd.ticket_assignments WHERE ticket_id=t.id;
 IF assigned IS NOT NULL AND assigned<>a THEN INSERT INTO anna_sd.notifications_v5(unit_id,ticket_id,recipient_id,kind,message) VALUES(t.unit_id,t.id,assigned,'requester_reply','O solicitante enviou uma informação complementar.');END IF;
 RETURN anna_sd.lifecycle_view_v12(p_scope,p_ticket,NULL)||jsonb_build_object('replayed',false);
END $$;
REVOKE ALL ON FUNCTION anna_sd.requester_reply_v12(text,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.requester_reply_v12(text,uuid,uuid,text) TO anna_sd_api_runtime;
