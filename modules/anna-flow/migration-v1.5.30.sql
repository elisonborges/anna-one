BEGIN;
CREATE TABLE IF NOT EXISTS flow_feature_entitlements (
 client_id bigint NOT NULL REFERENCES flow_clients(id),
 feature text NOT NULL CHECK(feature IN ('centers','shared_desks','reception','digital_ticket','web_entry','reports','experience','appointments','workflows','supervision','contingency','integrations')),
 allowed boolean NOT NULL,
 unit_ids bigint[],
 revision bigint NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(client_id,feature),
 CHECK(unit_ids IS NULL OR cardinality(unit_ids)<=500)
);
-- One-time grandfathering of pre-upgrade institutions. Future institutions
-- receive no optional resource until explicitly granted by Master.
CREATE TABLE IF NOT EXISTS flow_feature_bootstrap (
 id boolean PRIMARY KEY CHECK(id),
 applied_at timestamptz NOT NULL DEFAULT now()
);
WITH first_run AS (INSERT INTO flow_feature_bootstrap(id) VALUES(true) ON CONFLICT DO NOTHING RETURNING id)
INSERT INTO flow_feature_entitlements(client_id,feature,allowed,unit_ids)
SELECT c.id,x.feature,true,NULL FROM flow_clients c CROSS JOIN first_run
CROSS JOIN unnest(ARRAY['centers','shared_desks','reception','digital_ticket','web_entry','reports','experience','appointments','workflows','supervision','contingency']) AS x(feature)
ON CONFLICT(client_id,feature) DO NOTHING;
-- The external integration API defaults to unavailable for all institutions.
CREATE OR REPLACE FUNCTION flow_feature_allowed(target_unit bigint, feature_key text)
RETURNS boolean LANGUAGE sql STABLE AS $feature$
 SELECT COALESCE((SELECT COALESCE(e.allowed,false)
 AND (e.unit_ids IS NULL OR u.id=ANY(e.unit_ids))
 FROM flow_client_units u JOIN flow_clients c ON c.id=u.client_id
 LEFT JOIN flow_feature_entitlements e ON e.client_id=u.client_id AND e.feature=feature_key
 WHERE u.id=target_unit AND u.active AND c.active),false)
 AND COALESCE(feature_key IN ('centers','shared_desks','reception','digital_ticket','web_entry','reports','experience','appointments','workflows','supervision','contingency','integrations'),false)
$feature$;
CREATE TABLE IF NOT EXISTS flow_integration_credentials (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 unit_id bigint NOT NULL REFERENCES flow_client_units(id),
 label varchar(80) NOT NULL CHECK(length(trim(label))>=2),
 token_hash char(64) NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 CHECK(expires_at>created_at)
);
CREATE INDEX IF NOT EXISTS flow_integration_unit ON flow_integration_credentials(unit_id,created_at DESC);
CREATE INDEX IF NOT EXISTS flow_journey_events_unit_cursor ON flow_journey_events(unit_id,id);
-- Fail closed at the persistence boundary, including direct application API calls.
-- No destructive changes; disabling the local policy, revoking a token and finishing
-- existing reservations or workflows remain possible.
CREATE OR REPLACE FUNCTION flow_enforce_feature_write() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE feature_key text:=TG_ARGV[0]; j jsonb:=to_jsonb(NEW); u bigint; u2 bigint; enabled boolean:=true;
BEGIN
 CASE TG_TABLE_NAME
 WHEN 'flow_reception_policies' THEN
  SELECT unit_id INTO u FROM flow_client_services WHERE id=(j->>'service_id')::bigint;
  enabled:=j->>'name_mode'<>'off' OR j->>'document_mode'<>'off' OR (j->>'triage_enabled')::boolean;
 WHEN 'flow_reception_records' THEN u:=(j->>'unit_id')::bigint;
 WHEN 'flow_digital_ticket_policies' THEN u:=(j->>'unit_id')::bigint; enabled:=(j->>'enabled')::boolean;
 WHEN 'flow_digital_tickets' THEN u:=(j->>'origin_unit_id')::bigint;
 WHEN 'flow_web_entry_policies' THEN u:=(j->>'unit_id')::bigint; enabled:=(j->>'enabled')::boolean;
 WHEN 'flow_web_entry_codes' THEN u:=(j->>'unit_id')::bigint; enabled:=j->>'revoked_at' IS NULL;
 WHEN 'flow_web_entry_requests' THEN u:=(j->>'unit_id')::bigint;
 WHEN 'flow_journey_report_policies' THEN u:=(j->>'unit_id')::bigint; enabled:=(j->>'enabled')::boolean;
 WHEN 'flow_journey_report_requests' THEN SELECT origin_unit_id INTO u FROM flow_digital_tickets WHERE journey_id=(j->>'journey_id')::uuid;
 WHEN 'flow_experience_policies' THEN u:=(j->>'unit_id')::bigint; enabled:= (j->>'alerts')::boolean OR (j->>'estimates')::boolean OR (j->>'survey')::boolean OR (j->>'companion')::boolean OR (j->>'cancel_waiting')::boolean OR (j->>'more_time')::boolean;
 WHEN 'flow_experience_actions' THEN u:=(j->>'unit_id')::bigint;
 WHEN 'flow_experience_companions' THEN SELECT origin_unit_id INTO u FROM flow_digital_tickets WHERE journey_id=(j->>'journey_id')::uuid; enabled:=j->>'revoked_at' IS NULL;
 WHEN 'flow_desk_pauses' THEN u:=(j->>'unit_id')::bigint; enabled:=j->>'resumed_at' IS NULL;
 WHEN 'flow_appointment_policies' THEN u:=(j->>'unit_id')::bigint; enabled:=(j->>'enabled')::boolean;
 WHEN 'flow_appointment_slots' THEN u:=(j->>'unit_id')::bigint; enabled:=(j->>'active')::boolean;
 WHEN 'flow_appointment_links' THEN SELECT unit_id INTO u FROM flow_client_services WHERE id=(j->>'service_id')::bigint; enabled:=j->>'revoked_at' IS NULL;
 WHEN 'flow_appointments' THEN u:=(j->>'unit_id')::bigint;
 WHEN 'flow_workflow_active' THEN u:=(j->>'unit_id')::bigint; enabled:=(j->>'enabled')::boolean;
 WHEN 'flow_workflow_runs' THEN u:=(j->>'unit_id')::bigint;
 WHEN 'flow_supervision_policies' THEN u:=(j->>'unit_id')::bigint; enabled:=(j->>'enabled')::boolean;
 WHEN 'flow_contingency_policies' THEN u:=(j->>'unit_id')::bigint; enabled:=(j->>'enabled')::boolean;
 WHEN 'flow_contingency_grants' THEN u:=(j->>'unit_id')::bigint;
 WHEN 'flow_center_routes' THEN
  SELECT unit_id INTO u FROM flow_client_services WHERE id=(j->>'source_service_id')::bigint;
  SELECT unit_id INTO u2 FROM flow_client_services WHERE id=(j->>'target_service_id')::bigint;
  enabled:=(j->>'active')::boolean;
 WHEN 'flow_center_device_services' THEN
  SELECT unit_id INTO u FROM flow_devices WHERE id=(j->>'device_id')::uuid;
  SELECT unit_id INTO u2 FROM flow_client_services WHERE id=(j->>'service_id')::bigint;
  enabled:=(j->>'active')::boolean;
 WHEN 'flow_organ_units' THEN u:=(j->>'unit_id')::bigint; enabled:=(j->>'active')::boolean;
 WHEN 'flow_shared_desk_members' THEN SELECT unit_id INTO u FROM flow_client_destinations WHERE id=(j->>'destination_id')::bigint; enabled:=(j->>'active')::boolean;
 WHEN 'flow_shared_desk_claims' THEN u:=(j->>'unit_id')::bigint;
 WHEN 'flow_integration_credentials' THEN u:=(j->>'unit_id')::bigint;
 ELSE RAISE EXCEPTION 'Tabela sem política de recurso';
 END CASE;
 IF enabled AND (NOT flow_feature_allowed(u,feature_key) OR (u2 IS NOT NULL AND NOT flow_feature_allowed(u2,feature_key))) THEN
  RAISE EXCEPTION USING ERRCODE='P1530',MESSAGE='Recurso não disponibilizado pelo Master para esta unidade';
 END IF;
 RETURN NEW;
END;
$guard$;
CREATE OR REPLACE TRIGGER flow_feature_reception_policy BEFORE INSERT OR UPDATE ON flow_reception_policies FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('reception');
CREATE OR REPLACE TRIGGER flow_feature_reception_record BEFORE INSERT ON flow_reception_records FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('reception');
CREATE OR REPLACE TRIGGER flow_feature_digital_policy BEFORE INSERT OR UPDATE ON flow_digital_ticket_policies FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('digital_ticket');
CREATE OR REPLACE TRIGGER flow_feature_digital_issue BEFORE INSERT ON flow_digital_tickets FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('digital_ticket');
CREATE OR REPLACE TRIGGER flow_feature_web_policy BEFORE INSERT OR UPDATE ON flow_web_entry_policies FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('web_entry');
CREATE OR REPLACE TRIGGER flow_feature_web_code BEFORE INSERT OR UPDATE ON flow_web_entry_codes FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('web_entry');
CREATE OR REPLACE TRIGGER flow_feature_web_issue BEFORE INSERT ON flow_web_entry_requests FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('web_entry');
CREATE OR REPLACE TRIGGER flow_feature_report_policy BEFORE INSERT OR UPDATE ON flow_journey_report_policies FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('reports');
CREATE OR REPLACE TRIGGER flow_feature_report_request BEFORE INSERT ON flow_journey_report_requests FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('reports');
CREATE OR REPLACE TRIGGER flow_feature_experience_policy BEFORE INSERT OR UPDATE ON flow_experience_policies FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('experience');
CREATE OR REPLACE TRIGGER flow_feature_experience_action BEFORE INSERT ON flow_experience_actions FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('experience');
CREATE OR REPLACE TRIGGER flow_feature_experience_companion BEFORE INSERT OR UPDATE ON flow_experience_companions FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('experience');
CREATE OR REPLACE TRIGGER flow_feature_desk_pause BEFORE INSERT OR UPDATE ON flow_desk_pauses FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('workflows');
CREATE OR REPLACE TRIGGER flow_feature_agenda_policy BEFORE INSERT OR UPDATE ON flow_appointment_policies FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('appointments');
CREATE OR REPLACE TRIGGER flow_feature_agenda_slot BEFORE INSERT OR UPDATE ON flow_appointment_slots FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('appointments');
CREATE OR REPLACE TRIGGER flow_feature_agenda_link BEFORE INSERT OR UPDATE ON flow_appointment_links FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('appointments');
CREATE OR REPLACE TRIGGER flow_feature_agenda_booking BEFORE INSERT ON flow_appointments FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('appointments');
CREATE OR REPLACE TRIGGER flow_feature_workflow_policy BEFORE INSERT OR UPDATE ON flow_workflow_active FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('workflows');
CREATE OR REPLACE TRIGGER flow_feature_workflow_run BEFORE INSERT ON flow_workflow_runs FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('workflows');
CREATE OR REPLACE TRIGGER flow_feature_supervision_policy BEFORE INSERT OR UPDATE ON flow_supervision_policies FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('supervision');
CREATE OR REPLACE TRIGGER flow_feature_contingency_policy BEFORE INSERT OR UPDATE ON flow_contingency_policies FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('contingency');
CREATE OR REPLACE TRIGGER flow_feature_contingency_grant BEFORE INSERT ON flow_contingency_grants FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('contingency');
CREATE OR REPLACE TRIGGER flow_feature_center_route BEFORE INSERT OR UPDATE ON flow_center_routes FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('centers');
CREATE OR REPLACE TRIGGER flow_feature_center_device BEFORE INSERT OR UPDATE ON flow_center_device_services FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('centers');
CREATE OR REPLACE TRIGGER flow_feature_center_unit BEFORE INSERT OR UPDATE ON flow_organ_units FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('centers');
CREATE OR REPLACE TRIGGER flow_feature_shared_member BEFORE INSERT OR UPDATE ON flow_shared_desk_members FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('shared_desks');
CREATE OR REPLACE TRIGGER flow_feature_shared_claim BEFORE INSERT ON flow_shared_desk_claims FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('shared_desks');
CREATE OR REPLACE TRIGGER flow_feature_integration_credential BEFORE INSERT ON flow_integration_credentials FOR EACH ROW EXECUTE FUNCTION flow_enforce_feature_write('integrations');
CREATE TABLE IF NOT EXISTS flow_commercial_controls (
 client_id bigint PRIMARY KEY REFERENCES flow_clients(id),
 enforce_admissions boolean NOT NULL DEFAULT false,
 revision bigint NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now()
);
-- Optional, prospective enforcement only. Never disable existing staff, devices,
-- units, queues or current attendance when a license expires or a limit changes.
CREATE OR REPLACE FUNCTION flow_enforce_commercial_admission() RETURNS trigger LANGUAGE plpgsql AS $quota$
DECLARE l record; used_count bigint; cap bigint;
BEGIN
 IF NOT NEW.active OR (TG_TABLE_NAME='flow_devices' AND to_jsonb(NEW)->>'revoked_at' IS NOT NULL) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.active AND OLD.client_id=NEW.client_id AND (TG_TABLE_NAME<>'flow_devices' OR to_jsonb(OLD)->>'revoked_at' IS NULL) THEN RETURN NEW; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM flow_commercial_controls WHERE client_id=NEW.client_id AND enforce_admissions) THEN RETURN NEW; END IF;
 PERFORM 1 FROM flow_clients WHERE id=NEW.client_id FOR UPDATE;
 SELECT * INTO l FROM flow_licenses WHERE client_id=NEW.client_id;
 IF NOT FOUND OR l.status<>'active' OR l.starts_at IS NULL OR l.starts_at>now() OR (l.expires_at IS NOT NULL AND l.expires_at<=now()) THEN
  RAISE EXCEPTION USING ERRCODE='P1531',MESSAGE='Licença não vigente para novos cadastros; procure o Master';
 END IF;
 CASE TG_TABLE_NAME
 WHEN 'flow_client_units' THEN cap:=l.max_units; SELECT count(*) INTO used_count FROM flow_client_units WHERE client_id=NEW.client_id AND active;
 WHEN 'flow_devices' THEN cap:=l.max_devices; SELECT count(*) INTO used_count FROM flow_devices WHERE client_id=NEW.client_id AND active AND revoked_at IS NULL;
 WHEN 'flow_users' THEN cap:=l.max_users; SELECT count(*) INTO used_count FROM flow_users WHERE client_id=NEW.client_id AND active;
 ELSE RAISE EXCEPTION 'Tabela comercial não reconhecida';
 END CASE;
 IF cap IS NOT NULL AND used_count>=cap THEN
  RAISE EXCEPTION USING ERRCODE='P1531',MESSAGE='Limite comercial de novos cadastros atingido; procure o Master';
 END IF;
 RETURN NEW;
END;
$quota$;
CREATE OR REPLACE TRIGGER flow_commercial_units BEFORE INSERT OR UPDATE OF active,client_id ON flow_client_units FOR EACH ROW EXECUTE FUNCTION flow_enforce_commercial_admission();
CREATE OR REPLACE TRIGGER flow_commercial_devices BEFORE INSERT OR UPDATE OF active,client_id,revoked_at ON flow_devices FOR EACH ROW EXECUTE FUNCTION flow_enforce_commercial_admission();
CREATE OR REPLACE TRIGGER flow_commercial_users BEFORE INSERT OR UPDATE OF active,client_id ON flow_users FOR EACH ROW EXECUTE FUNCTION flow_enforce_commercial_admission();
COMMIT;
