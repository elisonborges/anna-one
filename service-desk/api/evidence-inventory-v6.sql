-- Evidence and referential Inventory integration. No copy of the authoritative asset catalog.
CREATE TABLE anna_sd.evidence_settings_v6(unit_id uuid PRIMARY KEY REFERENCES anna_sd.units(id),attachments_enabled boolean NOT NULL DEFAULT false,inventory_enabled boolean NOT NULL DEFAULT false,updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE anna_sd.evidence_settings_events_v6(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),unit_id uuid NOT NULL REFERENCES anna_sd.units(id),actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),before_value jsonb,after_value jsonb NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE anna_sd.ticket_evidence_v6(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id),unit_id uuid NOT NULL REFERENCES anna_sd.units(id),actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),filename text NOT NULL CHECK(length(filename) BETWEEN 1 AND 120),mime text NOT NULL CHECK(mime IN ('image/png','image/jpeg','image/webp','application/pdf')),content bytea NOT NULL CHECK(octet_length(content) BETWEEN 8 AND 2097152),created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX sd_evidence_ticket_v6 ON anna_sd.ticket_evidence_v6(ticket_id,created_at);
CREATE INDEX sd_evidence_unit_v6 ON anna_sd.ticket_evidence_v6(unit_id);
CREATE TABLE anna_sd.ticket_asset_ref_v6(ticket_id uuid PRIMARY KEY REFERENCES anna_sd.tickets(id),unit_id uuid NOT NULL REFERENCES anna_sd.units(id),central_organization_id uuid NOT NULL,asset_id uuid,reference text NOT NULL CHECK(length(reference) BETWEEN 1 AND 120),state text NOT NULL CHECK(state IN ('pending','verified','unlinked')),asset_name text,asset_category text,verified_at timestamptz,actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),updated_at timestamptz NOT NULL DEFAULT now(),CHECK(state<>'verified' OR (asset_id IS NOT NULL AND verified_at IS NOT NULL AND asset_name IS NOT NULL)));
CREATE TABLE anna_sd.ticket_asset_events_v6(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),ticket_id uuid NOT NULL REFERENCES anna_sd.tickets(id),unit_id uuid NOT NULL REFERENCES anna_sd.units(id),actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),before_value jsonb,after_value jsonb NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE anna_sd.evidence_settings_v6 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.evidence_settings_v6 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.evidence_settings_events_v6 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.evidence_settings_events_v6 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_evidence_v6 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_evidence_v6 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_asset_ref_v6 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_asset_ref_v6 FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_asset_events_v6 ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_sd.ticket_asset_events_v6 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON anna_sd.evidence_settings_v6,anna_sd.evidence_settings_events_v6,anna_sd.ticket_evidence_v6,anna_sd.ticket_asset_ref_v6,anna_sd.ticket_asset_events_v6 FROM PUBLIC,anna_sd_api_runtime,anna_sd_identity_runtime;
CREATE FUNCTION anna_sd.scoped_evidence_settings_v6(p_scope text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record;BEGIN SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);IF s.unit_id IS NULL THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;RETURN jsonb_build_object('attachments_enabled',COALESCE((SELECT e.attachments_enabled FROM anna_sd.evidence_settings_v6 e WHERE e.unit_id=s.unit_id),false),'inventory_enabled',COALESCE((SELECT e.inventory_enabled FROM anna_sd.evidence_settings_v6 e WHERE e.unit_id=s.unit_id),false));END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_evidence_settings_v6(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_evidence_settings_v6(text) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_save_evidence_settings_v6(p_scope text,p_admin boolean,p_attachments boolean,p_inventory boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE s record;before_value jsonb;after_value jsonb;BEGIN SELECT * INTO s FROM anna_sd.catalog_scope_v4(p_scope);IF s.unit_id IS NULL OR s.role NOT IN ('master','manager','supervisor') OR (s.role<>'master' AND p_admin IS DISTINCT FROM true) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;IF p_attachments IS NULL OR p_inventory IS NULL THEN RAISE EXCEPTION 'invalid settings' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('sd-evidence-unit:'||s.unit_id::text,0));before_value:=anna_sd.scoped_evidence_settings_v6(p_scope);after_value:=jsonb_build_object('attachments_enabled',p_attachments,'inventory_enabled',p_inventory);IF before_value IS NOT DISTINCT FROM after_value THEN RETURN;END IF;
 INSERT INTO anna_sd.evidence_settings_v6(unit_id,attachments_enabled,inventory_enabled) VALUES(s.unit_id,p_attachments,p_inventory) ON CONFLICT(unit_id) DO UPDATE SET attachments_enabled=excluded.attachments_enabled,inventory_enabled=excluded.inventory_enabled,updated_at=now();INSERT INTO anna_sd.evidence_settings_events_v6(unit_id,actor_id,before_value,after_value) VALUES(s.unit_id,NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid,before_value,after_value);END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_save_evidence_settings_v6(text,boolean,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_save_evidence_settings_v6(text,boolean,boolean,boolean) TO anna_sd_api_runtime;
-- Enforce ticket scope and current role on every list, download or modification.
CREATE FUNCTION anna_sd.evidence_ticket_guard_v6(p_scope text,p_ticket uuid,p_write boolean)
RETURNS anna_sd.tickets LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE;r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket;
 IF r IS NULL OR t.id IS NULL OR NOT (p_scope='all' AND r='master' OR t.unit_id::text=p_scope) OR (r='requester' AND t.requester_id<>actor) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 IF p_write AND (p_scope='all' OR t.status IN ('resolved','closed') OR (r='technician' AND t.requester_id<>actor AND NOT EXISTS(SELECT 1 FROM anna_sd.ticket_assignments a WHERE a.ticket_id=t.id AND a.technician_id=actor))) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501';END IF;
 RETURN t;END $$;
REVOKE ALL ON FUNCTION anna_sd.evidence_ticket_guard_v6(text,uuid,boolean) FROM PUBLIC;
CREATE FUNCTION anna_sd.scoped_evidence_v6(p_scope text,p_ticket uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE;r text:=anna_sd.scope_role_v3(p_scope);actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;may_write boolean;BEGIN t:=anna_sd.evidence_ticket_guard_v6(p_scope,p_ticket,false);may_write:=p_scope<>'all' AND t.status NOT IN ('resolved','closed') AND (r<>'technician' OR t.requester_id=actor OR EXISTS(SELECT 1 FROM anna_sd.ticket_assignments a WHERE a.ticket_id=t.id AND a.technician_id=actor));
 RETURN jsonb_build_object('can_write',may_write,'attachments_enabled',COALESCE((SELECT e.attachments_enabled FROM anna_sd.evidence_settings_v6 e WHERE e.unit_id=t.unit_id),false),'inventory_enabled',COALESCE((SELECT e.inventory_enabled FROM anna_sd.evidence_settings_v6 e WHERE e.unit_id=t.unit_id),false),'attachments',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',e.id,'filename',e.filename,'mime',e.mime,'size',octet_length(e.content),'created_at',e.created_at) ORDER BY e.created_at,e.id) FROM anna_sd.ticket_evidence_v6 e WHERE e.ticket_id=t.id AND e.unit_id=t.unit_id),'[]'::jsonb),'asset',(SELECT jsonb_build_object('asset_id',a.asset_id,'reference',a.reference,'state',a.state,'asset_name',a.asset_name,'asset_category',a.asset_category,'verified_at',a.verified_at) FROM anna_sd.ticket_asset_ref_v6 a WHERE a.ticket_id=t.id AND a.unit_id=t.unit_id AND a.state<>'unlinked'),'asset_history',COALESCE((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.occurred_at DESC) FROM (SELECT e.after_value->>'state' state,e.after_value->>'reference' reference,e.occurred_at FROM anna_sd.ticket_asset_events_v6 e WHERE e.ticket_id=t.id AND e.unit_id=t.unit_id ORDER BY e.occurred_at DESC LIMIT 20) h),'[]'::jsonb));END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_evidence_v6(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_evidence_v6(text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.valid_evidence_content_v6(p_mime text,p_content bytea)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog,pg_temp AS $$ SELECT COALESCE(octet_length(p_content) BETWEEN 8 AND 2097152 AND CASE p_mime WHEN 'image/png' THEN substring(p_content from 1 for 8)=decode('89504e470d0a1a0a','hex') WHEN 'image/jpeg' THEN substring(p_content from 1 for 3)=decode('ffd8ff','hex') WHEN 'image/webp' THEN substring(p_content from 1 for 4)=decode('52494646','hex') AND substring(p_content from 9 for 4)=decode('57454250','hex') WHEN 'application/pdf' THEN substring(p_content from 1 for 5)=decode('255044462d','hex') ELSE false END,false) $$;
REVOKE ALL ON FUNCTION anna_sd.valid_evidence_content_v6(text,bytea) FROM PUBLIC;
CREATE FUNCTION anna_sd.scoped_add_evidence_v6(p_scope text,p_ticket uuid,p_filename text,p_mime text,p_content bytea)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE;result uuid;BEGIN SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket FOR UPDATE;t:=anna_sd.evidence_ticket_guard_v6(p_scope,p_ticket,true);
 PERFORM pg_advisory_xact_lock(hashtextextended('sd-evidence-global',0));PERFORM pg_advisory_xact_lock(hashtextextended('sd-evidence-unit:'||t.unit_id::text,0));
 IF NOT EXISTS(SELECT 1 FROM anna_sd.evidence_settings_v6 s WHERE s.unit_id=t.unit_id AND s.attachments_enabled) THEN RAISE EXCEPTION 'attachments disabled' USING ERRCODE='42501';END IF;
 IF length(btrim(coalesce(p_filename,''))) NOT BETWEEN 1 AND 120 OR p_filename ~ '[[:cntrl:]/\\]' OR NOT anna_sd.valid_evidence_content_v6(p_mime,p_content) THEN RAISE EXCEPTION 'invalid content' USING ERRCODE='22023';END IF;
 SELECT e.id INTO result FROM anna_sd.ticket_evidence_v6 e WHERE e.ticket_id=t.id AND e.unit_id=t.unit_id AND e.filename=btrim(p_filename) AND e.mime=p_mime AND e.content=p_content LIMIT 1;IF result IS NOT NULL THEN RETURN result;END IF;
 IF (SELECT count(*) FROM anna_sd.ticket_evidence_v6 e WHERE e.ticket_id=t.id)>=5 OR (SELECT COALESCE(sum(octet_length(e.content)),0) FROM anna_sd.ticket_evidence_v6 e WHERE e.unit_id=t.unit_id)+octet_length(p_content)>20971520 OR (SELECT COALESCE(sum(octet_length(e.content)),0) FROM anna_sd.ticket_evidence_v6 e)+octet_length(p_content)>104857600 THEN RAISE EXCEPTION 'evidence quota' USING ERRCODE='54000';END IF;
 INSERT INTO anna_sd.ticket_evidence_v6(ticket_id,unit_id,actor_id,filename,mime,content) VALUES(t.id,t.unit_id,NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid,btrim(p_filename),p_mime,p_content) RETURNING id INTO result;RETURN result;END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_add_evidence_v6(text,uuid,text,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_add_evidence_v6(text,uuid,text,text,bytea) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_download_evidence_v6(p_scope text,p_ticket uuid,p_file uuid)
RETURNS TABLE(filename text,mime text,content_base64 text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE;BEGIN t:=anna_sd.evidence_ticket_guard_v6(p_scope,p_ticket,false);RETURN QUERY SELECT e.filename,e.mime,encode(e.content,'base64') FROM anna_sd.ticket_evidence_v6 e WHERE e.id=p_file AND e.ticket_id=t.id AND e.unit_id=t.unit_id;END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_download_evidence_v6(text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_download_evidence_v6(text,uuid,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_inventory_context_v6(p_scope text,p_ticket uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE;central uuid;BEGIN t:=anna_sd.evidence_ticket_guard_v6(p_scope,p_ticket,true);IF NOT EXISTS(SELECT 1 FROM anna_sd.evidence_settings_v6 e WHERE e.unit_id=t.unit_id AND e.inventory_enabled) THEN RAISE EXCEPTION 'inventory disabled' USING ERRCODE='42501';END IF;SELECT l.central_institution_id INTO central FROM anna_sd.portal_active_units_v2 l WHERE l.unit_id=t.unit_id;IF central IS NULL THEN RAISE EXCEPTION 'scope forbidden' USING ERRCODE='42501';END IF;RETURN central;END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_inventory_context_v6(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_inventory_context_v6(text,uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.scoped_set_asset_ref_v6(p_scope text,p_ticket uuid,p_state text,p_reference text,p_asset uuid,p_name text,p_category text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp SET row_security TO 'on'
AS $$ DECLARE t anna_sd.tickets%ROWTYPE;central uuid;before_value jsonb;after_value jsonb;actor uuid:=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid;BEGIN
 SELECT * INTO t FROM anna_sd.tickets WHERE id=p_ticket FOR UPDATE;central:=anna_sd.scoped_inventory_context_v6(p_scope,p_ticket);IF p_state NOT IN ('pending','verified','unlinked') OR length(btrim(coalesce(p_reference,''))) NOT BETWEEN 1 AND 120 OR (p_state='verified' AND (p_asset IS NULL OR length(btrim(coalesce(p_name,''))) NOT BETWEEN 1 AND 200 OR length(coalesce(p_category,''))>100)) OR (p_state<>'verified' AND p_asset IS NOT NULL) THEN RAISE EXCEPTION 'invalid reference' USING ERRCODE='22023';END IF;
 SELECT jsonb_build_object('state',a.state,'reference',a.reference,'asset_id',a.asset_id,'asset_name',a.asset_name,'asset_category',a.asset_category,'verified_at',a.verified_at) INTO before_value FROM anna_sd.ticket_asset_ref_v6 a WHERE a.ticket_id=t.id;
 IF before_value->>'state'='verified' AND anna_sd.scope_role_v3(p_scope) NOT IN ('master','manager','supervisor') AND NOT EXISTS(SELECT 1 FROM anna_sd.ticket_assignments a WHERE a.ticket_id=t.id AND a.technician_id=actor AND anna_sd.scope_role_v3(p_scope)='technician') THEN RAISE EXCEPTION 'verified reference protected' USING ERRCODE='42501';END IF;
 INSERT INTO anna_sd.ticket_asset_ref_v6(ticket_id,unit_id,central_organization_id,asset_id,reference,state,asset_name,asset_category,verified_at,actor_id) VALUES(t.id,t.unit_id,central,p_asset,btrim(p_reference),p_state,CASE WHEN p_state='verified' THEN btrim(p_name) END,CASE WHEN p_state='verified' THEN p_category END,CASE WHEN p_state='verified' THEN now() END,actor) ON CONFLICT(ticket_id) DO UPDATE SET asset_id=excluded.asset_id,reference=excluded.reference,state=excluded.state,asset_name=excluded.asset_name,asset_category=excluded.asset_category,verified_at=excluded.verified_at,actor_id=excluded.actor_id,updated_at=now();
 SELECT jsonb_build_object('state',a.state,'reference',a.reference,'asset_id',a.asset_id,'asset_name',a.asset_name,'asset_category',a.asset_category,'verified_at',a.verified_at) INTO after_value FROM anna_sd.ticket_asset_ref_v6 a WHERE a.ticket_id=t.id;
 IF before_value IS DISTINCT FROM after_value THEN INSERT INTO anna_sd.ticket_asset_events_v6(ticket_id,unit_id,actor_id,before_value,after_value) VALUES(t.id,t.unit_id,actor,before_value,after_value); END IF;
END $$;
REVOKE ALL ON FUNCTION anna_sd.scoped_set_asset_ref_v6(text,uuid,text,text,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.scoped_set_asset_ref_v6(text,uuid,text,text,uuid,text,text) TO anna_sd_api_runtime;
