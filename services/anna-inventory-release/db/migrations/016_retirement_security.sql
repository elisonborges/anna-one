-- Audit hardening: retirement and reactivation must not revive old credentials.
BEGIN;
CREATE OR REPLACE FUNCTION inventory.network_profile_v1(p_org uuid,p_asset uuid,p_revision int,p_kind text,p_ip inet,p_oid text,p_active boolean,p_snmp boolean,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
DECLARE actor uuid;old inventory.network_profiles%ROWTYPE;r inventory.network_profiles%ROWTYPE;cfg jsonb;ast text;
BEGIN
 actor:=inventory.location_actor(p_org,ARRAY['master','institution_admin']);
 PERFORM pg_advisory_xact_lock(hashtextextended('inventory-network:'||p_org::text,0));
 cfg:=inventory.network_settings_v1(p_org);
 IF p_revision IS NULL OR p_revision<0 OR p_kind IS NULL OR p_kind NOT IN ('printer','switch','router','access_point','firewall','other') OR p_active IS NULL OR p_snmp IS NULL OR (p_snmp AND (NOT p_active OR p_ip IS NULL OR NOT (cfg->>'snmp_enabled')::boolean)) OR p_oid IS NULL OR length(p_oid)>128 OR (p_oid<>'' AND p_oid!~'^[0-9]+(\.[0-9]+){1,30}$') OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 OR p_reason~'[[:cntrl:]]' OR (p_ip IS NOT NULL AND NOT(family(p_ip)=4 AND masklen(p_ip)=32 AND host(p_ip)!~'\.(0|255)$' AND (p_ip<<='10.0.0.0/8'::inet OR p_ip<<='172.16.0.0/12'::inet OR p_ip<<='192.168.0.0/16'::inet))) THEN RAISE EXCEPTION 'invalid_network_profile' USING ERRCODE='22023';END IF;
 SELECT status INTO ast FROM inventory.assets WHERE organization_id=p_org AND id=p_asset FOR SHARE;IF NOT FOUND THEN RAISE EXCEPTION 'asset_not_found' USING ERRCODE='22023';END IF;
 IF ast='retired' AND p_active THEN RAISE EXCEPTION 'retired_asset' USING ERRCODE='22023';END IF;
 SELECT * INTO old FROM inventory.network_profiles WHERE organization_id=p_org AND asset_id=p_asset;
 -- A disabled module must not prevent revocation of a previously authorized target.
 IF NOT (cfg->>'enabled')::boolean AND (old.revision IS NULL OR p_active OR p_snmp OR ROW(old.kind,old.target_ip,old.expected_oid) IS DISTINCT FROM ROW(p_kind,p_ip,p_oid)) THEN RAISE EXCEPTION 'network_disabled' USING ERRCODE='22023';END IF;
 IF coalesce(old.revision,0)<>p_revision THEN RAISE EXCEPTION 'stale_revision' USING ERRCODE='22023';END IF;
 IF old.revision IS NOT NULL AND ROW(old.kind,old.target_ip,old.expected_oid,old.active,old.snmp_allowed) IS NOT DISTINCT FROM ROW(p_kind,p_ip,p_oid,p_active,p_snmp) THEN RETURN to_jsonb(old)-'organization_id'-'updated_by';END IF;
 INSERT INTO inventory.network_profiles(organization_id,asset_id,kind,target_ip,expected_oid,active,snmp_allowed,updated_by)
 VALUES(p_org,p_asset,p_kind,p_ip,p_oid,p_active,p_snmp,actor)
 ON CONFLICT(organization_id,asset_id) DO UPDATE SET kind=p_kind,target_ip=p_ip,expected_oid=p_oid,active=p_active,snmp_allowed=p_snmp,revision=inventory.network_profiles.revision+1,updated_at=now(),updated_by=actor RETURNING * INTO r;
 INSERT INTO inventory.network_audit(organization_id,asset_id,kind,actor_id,actor_role,reason,before_value,after_value)
 VALUES(p_org,p_asset,'profile',actor,current_setting('inventory.actor_role'),btrim(p_reason),to_jsonb(old)-'organization_id'-'updated_by',to_jsonb(r)-'organization_id'-'updated_by');
 RETURN to_jsonb(r)-'organization_id'-'updated_by';
END $fn$;

CREATE FUNCTION inventory.asset_authorization_status_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,inventory AS $fn$
BEGIN
 IF (OLD.status='retired') IS DISTINCT FROM (NEW.status='retired') THEN
  PERFORM inventory.location_actor(OLD.organization_id,ARRAY['master','institution_admin']);
  IF EXISTS(SELECT 1 FROM inventory.device_pairs WHERE organization_id=OLD.organization_id AND asset_id=OLD.id AND revoked_at IS NULL) THEN
   RAISE EXCEPTION 'retirement_pair_open' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM inventory.network_profiles WHERE organization_id=OLD.organization_id AND asset_id=OLD.id AND active) THEN
   RAISE EXCEPTION 'retirement_network_active' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION inventory.asset_authorization_status_guard_v1() FROM PUBLIC,inventory_app;
CREATE TRIGGER inventory_asset_authorization_status_guard BEFORE UPDATE OF status ON inventory.assets FOR EACH ROW EXECUTE FUNCTION inventory.asset_authorization_status_guard_v1();
COMMIT;
