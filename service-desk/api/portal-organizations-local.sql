-- Central organizations represented locally as operational tenants (root) and units (branches).
ALTER TABLE anna_sd.portal_identity_links ADD COLUMN central_email text;
CREATE TABLE anna_sd.central_unit_links(
 central_institution_id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 unit_id uuid NOT NULL UNIQUE,
 parent_central_id uuid REFERENCES anna_sd.central_unit_links(central_institution_id),
 active boolean NOT NULL DEFAULT true,
 linked_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,unit_id) REFERENCES anna_sd.units(tenant_id,id)
);
CREATE TABLE anna_sd.portal_managed_memberships(
 membership_id uuid PRIMARY KEY REFERENCES anna_sd.memberships(id),
 central_institution_id uuid NOT NULL REFERENCES anna_sd.central_unit_links(central_institution_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE anna_sd.portal_organization_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor_id uuid NOT NULL REFERENCES anna_sd.platform_users(id),
 central_institution_id uuid NOT NULL,action text NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON anna_sd.central_unit_links,anna_sd.portal_managed_memberships,anna_sd.portal_organization_events FROM PUBLIC;
-- Descendants cannot be used while the root or any predecessor is inactive.
CREATE VIEW anna_sd.portal_active_units_v2 AS
 WITH RECURSIVE linked AS (
  SELECT l.* FROM anna_sd.central_unit_links l JOIN anna_sd.central_tenant_links t ON t.tenant_id=l.tenant_id AND t.central_institution_id=l.central_institution_id AND t.active
  JOIN anna_sd.tenants org ON org.id=l.tenant_id AND org.active AND org.management_status='active'
  WHERE l.active AND l.parent_central_id IS NULL
  UNION ALL SELECT ch.* FROM anna_sd.central_unit_links ch JOIN linked p ON p.central_institution_id=ch.parent_central_id AND p.tenant_id=ch.tenant_id WHERE ch.active
 ) SELECT * FROM linked;
REVOKE ALL ON anna_sd.portal_active_units_v2 FROM PUBLIC;
CREATE FUNCTION anna_sd.portal_org_links_v2(p_actor uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp
AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM anna_sd.platform_admins a WHERE a.user_id=p_actor AND a.active)
 THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',l.central_institution_id,'tenant_id',l.tenant_id,'unit_id',l.unit_id,'parent_id',l.parent_central_id,'active',l.active,'operational',EXISTS(SELECT 1 FROM anna_sd.portal_active_units_v2 v WHERE v.central_institution_id=l.central_institution_id)) ORDER BY l.linked_at) FROM anna_sd.central_unit_links l),'[]'::jsonb) ELSE NULL END
$$;
REVOKE ALL ON FUNCTION anna_sd.portal_org_links_v2(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.portal_org_links_v2(uuid) TO anna_sd_api_runtime;
CREATE FUNCTION anna_sd.portal_manage_org_v2(p_actor uuid,p_id uuid,p_parent uuid,p_name text,p_action text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp
AS $$
DECLARE existing anna_sd.central_unit_links%ROWTYPE; par anna_sd.central_unit_links%ROWTYPE; tid uuid; uid uuid; code text;
BEGIN
 IF p_confirm IS DISTINCT FROM true OR p_id IS NULL OR p_id=p_parent OR p_action NOT IN ('link','disable') OR NOT EXISTS(SELECT 1 FROM anna_sd.platform_admins a WHERE a.user_id=p_actor AND a.active) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('central-org:'||p_id::text,0));
 SELECT * INTO existing FROM anna_sd.central_unit_links WHERE central_institution_id=p_id;
 IF p_action='disable' THEN
  IF existing.central_institution_id IS NULL THEN RETURN NULL; END IF;
  IF existing.active THEN
   UPDATE anna_sd.central_unit_links SET active=false WHERE central_institution_id=p_id;
   IF existing.parent_central_id IS NULL THEN UPDATE anna_sd.central_tenant_links SET active=false WHERE tenant_id=existing.tenant_id; END IF;
   INSERT INTO anna_sd.portal_organization_events(actor_id,central_institution_id,action) VALUES(p_actor,p_id,'disable');
  END IF;
  RETURN jsonb_build_object('id',p_id,'tenant_id',existing.tenant_id,'unit_id',existing.unit_id,'active',false);
 END IF;
 IF NULLIF(btrim(p_name),'') IS NULL OR length(p_name)>180 THEN RAISE EXCEPTION 'invalid_name' USING ERRCODE='22023'; END IF;
 IF p_parent IS NOT NULL THEN
  SELECT * INTO par FROM anna_sd.portal_active_units_v2 WHERE central_institution_id=p_parent;
  IF par.central_institution_id IS NULL THEN RAISE EXCEPTION 'parent_not_linked' USING ERRCODE='22023'; END IF;
 END IF;
 IF existing.central_institution_id IS NOT NULL THEN
  -- Changing legal hierarchy is a separate reviewed migration; do not move existing tickets.
  IF existing.parent_central_id IS DISTINCT FROM p_parent THEN RAISE EXCEPTION 'hierarchy_changed' USING ERRCODE='22023'; END IF;
  UPDATE anna_sd.central_unit_links SET active=true WHERE central_institution_id=p_id;
  UPDATE anna_sd.units SET name=btrim(p_name) WHERE id=existing.unit_id AND name IS DISTINCT FROM btrim(p_name);
  IF p_parent IS NULL THEN
   UPDATE anna_sd.central_tenant_links SET active=true WHERE tenant_id=existing.tenant_id;
   UPDATE anna_sd.tenants SET name=btrim(p_name) WHERE id=existing.tenant_id AND name IS DISTINCT FROM btrim(p_name);
  END IF;
  IF NOT existing.active THEN INSERT INTO anna_sd.portal_organization_events(actor_id,central_institution_id,action) VALUES(p_actor,p_id,'reactivate'); END IF;
  RETURN jsonb_build_object('id',p_id,'tenant_id',existing.tenant_id,'unit_id',existing.unit_id,'active',true);
 END IF;
 IF p_parent IS NULL THEN
  tid:=gen_random_uuid();code:='SD-'||upper(left(replace(p_id::text,'-',''),21));
  INSERT INTO anna_sd.tenants(id,code,name,active,management_status) VALUES(tid,code,btrim(p_name),true,'active');
  INSERT INTO anna_sd.central_tenant_links(tenant_id,central_institution_id) VALUES(tid,p_id);
 ELSE tid:=par.tenant_id; END IF;
 uid:=gen_random_uuid();INSERT INTO anna_sd.units(id,tenant_id,name) VALUES(uid,tid,btrim(p_name));
 INSERT INTO anna_sd.central_unit_links(central_institution_id,tenant_id,unit_id,parent_central_id) VALUES(p_id,tid,uid,p_parent);
 INSERT INTO anna_sd.portal_organization_events(actor_id,central_institution_id,action) VALUES(p_actor,p_id,'link');
 RETURN jsonb_build_object('id',p_id,'tenant_id',tid,'unit_id',uid,'active',true);
END
$$;
REVOKE ALL ON FUNCTION anna_sd.portal_manage_org_v2(uuid,uuid,uuid,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.portal_manage_org_v2(uuid,uuid,uuid,text,text,boolean) TO anna_sd_api_runtime;
-- Fixed role mapping: only a root institution administrator manages shared tenant branding.
CREATE FUNCTION anna_sd.portal_eligible_units_v2(p_scopes jsonb)
RETURNS TABLE(central_id uuid,tenant_id uuid,unit_id uuid,role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp
AS $$
 SELECT DISTINCT l.central_institution_id,l.tenant_id,l.unit_id,
 CASE s.role WHEN 'institution_admin' THEN CASE WHEN l.parent_central_id IS NULL THEN 'manager' ELSE 'supervisor' END WHEN 'manager' THEN 'supervisor' WHEN 'technician' THEN 'technician' WHEN 'teacher' THEN 'requester' END
 FROM jsonb_to_recordset(CASE WHEN jsonb_typeof(p_scopes)='array' THEN p_scopes ELSE '[]'::jsonb END) s(id uuid,role text)
 JOIN anna_sd.portal_active_units_v2 l ON l.central_institution_id=s.id
 WHERE s.role IN ('institution_admin','manager','technician','teacher')
$$;
REVOKE ALL ON FUNCTION anna_sd.portal_eligible_units_v2(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.portal_eligible_units_v2(jsonb) TO anna_sd_identity_runtime;
CREATE FUNCTION anna_sd.portal_sync_v2(p_central uuid,p_master boolean,p_email text,p_scopes jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp
AS $$
DECLARE l anna_sd.portal_identity_links%ROWTYPE; uid uuid; s record; mem uuid; desired_count int;
BEGIN
 IF p_central IS NULL OR p_master IS NULL OR jsonb_typeof(p_scopes) IS DISTINCT FROM 'array' OR length(coalesce(p_email,''))>254 THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('central-user:'||p_central::text,0));
 SELECT * INTO l FROM anna_sd.portal_identity_links WHERE central_user_id=p_central;
 IF l.central_user_id IS NOT NULL AND NOT l.active THEN RETURN NULL; END IF;
 SELECT count(*) INTO desired_count FROM anna_sd.portal_eligible_units_v2(p_scopes);
 IF NOT p_master AND desired_count=0 THEN RETURN NULL; END IF;
 IF l.central_user_id IS NULL THEN
  -- Do not attach an unrelated historical identity on UUID collision.
  uid:=gen_random_uuid();INSERT INTO anna_sd.platform_users(id) VALUES(uid);
  INSERT INTO anna_sd.portal_identity_links(central_user_id,local_user_id,central_email) VALUES(p_central,uid,lower(trim(p_email)));
 ELSE uid:=l.local_user_id;
  UPDATE anna_sd.portal_identity_links SET central_email=lower(trim(p_email)) WHERE central_user_id=p_central AND central_email IS DISTINCT FROM lower(trim(p_email));
 END IF;
 IF p_master THEN
  INSERT INTO anna_sd.platform_admins(user_id,active) VALUES(uid,true) ON CONFLICT(user_id) DO UPDATE SET active=true WHERE NOT anna_sd.platform_admins.active;
  RETURN uid;
 END IF;
 UPDATE anna_sd.platform_admins SET active=false WHERE user_id=uid AND active;
 -- Never authorize a legacy local membership in an institution linked to the real Portal.
 IF EXISTS(SELECT 1 FROM anna_sd.memberships m JOIN anna_sd.central_tenant_links t ON t.tenant_id=m.tenant_id WHERE m.user_id=uid AND m.status='active' AND NOT EXISTS(SELECT 1 FROM anna_sd.portal_managed_memberships pm WHERE pm.membership_id=m.id)) THEN RETURN NULL; END IF;
 -- Preserve rows and ticket references. Revoke only central-managed memberships.
 UPDATE anna_sd.memberships m SET status='revoked'
 FROM anna_sd.portal_managed_memberships pm WHERE m.id=pm.membership_id AND m.user_id=uid AND m.status='active'
 AND NOT EXISTS(SELECT 1 FROM anna_sd.portal_eligible_units_v2(p_scopes) e WHERE e.unit_id=m.unit_id AND e.tenant_id=m.tenant_id AND e.role=m.role);
 FOR s IN SELECT * FROM anna_sd.portal_eligible_units_v2(p_scopes) LOOP
  mem:=NULL;
  SELECT m.id INTO mem FROM anna_sd.memberships m JOIN anna_sd.portal_managed_memberships pm ON pm.membership_id=m.id WHERE m.user_id=uid AND m.tenant_id=s.tenant_id AND m.unit_id=s.unit_id AND m.role=s.role;
  IF mem IS NOT NULL THEN UPDATE anna_sd.memberships SET status='active' WHERE id=mem AND status<>'active';
  ELSE
   INSERT INTO anna_sd.memberships(tenant_id,user_id,role,status,unit_id) VALUES(s.tenant_id,uid,s.role,'active',s.unit_id)
   ON CONFLICT(tenant_id,user_id,role,unit_id) DO NOTHING RETURNING id INTO mem;
   IF mem IS NULL THEN CONTINUE; END IF;
   INSERT INTO anna_sd.portal_managed_memberships(membership_id,central_institution_id) VALUES(mem,s.central_id);
  END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM anna_sd.memberships m JOIN anna_sd.portal_managed_memberships pm ON pm.membership_id=m.id WHERE m.user_id=uid AND m.status='active' AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,uid)) THEN RETURN NULL; END IF;
 RETURN uid;
END
$$;
REVOKE ALL ON FUNCTION anna_sd.portal_sync_v2(uuid,boolean,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.portal_sync_v2(uuid,boolean,text,jsonb) TO anna_sd_identity_runtime;
-- Existing test/historical memberships remain untouched, but cannot confer central access.
CREATE OR REPLACE FUNCTION anna_sd.actor_tenant_allowed_v1(p_tenant uuid,p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd SET row_security TO 'on'
AS $$
 SELECT EXISTS(SELECT 1 FROM anna_sd.tenants t WHERE t.id=p_tenant AND t.active AND t.management_status='active')
 AND NOT EXISTS(SELECT 1 FROM anna_sd.admin_access_status a WHERE a.tenant_id=p_tenant AND a.user_id=p_user AND a.status='suspended')
 AND (EXISTS(SELECT 1 FROM anna_sd.platform_admins p WHERE p.user_id=p_user AND p.active) OR EXISTS(
 SELECT 1 FROM anna_sd.memberships m JOIN anna_sd.portal_managed_memberships pm ON pm.membership_id=m.id
 JOIN anna_sd.portal_active_units_v2 l ON l.central_institution_id=pm.central_institution_id AND l.unit_id=m.unit_id AND l.tenant_id=m.tenant_id
 WHERE m.tenant_id=p_tenant AND m.user_id=p_user AND m.status='active'))
$$;
CREATE OR REPLACE FUNCTION anna_sd.save_tenant_branding_logo_v1(p_tenant uuid, p_mime text, p_image bytea)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'anna_sd'
 SET row_security TO 'on'
AS $function$ DECLARE v_id uuid; BEGIN IF NOT EXISTS(SELECT 1 FROM anna_sd.memberships m JOIN anna_sd.tenants t ON t.id=m.tenant_id AND t.active=true WHERE m.tenant_id=p_tenant AND m.user_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid AND m.status='active' AND m.role='manager' AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id)) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF; IF p_mime NOT IN ('image/png','image/jpeg') OR octet_length(p_image)>1048576 OR octet_length(p_image)<32 OR (p_mime='image/png' AND substring(p_image from 1 for 8)<>decode('89504e470d0a1a0a','hex')) OR (p_mime='image/jpeg' AND substring(p_image from 1 for 3)<>decode('ffd8ff','hex')) THEN RAISE EXCEPTION 'invalid_image' USING ERRCODE='22023'; END IF; INSERT INTO anna_sd.tenant_branding_logos(tenant_id,mime_type,image_bytes) VALUES(p_tenant,p_mime,p_image) ON CONFLICT(tenant_id) DO UPDATE SET public_id=gen_random_uuid(),mime_type=excluded.mime_type,image_bytes=excluded.image_bytes,updated_at=now() RETURNING public_id INTO v_id; RETURN v_id; END $function$
;

CREATE OR REPLACE FUNCTION anna_sd.set_tenant_email_branding_v1(p_tenant uuid, p_name text, p_logo text, p_signature text, p_email text, p_phone text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'anna_sd'
 SET row_security TO 'on'
AS $function$ BEGIN IF NOT EXISTS(SELECT 1 FROM anna_sd.memberships m JOIN anna_sd.tenants t ON t.id=m.tenant_id AND t.active=true WHERE m.tenant_id=p_tenant AND m.user_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid AND m.status='active' AND m.role='manager' AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id)) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF; IF length(trim(coalesce(p_name,'')))>120 OR length(coalesce(p_signature,''))>200 OR length(coalesce(p_logo,''))>500 OR length(coalesce(p_email,''))>254 OR length(coalesce(p_phone,''))>50 OR (coalesce(p_logo,'')<>'' AND p_logo !~ '^https://[A-Za-z0-9.-]+(/[^[:space:]<>"]*)?$') OR (coalesce(p_email,'')<>'' AND p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') THEN RAISE EXCEPTION 'invalid_fields' USING ERRCODE='22023'; END IF; INSERT INTO anna_sd.tenant_email_branding(tenant_id,display_name,logo_url,signature,contact_email,contact_phone,updated_at) VALUES(p_tenant,trim(coalesce(p_name,'')),coalesce(p_logo,''),coalesce(p_signature,''),coalesce(p_email,''),coalesce(p_phone,''),now()) ON CONFLICT(tenant_id) DO UPDATE SET display_name=excluded.display_name,logo_url=excluded.logo_url,signature=excluded.signature,contact_email=excluded.contact_email,contact_phone=excluded.contact_phone,updated_at=now(); END $function$
;

CREATE OR REPLACE FUNCTION anna_sd.get_tenant_email_branding_v1(p_tenant uuid)
 RETURNS TABLE(display_name text, logo_url text, signature text, contact_email text, contact_phone text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'anna_sd'
 SET row_security TO 'on'
AS $function$ BEGIN IF NOT EXISTS(SELECT 1 FROM anna_sd.memberships m WHERE m.tenant_id=p_tenant AND m.user_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid AND m.status='active' AND m.role='manager' AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id)) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF; RETURN QUERY SELECT b.display_name,b.logo_url,b.signature,b.contact_email,b.contact_phone FROM anna_sd.tenant_email_branding b WHERE b.tenant_id=p_tenant; END $function$
;

CREATE OR REPLACE FUNCTION anna_sd.managed_branding_tenants_v1()
 RETURNS TABLE(id uuid, name text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'anna_sd'
 SET row_security TO 'on'
AS $function$ SELECT DISTINCT t.id,t.name FROM anna_sd.tenants t JOIN anna_sd.memberships m ON m.tenant_id=t.id WHERE t.active=true AND m.user_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid AND m.status='active' AND m.role='manager' AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id) ORDER BY t.name,t.id $function$
;

CREATE OR REPLACE FUNCTION anna_sd.ticket_recipient_email_v1()
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog,anna_sd SET row_security TO 'on'
AS $$ SELECT l.central_email FROM anna_sd.portal_identity_links l WHERE l.local_user_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid AND l.active LIMIT 1 $$;
CREATE OR REPLACE FUNCTION anna_sd.technical_members_v1()
RETURNS TABLE(membership_id uuid,tenant_id uuid,unit_id uuid,user_id uuid,email text,role text,status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd SET row_security TO 'on'
AS $$ SELECT m.id,m.tenant_id,m.unit_id,m.user_id,l.central_email,m.role,m.status FROM anna_sd.memberships m
 JOIN anna_sd.portal_managed_memberships pm ON pm.membership_id=m.id
 JOIN anna_sd.portal_identity_links l ON l.local_user_id=m.user_id AND l.active
 WHERE m.role IN ('requester','technician','supervisor') AND EXISTS(SELECT 1 FROM anna_sd.memberships a WHERE a.user_id=NULLIF(current_setting('anna_sd.actor_id',true),'')::uuid AND a.tenant_id=m.tenant_id AND a.role='manager' AND a.status='active' AND (a.unit_id IS NULL OR a.unit_id=m.unit_id) AND anna_sd.actor_tenant_allowed_v1(a.tenant_id,a.user_id)) ORDER BY l.central_email,m.role $$;
REVOKE EXECUTE ON FUNCTION anna_sd.technical_member_update_v1(uuid,text) FROM anna_sd_api_runtime;
CREATE FUNCTION anna_sd.portal_access_probe_v2(p_central uuid,p_scopes jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,anna_sd,pg_temp
AS $$ SELECT NOT EXISTS(SELECT 1 FROM anna_sd.portal_identity_links l WHERE l.central_user_id=p_central AND NOT l.active)
 AND EXISTS(SELECT 1 FROM anna_sd.portal_eligible_units_v2(p_scopes)) $$;
REVOKE ALL ON FUNCTION anna_sd.portal_access_probe_v2(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd.portal_access_probe_v2(uuid,jsonb) TO anna_sd_identity_runtime;
