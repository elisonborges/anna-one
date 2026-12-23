-- Read-only projection for email links: exact protocol and current Portal scope, no internal notes.
CREATE FUNCTION anna_sd.scoped_ticket_view_v14(p_protocol text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t record; a uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid; master boolean:=COALESCE(anna_sd.scope_role_v3('all')='master',false);BEGIN
 IF a IS NULL OR p_protocol IS NULL OR p_protocol !~ '^[A-Z0-9_-]{1,80}$' THEN RETURN NULL;END IF;
 SELECT x.id,x.unit_id,x.title,x.description,x.status,x.category_label,x.created_at,u.name unit_name,o.name tenant_name,COALESCE(alias.client_protocol,x.public_protocol) protocol
 INTO t FROM anna_sd.tickets x JOIN anna_sd.tenants o ON o.id=x.tenant_id LEFT JOIN anna_sd.units u ON u.id=x.unit_id AND u.tenant_id=x.tenant_id LEFT JOIN anna_sd.ticket_aliases_v13 alias ON alias.ticket_id=x.id
 WHERE (alias.client_protocol=p_protocol OR upper(x.public_protocol)=p_protocol)
 AND (master OR EXISTS(SELECT 1 FROM anna_sd.scope_options_v3() s WHERE s.unit_id=x.unit_id AND (s.role<>'requester' OR x.requester_id=a)))
 LIMIT 1;
 IF t.id IS NULL THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('protocol',t.protocol,'unit_id',t.unit_id,'title',t.title,'description',t.description,'status',t.status,'category',t.category_label,'created_at',t.created_at,'unit_name',t.unit_name,'tenant_name',t.tenant_name,
 'events',COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC) FROM (SELECT kind,public_message,created_at FROM anna_sd.lifecycle_events_v11 WHERE ticket_id=t.id ORDER BY created_at DESC LIMIT 100)e),'[]'::jsonb),
 'replies',COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC) FROM (SELECT message,created_at FROM anna_sd.requester_replies_v12 WHERE ticket_id=t.id ORDER BY created_at DESC LIMIT 100)r),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_ticket_view_v14(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_ticket_view_v14(text) TO anna_sd_api_runtime;
