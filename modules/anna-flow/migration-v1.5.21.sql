-- Reception is disabled for all services until an authorized administrator activates it.
BEGIN;
CREATE TABLE IF NOT EXISTS flow_reception_policies (
 service_id bigint PRIMARY KEY REFERENCES flow_client_services(id),
 name_mode text NOT NULL DEFAULT 'off' CHECK(name_mode IN ('off','optional','required')),
 document_mode text NOT NULL DEFAULT 'off' CHECK(document_mode IN ('off','optional','required')),
 triage_enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(name_mode <> 'off' OR document_mode = 'off')
);
CREATE TABLE IF NOT EXISTS flow_reception_records (
 journey_id uuid PRIMARY KEY,
 client_id bigint NOT NULL REFERENCES flow_clients(id),
 unit_id bigint NOT NULL,
 service_id bigint NOT NULL,
 actor_id bigint NOT NULL REFERENCES flow_users(id),
 person_name varchar(120),
 social_name varchar(120),
 document_kind varchar(20),
 document_mask varchar(20),
 fingerprint char(64),
 triage varchar(30),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(unit_id,client_id) REFERENCES flow_client_units(id,client_id),
 FOREIGN KEY(service_id,unit_id) REFERENCES flow_client_services(id,unit_id)
);
CREATE INDEX IF NOT EXISTS flow_reception_dedup ON flow_reception_records(unit_id,service_id,fingerprint) WHERE fingerprint IS NOT NULL;
COMMIT;
