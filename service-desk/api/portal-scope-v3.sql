-- v0.14.0: one explicitly selected operational unit; Master can view all historical records.
CREATE FUNCTION anna_sd.scope_options_v3()
RETURNS TABLE(unit_id uuid,tenant_id uuid,name text,tenant_name text,role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$
 WITH actor AS (SELECT NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid id),
 perms AS (SELECT l.unit_id,l.tenant_id,u.name,t.name tenant_name,
 CASE WHEN EXISTS(SELECT 1 FROM anna_sd.platform_admins p WHERE p.user_id=a.id AND p.active) THEN 'master'
 ELSE (SELECT m.role FROM anna_sd.memberships m JOIN anna_sd.portal_managed_memberships pm ON pm.membership_id=m.id
 WHERE m.user_id=a.id AND m.status='active' AND m.unit_id=l.unit_id AND m.tenant_id=l.tenant_id AND pm.central_institution_id=l.central_institution_id
 ORDER BY CASE m.role WHEN 'manager' THEN 1 WHEN 'supervisor' THEN 2 WHEN 'technician' THEN 3 WHEN 'requester' THEN 4 ELSE 5 END LIMIT 1) END role
 FROM anna_sd.portal_active_units_v2 l JOIN anna_sd.units u ON u.id=l.unit_id AND u.tenant_id=l.tenant_id JOIN anna_sd.tenants t ON t.id=l.tenant_id CROSS JOIN actor a
 WHERE anna_sd.actor_tenant_allowed_v1(l.tenant_id,a.id))
 SELECT p.unit_id,p.tenant_id,p.name,p.tenant_name,p.role FROM perms p WHERE p.role IN ('master','manager','supervisor','technician','requester') ORDER BY p.tenant_name,p.name,p.unit_id
$$;
REVOKE ALL ON FUNCTION anna_sd.scope_options_v3() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scope_options_v3() TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scope_role_v3(p_scope text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ SELECT CASE WHEN p_scope='all' AND EXISTS(SELECT 1 FROM anna_sd.platform_admins p WHERE p.user_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid AND p.active) THEN 'master' ELSE (SELECT s.role FROM anna_sd.scope_options_v3() s WHERE s.unit_id::text=p_scope) END $$;
REVOKE ALL ON FUNCTION anna_sd.scope_role_v3(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scope_role_v3(text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_tickets_v3(p_scope text,p_technical boolean DEFAULT false)
RETURNS TABLE(id uuid,public_protocol text,title text,description text,category_label text,status text,priority text,created_at timestamptz,unit_id uuid,unit_name text,tenant_name text,assigned_to_me boolean,assigned boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope); actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;
BEGIN
 IF r IS NULL OR (p_technical AND r='requester') THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT t.id,t.public_protocol,t.title,t.description,t.category_label,t.status,t.priority,t.created_at,t.unit_id,u.name,org.name,COALESCE(a.technician_id=actor,false),a.ticket_id IS NOT NULL
 FROM anna_sd.tickets t JOIN anna_sd.tenants org ON org.id=t.tenant_id LEFT JOIN anna_sd.units u ON u.id=t.unit_id AND u.tenant_id=t.tenant_id LEFT JOIN anna_sd.ticket_assignments a ON a.ticket_id=t.id AND a.tenant_id=t.tenant_id
 WHERE (p_scope='all' AND r='master' OR t.unit_id::text=p_scope) AND (r<>'requester' OR t.requester_id=actor)
 ORDER BY t.created_at DESC,t.id LIMIT CASE WHEN p_technical THEN 100 ELSE 50 END;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_tickets_v3(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_tickets_v3(text,boolean) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_history_v3(p_scope text,p_ticket uuid)
RETURNS TABLE(kind text,note text,created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);
BEGIN
 IF r IS NULL OR r='requester' OR NOT EXISTS(SELECT 1 FROM anna_sd.tickets t WHERE t.id=p_ticket AND (p_scope='all' AND r='master' OR t.unit_id::text=p_scope)) THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT e.kind,e.note,e.created_at FROM anna_sd.ticket_events e JOIN anna_sd.tickets t ON t.id=e.ticket_id AND t.tenant_id=e.tenant_id WHERE t.id=p_ticket ORDER BY e.created_at DESC LIMIT 100;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_history_v3(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_history_v3(text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_members_v3(p_scope text)
RETURNS TABLE(membership_id uuid,tenant_id uuid,unit_id uuid,user_id uuid,email text,role text,status text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);
BEGIN
 IF r IS NULL OR r NOT IN ('manager','supervisor','master') OR p_scope='all' THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT m.id,m.tenant_id,m.unit_id,m.user_id,l.central_email,m.role,m.status FROM anna_sd.memberships m
 JOIN anna_sd.portal_managed_memberships pm ON pm.membership_id=m.id JOIN anna_sd.portal_active_units_v2 u ON u.central_institution_id=pm.central_institution_id AND u.unit_id=m.unit_id AND u.tenant_id=m.tenant_id
 JOIN anna_sd.portal_identity_links l ON l.local_user_id=m.user_id AND l.active WHERE m.unit_id::text=p_scope AND m.role IN ('requester','technician','supervisor','manager') AND m.status='active' AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id) ORDER BY l.central_email,m.role;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_members_v3(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_members_v3(text) TO anna_sd_api_runtime;
-- Global Master is intentionally read-only until a specific operational unit is selected.
CREATE FUNCTION anna_sd.require_scope_v3(p_scope text,p_unit uuid,p_kind text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE r text:=anna_sd.scope_role_v3(p_scope);
BEGIN
 IF r IS NULL OR p_scope='all' OR p_unit IS NULL OR p_unit::text<>p_scope OR (p_kind='technical' AND r='requester') THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501'; END IF;
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION anna_sd.require_scope_v3(text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.require_scope_v3(text,uuid,text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_branding_tenant_v3(p_scope text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ SELECT s.tenant_id FROM anna_sd.scope_options_v3() s JOIN anna_sd.portal_active_units_v2 l ON l.unit_id=s.unit_id WHERE s.unit_id::text=p_scope AND s.role IN ('manager','master') AND l.parent_central_id IS NULL $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_branding_tenant_v3(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_branding_tenant_v3(text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_technical_update_v3(p_scope text,p_ticket uuid, p_action text, p_value text, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'anna_sd'
 SET row_security TO 'on'
AS $function$ DECLARE actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid; t anna_sd.tickets%ROWTYPE; elevated boolean; assigned_user uuid; event_note text; scoped_role text; BEGIN SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket FOR UPDATE; IF NOT FOUND OR actor IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF; scoped_role:=anna_sd.require_scope_v3(p_scope,t.unit_id,'technical'); elevated:=scoped_role IN ('master','manager','supervisor'); SELECT technician_id INTO assigned_user FROM anna_sd.ticket_assignments WHERE ticket_id=t.id; IF t.status='closed' AND NOT (elevated AND p_action='status' AND p_value='open' AND length(btrim(coalesce(p_note,'')))>0) THEN RAISE EXCEPTION 'closed ticket' USING ERRCODE='22023'; END IF; IF p_action='assign' THEN IF NOT elevated OR t.status IN ('resolved','closed') OR p_value IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF; IF NOT EXISTS(SELECT 1 FROM anna_sd.memberships m WHERE m.tenant_id=t.tenant_id AND m.user_id=p_value::uuid AND m.status='active' AND m.role IN ('technician','supervisor') AND m.unit_id=t.unit_id AND EXISTS(SELECT 1 FROM anna_sd.portal_managed_memberships pm JOIN anna_sd.portal_active_units_v2 u ON u.central_institution_id=pm.central_institution_id AND u.unit_id=m.unit_id WHERE pm.membership_id=m.id) AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id)) THEN RAISE EXCEPTION 'invalid technician' USING ERRCODE='22023'; END IF; INSERT INTO anna_sd.ticket_assignments(ticket_id,tenant_id,technician_id) VALUES(t.id,t.tenant_id,p_value::uuid) ON CONFLICT(ticket_id) DO UPDATE SET technician_id=excluded.technician_id,assigned_at=now(); event_note:='Atribuição: '||coalesce(assigned_user::text,'sem técnico')||' -> '||p_value; ELSIF p_action='claim' THEN IF scoped_role='master' OR t.status IN ('resolved','closed') OR (assigned_user IS NOT NULL AND assigned_user<>actor) THEN RAISE EXCEPTION 'unavailable' USING ERRCODE='22023'; END IF; INSERT INTO anna_sd.ticket_assignments(ticket_id,tenant_id,technician_id) VALUES(t.id,t.tenant_id,actor) ON CONFLICT(ticket_id) DO NOTHING; UPDATE anna_sd.tickets SET status='in_progress' WHERE id=t.id AND status='open'; event_note:='Atendimento assumido'; ELSIF p_action IN ('status','priority','note') THEN IF NOT elevated AND assigned_user IS DISTINCT FROM actor THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF; IF p_action='status' THEN IF (p_value='closed' AND (NOT elevated OR t.status<>'resolved')) OR (t.status='resolved' AND NOT (p_value='closed' OR (elevated AND p_value='open' AND length(btrim(coalesce(p_note,'')))>0))) OR p_value IS NULL OR p_value NOT IN ('open','in_progress','pending','resolved','closed') OR (p_value='resolved' AND length(btrim(coalesce(p_note,'')))=0) THEN RAISE EXCEPTION 'invalid status or solution' USING ERRCODE='22023'; END IF; UPDATE anna_sd.tickets SET status=p_value WHERE id=t.id; event_note:=t.status||' -> '||p_value||' | '||coalesce(p_note,''); ELSIF p_action='priority' THEN IF p_value IS NULL OR p_value NOT IN ('low','normal','high') THEN RAISE EXCEPTION 'invalid priority' USING ERRCODE='22023'; END IF; UPDATE anna_sd.tickets SET priority=p_value WHERE id=t.id; event_note:=t.priority||' -> '||p_value; ELSE event_note:=btrim(coalesce(p_note,'')); IF event_note='' THEN RAISE EXCEPTION 'empty note' USING ERRCODE='22023'; END IF; END IF; ELSE RAISE EXCEPTION 'invalid action' USING ERRCODE='22023'; END IF; IF length(event_note)>5500 THEN RAISE EXCEPTION 'note too long' USING ERRCODE='22023'; END IF; INSERT INTO anna_sd.ticket_events(tenant_id,ticket_id,actor_id,kind,note,visibility) VALUES(t.tenant_id,t.id,actor,p_action,event_note,'internal'); END $function$
;

REVOKE ALL ON FUNCTION anna_sd.scoped_technical_update_v3(text,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_technical_update_v3(text,uuid,text,text,text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_create_ticket_v3(p_scope text,p_unit_id uuid,p_category_code text,p_category_label text,p_title text,p_description text,p_priority text)
RETURNS TABLE(id uuid,public_protocol text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE v_actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid; v_tenant uuid; v_code text; v_year int; v_seq bigint; v_id uuid; v_protocol text;
BEGIN
 PERFORM anna_sd.require_scope_v3(p_scope,p_unit_id,'create');
 IF length(btrim(coalesce(p_title,''))) NOT BETWEEN 3 AND 200 OR length(btrim(coalesce(p_description,''))) NOT BETWEEN 1 AND 5000 OR p_category_code !~ '^[A-Z0-9_-]{2,20}$' OR length(btrim(coalesce(p_category_label,''))) NOT BETWEEN 2 AND 100 OR p_priority NOT IN ('low','normal','high') THEN RAISE EXCEPTION 'invalid ticket fields' USING ERRCODE='22023'; END IF;
 SELECT u.tenant_id,t.code INTO v_tenant,v_code FROM anna_sd.units u JOIN anna_sd.tenants t ON t.id=u.tenant_id WHERE u.id=p_unit_id;
 v_year:=extract(year from now() AT TIME ZONE 'America/Fortaleza')::int;
 INSERT INTO anna_sd.protocol_counters(tenant_id,year,last_sequence) VALUES(v_tenant,v_year,1) ON CONFLICT(tenant_id,year) DO UPDATE SET last_sequence=anna_sd.protocol_counters.last_sequence+1 RETURNING last_sequence INTO v_seq;
 v_protocol:=v_code||'-HD-'||v_year::text||'-'||lpad(v_seq::text,8,'0');
 INSERT INTO anna_sd.tickets(tenant_id,requester_id,unit_id,category_code,category_label,protocol_year,protocol_sequence,public_protocol,title,description,priority) VALUES(v_tenant,v_actor,p_unit_id,p_category_code,btrim(p_category_label),v_year,v_seq,v_protocol,btrim(p_title),btrim(p_description),p_priority) RETURNING anna_sd.tickets.id INTO v_id;
 RETURN QUERY SELECT v_id,v_protocol;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_create_ticket_v3(text,uuid,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_create_ticket_v3(text,uuid,text,text,text,text,text) TO anna_sd_api_runtime;
-- Verify the current central authorization before assigning to another operator.
CREATE FUNCTION anna_sd.scoped_assignee_v3(p_scope text,p_assignee uuid)
RETURNS TABLE(central_id uuid,central_institution_id uuid,role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ SELECT l.central_user_id,pm.central_institution_id,m.role FROM anna_sd.memberships m JOIN anna_sd.portal_managed_memberships pm ON pm.membership_id=m.id JOIN anna_sd.portal_active_units_v2 u ON u.central_institution_id=pm.central_institution_id AND u.unit_id=m.unit_id JOIN anna_sd.portal_identity_links l ON l.local_user_id=m.user_id AND l.active WHERE anna_sd.scope_role_v3(p_scope) IN ('manager','supervisor','master') AND m.unit_id::text=p_scope AND m.user_id=p_assignee AND m.status='active' AND m.role IN ('technician','supervisor') AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id) $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_assignee_v3(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_assignee_v3(text,uuid) TO anna_sd_api_runtime;

CREATE FUNCTION anna_sd.scoped_save_branding_logo_v3(p_scope text, p_tenant uuid, p_mime text, p_image bytea)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'anna_sd'
 SET row_security TO 'on'
AS $function$ DECLARE v_id uuid; BEGIN IF anna_sd.scoped_branding_tenant_v3(p_scope) IS DISTINCT FROM p_tenant OR p_tenant IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF; IF p_mime NOT IN ('image/png','image/jpeg') OR octet_length(p_image)>1048576 OR octet_length(p_image)<32 OR (p_mime='image/png' AND substring(p_image from 1 for 8)<>decode('89504e470d0a1a0a','hex')) OR (p_mime='image/jpeg' AND substring(p_image from 1 for 3)<>decode('ffd8ff','hex')) THEN RAISE EXCEPTION 'invalid_image' USING ERRCODE='22023'; END IF; INSERT INTO anna_sd.tenant_branding_logos(tenant_id,mime_type,image_bytes) VALUES(p_tenant,p_mime,p_image) ON CONFLICT(tenant_id) DO UPDATE SET public_id=gen_random_uuid(),mime_type=excluded.mime_type,image_bytes=excluded.image_bytes,updated_at=now() RETURNING public_id INTO v_id; RETURN v_id; END $function$
;
REVOKE ALL ON FUNCTION anna_sd.scoped_save_branding_logo_v3(text,uuid,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_save_branding_logo_v3(text,uuid,text,bytea) TO anna_sd_api_runtime;

CREATE FUNCTION anna_sd.scoped_set_branding_v3(p_scope text, p_tenant uuid, p_name text, p_logo text, p_signature text, p_email text, p_phone text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'anna_sd'
 SET row_security TO 'on'
AS $function$ BEGIN IF anna_sd.scoped_branding_tenant_v3(p_scope) IS DISTINCT FROM p_tenant OR p_tenant IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF; IF length(trim(coalesce(p_name,'')))>120 OR length(coalesce(p_signature,''))>200 OR length(coalesce(p_logo,''))>500 OR length(coalesce(p_email,''))>254 OR length(coalesce(p_phone,''))>50 OR (coalesce(p_logo,'')<>'' AND p_logo !~ '^https://[A-Za-z0-9.-]+(/[^[:space:]<>"]*)?$') OR (coalesce(p_email,'')<>'' AND p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') THEN RAISE EXCEPTION 'invalid_fields' USING ERRCODE='22023'; END IF; INSERT INTO anna_sd.tenant_email_branding(tenant_id,display_name,logo_url,signature,contact_email,contact_phone,updated_at) VALUES(p_tenant,trim(coalesce(p_name,'')),coalesce(p_logo,''),coalesce(p_signature,''),coalesce(p_email,''),coalesce(p_phone,''),now()) ON CONFLICT(tenant_id) DO UPDATE SET display_name=excluded.display_name,logo_url=excluded.logo_url,signature=excluded.signature,contact_email=excluded.contact_email,contact_phone=excluded.contact_phone,updated_at=now(); END $function$
;
REVOKE ALL ON FUNCTION anna_sd.scoped_set_branding_v3(text,uuid,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_set_branding_v3(text,uuid,text,text,text,text,text) TO anna_sd_api_runtime;

CREATE FUNCTION anna_sd.scoped_get_branding_v3(p_scope text, p_tenant uuid)
 RETURNS TABLE(display_name text, logo_url text, signature text, contact_email text, contact_phone text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'anna_sd'
 SET row_security TO 'on'
AS $function$ BEGIN IF anna_sd.scoped_branding_tenant_v3(p_scope) IS DISTINCT FROM p_tenant OR p_tenant IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF; RETURN QUERY SELECT b.display_name,b.logo_url,b.signature,b.contact_email,b.contact_phone FROM anna_sd.tenant_email_branding b WHERE b.tenant_id=p_tenant; END $function$
;
REVOKE ALL ON FUNCTION anna_sd.scoped_get_branding_v3(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_get_branding_v3(text,uuid) TO anna_sd_api_runtime;
