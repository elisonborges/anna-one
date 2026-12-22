-- Dedicated credential verifier. No secrets in source, no grants to browser roles.
CREATE SCHEMA IF NOT EXISTS anna_nexus_service;
REVOKE ALL ON SCHEMA anna_nexus_service FROM PUBLIC;
CREATE TABLE IF NOT EXISTS anna_nexus_service.credentials (
  service_name text PRIMARY KEY CHECK(service_name='render-nexus'),
  token_hash text NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE anna_nexus_service.credentials FROM PUBLIC;
GRANT USAGE ON SCHEMA anna_nexus_service TO anna_master_worker;
GRANT SELECT ON TABLE anna_nexus_service.credentials TO anna_master_worker;
